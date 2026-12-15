"""Tests for scripts/appsheet_load.py, the AppSheet admin loader.

No network and no real AppSheet: every run points --base-url at MockAppSheet,
an http.server on 127.0.0.1 in a background thread that implements the
Find / Add / Delete actions the script uses on the four tables. The script
runs as a subprocess (as an admin would run it), with a fake key; every run
asserts the fake keys never appear in stdout, stderr or any file it wrote.
"""

from __future__ import annotations

import hashlib
import itertools
import json
import os
import re
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "appsheet_load.py"
COPY_APP = "42ec8e87-9669-46d9-9e58-de50042c9bbe"  # the script's test-copy app id
OTHER_APP = "00000000-1111-2222-3333-444444abcdef"
FAKE_KEY = "fake-key-DO-NOT-LEAK-7f3a9c"
FAKE_OTHER_KEY = "fake-other-key-DO-NOT-LEAK-2b8e1d"

T_PRODUCT, T_ACR, T_RES, T_SUP = "Product", "ACR", "Product Resource", "Product Support"
LINK = {T_ACR: "Product ID", T_RES: "Product Reference", T_SUP: "Product ID"}
LIST_COL = {T_ACR: "ACRs", T_RES: "Resources", T_SUP: "Supports"}
SELECTOR = re.compile(r'^Filter\(Product, \[Product Name\] = "(.*)"\)$')


# ---------------------------------------------------------------- mock server

def empty_store() -> dict[str, list[dict]]:
    return {T_PRODUCT: [], T_ACR: [], T_RES: [], T_SUP: []}


class MockAppSheet:
    """In-process AppSheet stand-in. `apps` maps an app id to its store; two ids
    may share one store object (a copy that shares data with another app)."""

    def __init__(self) -> None:
        self.apps: dict[str, dict[str, list[dict]]] = {COPY_APP: empty_store(), OTHER_APP: empty_store()}
        self.keys = {COPY_APP: FAKE_KEY, OTHER_APP: FAKE_OTHER_KEY}
        self.requests: list[dict] = []
        self.fail_find: set[str] = set()      # tables whose Find returns HTTP 500
        self.refuse_delete: set[str] = set()  # tables whose Delete returns HTTP 403
        self._ids = itertools.count(1)
        self._lock = threading.Lock()
        mock = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args) -> None:  # keep pytest output clean
                pass

            def do_POST(self) -> None:
                m = re.fullmatch(r"/api/v2/apps/([^/]+)/tables/([^/]+)/Action", self.path)
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if not m:
                    return self._send(404, {"detail": "no such route"})
                app, table = m.group(1), unquote(m.group(2))
                with mock._lock:
                    status, out = mock.handle(app, table, body, self.headers.get("ApplicationAccessKey"))
                self._send(status, out)

            def _send(self, status: int, out: object) -> None:
                data = json.dumps(out).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def handle(self, app: str, table: str, body: dict, key: str | None) -> tuple[int, object]:
        action, rows, props = body["Action"], body["Rows"], body.get("Properties", {})
        self.requests.append({"app": app, "table": table, "action": action, "rows": rows})
        if app not in self.apps or table not in self.apps[app]:
            return 404, {"detail": "unknown app or table"}
        if key != self.keys[app]:
            return 403, {"detail": "bad access key"}
        store = self.apps[app]
        if action == "Find":
            if table in self.fail_find:
                return 500, {"detail": "simulated Find failure"}
            found = [self._view(store, table, r) for r in store[table]]
            if "Selector" in props:
                sel = SELECTOR.match(props["Selector"])
                assert sel, props["Selector"]
                name = sel.group(1).replace('""', '"')
                found = [r for r in found if r.get("Product Name") == name]
            return 200, found
        if action == "Add":
            added = []
            for r in rows:
                row = dict(r, **{"Row ID": f"{table[:3].upper()}{next(self._ids):04d}"})
                store[table].append(row)
                added.append(dict(row))
            return 200, {"Rows": added}
        if action == "Delete":
            if table in self.refuse_delete:
                return 403, {"detail": "simulated refusal to delete"}
            ids = {r["Row ID"] for r in rows}
            store[table][:] = [r for r in store[table] if r["Row ID"] not in ids]
            return 200, {"Rows": rows}
        return 400, {"detail": f"unsupported action {action}"}

    @staticmethod
    def _view(store: dict, table: str, row: dict) -> dict:
        """Product rows carry their child lists, as AppSheet's virtual columns do."""
        out = dict(row)
        if table == T_PRODUCT:
            for child, col in LIST_COL.items():
                ids = [c["Row ID"] for c in store[child] if c.get(LINK[child]) == row["Row ID"]]
                out[col] = " , ".join(ids)
        return out

    def actions(self, action: str | None = None) -> list[dict]:
        return [r for r in self.requests if action is None or r["action"] == action]


@pytest.fixture
def mock():
    server = MockAppSheet()
    server.thread.start()
    yield server
    server.server.shutdown()
    server.server.server_close()


# ---------------------------------------------------------------- fixtures

PRODUCT_COLS = {"Product Name": "", "Product Website": "", "Status": "Published", "Vendor": ""}
ACR_COLS = {"Report Type": "VPAT", "Report Url": ""}
RES_COLS = {"Title": "", "Url": ""}
SUP_COLS = {"Contact": "", "Email": ""}


def payload_product(name: str, website: str, acr: int, res: int, sup: int) -> dict:
    return {
        "name": name,
        "product": {"Product Name": name, "Product Website": website, "Status": "Candidate", "Vendor": "Acme"},
        "acr": [dict(ACR_COLS, **{"Report Url": f"https://{name.lower().replace(' ', '')}.example/acr{i}"}) for i in range(acr)],
        "res": [dict(RES_COLS, Title=f"{name} guide {i}") for i in range(res)],
        "sup": [dict(SUP_COLS, Contact=f"{name} support {i}") for i in range(sup)],
        "conversions": [],
    }


def seed_existing(store: dict) -> None:
    """One existing product with one row in each child table (so --check can read
    every table's columns); its website is stored in AppSheet's Url JSON form."""
    website = json.dumps({"Url": "https://www.beta.example/app/", "LinkText": "Beta"})
    store[T_PRODUCT].append(dict(PRODUCT_COLS, **{"Row ID": "PRO-EXIST", "Product Name": "Existing Alpha",
                                                  "Product Website": website}))
    store[T_ACR].append(dict(ACR_COLS, **{"Row ID": "ACR-EXIST", "Product ID": "PRO-EXIST"}))
    store[T_RES].append(dict(RES_COLS, **{"Row ID": "RES-EXIST", "Product Reference": "PRO-EXIST"}))
    store[T_SUP].append(dict(SUP_COLS, **{"Row ID": "SUP-EXIST", "Product ID": "PRO-EXIST"}))


NEW_ONE = payload_product("Gamma Tool", "https://gamma.example", acr=2, res=1, sup=1)
NEW_TWO = payload_product("Delta App", "delta.example/home", acr=1, res=2, sup=0)
NAME_CLASH = payload_product("Existing Alpha", "https://alpha.example", acr=1, res=1, sup=1)
SITE_CLASH = payload_product("Beta Renamed", "http://beta.example/app", acr=1, res=0, sup=0)


def write_payload(tmp_path: Path, products: list[dict]) -> Path:
    path = tmp_path / "payload.json"
    path.write_text(json.dumps({"products": products}), encoding="utf-8")
    return path


def run(tmp_path: Path, mock: MockAppSheet | None, *args: str, stdin: str = "") -> subprocess.CompletedProcess:
    """Run the script with fake keys; assert no key leaks into its output or files."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("APPSHEET")}
    env.update(APPSHEET_KEY=FAKE_KEY, APPSHEET_OTHER_KEY=FAKE_OTHER_KEY, APPSHEET_LOAD_PAUSE="0")
    base = ["--base-url", mock.url] if mock else ["--base-url", "http://127.0.0.1:9"]
    proc = subprocess.run(
        [sys.executable, str(SCRIPT), *base, "--logdir", str(tmp_path / "logs"), *args],
        cwd=tmp_path, env=env, input=stdin, capture_output=True, text=True, timeout=60,
    )
    for key in (FAKE_KEY, FAKE_OTHER_KEY):
        assert key not in proc.stdout and key not in proc.stderr
        for f in tmp_path.rglob("*"):
            if f.is_file():
                assert key not in f.read_text(encoding="utf-8", errors="replace"), f
    return proc


def files(tmp_path: Path, pattern: str) -> list[Path]:
    return sorted((tmp_path / "logs").rglob(pattern))


# ---------------------------------------------------------------- dry run / check

def test_dry_run_prints_totals_and_sends_nothing(tmp_path, mock):
    payload = write_payload(tmp_path, [NEW_ONE, NEW_TWO])
    proc = run(tmp_path, mock, "--payload", str(payload))
    assert proc.returncode == 0, proc.stderr
    assert "DRY RUN - nothing is sent. 2 product(s):" in proc.stdout
    assert "Totals: 2 Product rows, 3 ACR, 3 Product Resource, 1 Product Support." in proc.stdout
    assert mock.requests == []


def test_dry_run_only_selects_named_products(tmp_path, mock):
    payload = write_payload(tmp_path, [NEW_ONE, NEW_TWO])
    proc = run(tmp_path, mock, "--payload", str(payload), "--only", "delta app")
    assert proc.returncode == 0, proc.stderr
    assert "Totals: 1 Product rows, 1 ACR, 2 Product Resource, 0 Product Support." in proc.stdout


def test_check_reports_name_and_json_website_clashes(tmp_path, mock):
    seed_existing(mock.apps[COPY_APP])
    payload = write_payload(tmp_path, [NAME_CLASH, SITE_CLASH, NEW_ONE])
    proc = run(tmp_path, mock, "--payload", str(payload), "--check")
    assert proc.returncode == 0, proc.stderr
    assert "Already in the table by name: Existing Alpha" in proc.stdout
    assert "Beta Renamed  ->  existing 'Existing Alpha'" in proc.stdout
    assert "Gamma Tool  ->" not in proc.stdout
    assert "some products already exist" in proc.stdout
    assert "all the columns the payload writes are present" in proc.stdout
    assert {r["action"] for r in mock.requests} == {"Find"}


def test_check_with_no_clashes_is_ready(tmp_path, mock):
    seed_existing(mock.apps[COPY_APP])
    payload = write_payload(tmp_path, [NEW_ONE])
    proc = run(tmp_path, mock, "--payload", str(payload), "--check")
    assert "Already in the table by name: none" in proc.stdout
    assert "Same website as an existing product: none" in proc.stdout
    assert "RESULT: ready to load." in proc.stdout


# ---------------------------------------------------------------- snapshot

def test_snapshot_writes_a_new_file_each_run_and_never_overwrites(tmp_path, mock):
    seed_existing(mock.apps[COPY_APP])
    first = run(tmp_path, mock, "--snapshot")
    assert first.returncode == 0, first.stderr
    [snap1] = files(tmp_path, "snapshot-copy-*.json")
    digest1 = hashlib.sha256(snap1.read_bytes()).hexdigest()

    mock.apps[COPY_APP][T_ACR].append(dict(ACR_COLS, **{"Row ID": "ACR-LATER", "Product ID": "PRO-EXIST"}))
    second = run(tmp_path, mock, "--snapshot")
    assert second.returncode == 0, second.stderr
    snaps = files(tmp_path, "snapshot-copy-*.json")
    assert len(snaps) == 2
    assert hashlib.sha256(snap1.read_bytes()).hexdigest() == digest1

    docs = {p: json.loads(p.read_text()) for p in snaps}
    assert docs[snap1]["counts"] == {T_PRODUCT: 1, T_ACR: 1, T_RES: 1, T_SUP: 1}
    [snap2] = [p for p in snaps if p != snap1]
    assert docs[snap2]["counts"] == {T_PRODUCT: 1, T_ACR: 2, T_RES: 1, T_SUP: 1}
    assert len(docs[snap2]["tables"][T_ACR]) == 2
    assert {r["action"] for r in mock.requests} == {"Find"}


# ---------------------------------------------------------------- apply

def test_apply_takes_a_snapshot_first(tmp_path, mock):
    payload = write_payload(tmp_path, [NEW_ONE])
    proc = run(tmp_path, mock, "--payload", str(payload), "--apply")
    assert proc.returncode == 0, proc.stderr + proc.stdout
    first_add = next(i for i, r in enumerate(mock.requests) if r["action"] == "Add")
    finds_before = {r["table"] for r in mock.requests[:first_add] if r["action"] == "Find"}
    assert finds_before == {T_PRODUCT, T_ACR, T_RES, T_SUP}
    assert len(files(tmp_path, "snapshot-copy-*.json")) == 1
    [log] = files(tmp_path, "load-log-*.json")
    assert json.loads(log.read_text())["snapshot"] == str(files(tmp_path, "snapshot-copy-*.json")[0])


def test_apply_aborts_and_writes_nothing_when_the_snapshot_fails(tmp_path, mock):
    mock.fail_find.add(T_SUP)
    payload = write_payload(tmp_path, [NEW_ONE])
    proc = run(tmp_path, mock, "--payload", str(payload), "--apply")
    assert proc.returncode != 0
    assert "Stopping before any write: the snapshot failed" in proc.stderr
    assert mock.actions("Add") == [] and mock.actions("Delete") == []
    assert files(tmp_path, "load-log-*.json") == []
    assert files(tmp_path, "snapshot-*.json") == []


def test_apply_adds_products_then_linked_children_and_lists_match(tmp_path, mock):
    payload = write_payload(tmp_path, [NEW_ONE, NEW_TWO])
    proc = run(tmp_path, mock, "--payload", str(payload), "--apply")
    assert proc.returncode == 0, proc.stderr + proc.stdout
    adds = mock.actions("Add")
    assert [a["table"] for a in adds] == [T_PRODUCT, T_ACR, T_RES, T_SUP, T_PRODUCT, T_ACR, T_RES]

    store = mock.apps[COPY_APP]
    pids = {p["Product Name"]: p["Row ID"] for p in store[T_PRODUCT]}
    for add in adds[1:4]:
        assert all(r[LINK[add["table"]]] == pids["Gamma Tool"] for r in add["rows"])
    for add in adds[5:]:
        assert all(r[LINK[add["table"]]] == pids["Delta App"] for r in add["rows"])
    assert len(store[T_ACR]) == 3 and len(store[T_RES]) == 3 and len(store[T_SUP]) == 1
    assert "All lists match the rows written." in proc.stdout

    [log] = files(tmp_path, "load-log-*.json")
    created = json.loads(log.read_text())["created"]
    assert len(created) == 2 + 3 + 3 + 1
    assert created[0] == {"table": T_PRODUCT, "row_id": pids["Gamma Tool"], "name": "Gamma Tool"}


def test_apply_without_skip_existing_stops_on_a_name_clash(tmp_path, mock):
    seed_existing(mock.apps[COPY_APP])
    payload = write_payload(tmp_path, [NAME_CLASH, NEW_ONE])
    proc = run(tmp_path, mock, "--payload", str(payload), "--apply")
    assert proc.returncode != 0
    assert "These products already exist in the table: Existing Alpha" in proc.stderr
    assert mock.actions("Add") == []


def test_apply_without_skip_existing_stops_on_a_website_clash(tmp_path, mock):
    seed_existing(mock.apps[COPY_APP])
    payload = write_payload(tmp_path, [SITE_CLASH, NEW_ONE])
    proc = run(tmp_path, mock, "--payload", str(payload), "--apply")
    assert proc.returncode != 0
    assert "Possible duplicates by website" in proc.stderr
    assert mock.actions("Add") == []


def test_apply_skip_existing_skips_name_and_website_clashes(tmp_path, mock):
    seed_existing(mock.apps[COPY_APP])
    payload = write_payload(tmp_path, [NAME_CLASH, SITE_CLASH, NEW_ONE])
    proc = run(tmp_path, mock, "--payload", str(payload), "--apply", "--skip-existing")
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "Skipping products that already exist and match the payload (left untouched): Existing Alpha" in proc.stdout
    assert "Beta Renamed has the same website as the existing product 'Existing Alpha'" in proc.stdout
    added_names = [a["rows"][0]["Product Name"] for a in mock.actions("Add") if a["table"] == T_PRODUCT]
    assert added_names == ["Gamma Tool"]
    assert "All lists match the rows written." in proc.stdout


# ---------------------------------------------------------------- delete-from-log

def test_delete_from_log_removes_only_logged_rows_and_verifies(tmp_path, mock):
    seed_existing(mock.apps[COPY_APP])
    payload = write_payload(tmp_path, [NEW_ONE])
    assert run(tmp_path, mock, "--payload", str(payload), "--apply").returncode == 0
    [log] = files(tmp_path, "load-log-*.json")

    proc = run(tmp_path, mock, "--delete-from-log", str(log))
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "UNDO VERIFIED: all logged rows are gone" in proc.stdout
    deletes = [d["table"] for d in mock.actions("Delete")]
    assert deletes == [T_ACR, T_RES, T_SUP, T_PRODUCT]
    store = mock.apps[COPY_APP]
    assert [r["Row ID"] for r in store[T_PRODUCT]] == ["PRO-EXIST"]
    assert [len(store[t]) for t in (T_ACR, T_RES, T_SUP)] == [1, 1, 1]


def test_delete_from_log_reports_incomplete_when_a_delete_is_refused(tmp_path, mock):
    payload = write_payload(tmp_path, [NEW_ONE])
    assert run(tmp_path, mock, "--payload", str(payload), "--apply").returncode == 0
    [log] = files(tmp_path, "load-log-*.json")
    mock.refuse_delete.add(T_ACR)

    proc = run(tmp_path, mock, "--delete-from-log", str(log))
    assert proc.returncode == 1
    assert "STOPPED deleting" in proc.stdout
    # ACR is deleted first and refused, so nothing is deleted: 1 Product + 2 ACR + 1 Resource + 1 Support.
    assert "UNDO INCOMPLETE: 5 rows remain" in proc.stdout
    assert "UNDO VERIFIED" not in proc.stdout


# ---------------------------------------------------------------- non-copy app guard

def other_app_log(tmp_path: Path) -> Path:
    path = tmp_path / "other-log.json"
    path.write_text(json.dumps({"app": OTHER_APP, "created": [{"table": T_PRODUCT, "row_id": "PRO-X", "name": "X"}]}))
    return path


@pytest.mark.parametrize("mode", ["apply", "delete-from-log"])
def test_non_copy_app_without_live_refuses(tmp_path, mock, mode):
    payload = write_payload(tmp_path, [NEW_ONE])
    args = ["--payload", str(payload), "--apply"] if mode == "apply" else ["--delete-from-log", str(other_app_log(tmp_path))]
    proc = run(tmp_path, mock, "--app", OTHER_APP, *args)
    assert proc.returncode != 0
    assert "This is not the test copy. Add --live" in proc.stderr
    assert mock.requests == []


@pytest.mark.parametrize("mode", ["apply", "delete-from-log"])
def test_non_copy_app_with_live_and_wrong_confirmation_cancels(tmp_path, mock, mode):
    payload = write_payload(tmp_path, [NEW_ONE])
    args = ["--payload", str(payload), "--apply"] if mode == "apply" else ["--delete-from-log", str(other_app_log(tmp_path))]
    proc = run(tmp_path, mock, "--app", OTHER_APP, "--live", *args, stdin="live\n")
    assert proc.returncode != 0
    assert "Type LIVE to continue" in proc.stdout
    assert "Cancelled." in proc.stderr
    assert mock.requests == []


# ---------------------------------------------------------------- separation check

def test_check_separation_passes_when_stores_are_separate(tmp_path, mock):
    proc = run(tmp_path, mock, "--check-separation", "--other-app", OTHER_APP)
    assert proc.returncode == 0, proc.stderr + proc.stdout
    assert "SEPARATION: PASS" in proc.stdout
    assert "0 left (expected 0)" in proc.stdout
    assert mock.apps[COPY_APP][T_PRODUCT] == []
    other = [r for r in mock.requests if r["app"] == OTHER_APP]
    assert other and {r["action"] for r in other} == {"Find"}


def test_check_separation_fails_when_the_store_is_shared(tmp_path, mock):
    mock.apps[OTHER_APP] = mock.apps[COPY_APP]
    proc = run(tmp_path, mock, "--check-separation", "--other-app", OTHER_APP)
    assert proc.returncode == 1
    assert "SEPARATION: FAIL (marker visible in other app)" in proc.stdout
    assert mock.apps[COPY_APP][T_PRODUCT] == []  # marker removed from the copy all the same


def test_check_separation_refuses_with_live(tmp_path, mock):
    proc = run(tmp_path, mock, "--check-separation", "--other-app", OTHER_APP, "--live")
    assert proc.returncode != 0
    assert "only runs against the test copy" in proc.stderr
    assert mock.requests == []
