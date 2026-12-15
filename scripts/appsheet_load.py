#!/usr/bin/env python3
"""
Load new NERD Candidates (products plus their ACR, resource and support rows) into an AppSheet app
through the AppSheet REST API.

NERD's "Push to AppSheet" is the normal way to push Candidates. This script is the admin tool around
it: snapshots before a push (--snapshot), structure and duplicate checks (--check), undoing its own
loads (--delete-from-log) and the separation check (--check-separation).

Safe by default:
  * With no flags it is a DRY RUN: nothing is sent, it only prints what it would write.
  * --check is read-only: it confirms the four tables have every column the payload writes, lists the
    Status values in use, and reports products that already exist by name or by website.
  * --apply writes. It first saves a snapshot of the four tables (and aborts if that fails), then
    refuses to run if any selected product already exists by name or by website, unless you add
    --skip-existing.
  * It writes one product at a time: the Product row first, then its children (ACR, Product Resource,
    Product Support) linked by the Product's generated Row ID. It stops at the first error.
  * Every created Row ID is recorded in a log file as it is created. --delete-from-log removes
    exactly those rows (children first), then checks that they are gone.
  * --snapshot saves every row of the four tables to a JSON file under <logdir>/snapshots/. Read-only.
  * --check-separation proves the test copy does not share data with another app: it adds one marker
    row to the copy, looks for it in the other app (read-only), then deletes it from the copy.
  * It targets the TEST COPY of the app unless you pass --app <id> together with --live. Writes and
    deletes on any other app also require typing LIVE.

The key is read from the APPSHEET_KEY environment variable (and APPSHEET_OTHER_KEY for the other app in
--check-separation). Keys are never printed or stored.
Only product names, row counts and file paths are printed; no URLs, emails or descriptions.
Snapshot files hold real row data: keep them under .scratch/ and never upload them.

Python standard library only.
"""
import argparse, hashlib, json, os, sys, time, datetime, urllib.request, urllib.error, urllib.parse

COPY_APP = "42ec8e87-9669-46d9-9e58-de50042c9bbe"
T_PRODUCT, T_ACR, T_RES, T_SUP = "Product", "ACR", "Product Resource", "Product Support"
TABLES = (T_PRODUCT, T_ACR, T_RES, T_SUP)
LINK = {T_ACR: "Product ID", T_RES: "Product Reference", T_SUP: "Product ID"}
LIST_COL = {T_ACR: "ACRs", T_RES: "Resources", T_SUP: "Supports"}
CHILDREN = (("acr", T_ACR), ("res", T_RES), ("sup", T_SUP))
DELETE_ORDER = (T_ACR, T_RES, T_SUP, T_PRODUCT)
PAUSE = float(os.environ.get("APPSHEET_LOAD_PAUSE", "0.4"))   # seconds between requests (be polite to the API)


class ApiError(Exception):
    pass


def call(args, key, table, action, rows, properties=None, app=None):
    """POST one action. `properties` is merged into Properties (e.g. a Selector); `app` overrides args.app."""
    app_id = app or args.app
    url = f"{args.base_url}/api/v2/apps/{app_id}/tables/{urllib.parse.quote(table)}/Action"
    props = {"Locale": "en-US"}
    if properties:
        props.update(properties)
    body = json.dumps({"Action": action, "Properties": props, "Rows": rows}).encode()
    req = urllib.request.Request(url, data=body, headers={"ApplicationAccessKey": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            code, text = r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        code, text = e.code, e.read().decode()
    except urllib.error.URLError as e:
        raise ApiError(f"{table} {action}: network error: {e.reason}")
    try:
        data = json.loads(text) if text.strip() else {}
    except ValueError:
        raise ApiError(f"{table} {action}: HTTP {code}, the response was not JSON")
    if code != 200:
        detail = data.get("detail") if isinstance(data, dict) else None
        raise ApiError(f"{table} {action}: HTTP {code}: {str(detail or data)[:300]}")
    time.sleep(PAUSE)
    return data if isinstance(data, list) else data.get("Rows", [])


def need_key(var="APPSHEET_KEY"):
    key = os.environ.get(var, "")
    if not key:
        sys.exit(f"{var} is not set in this shell. Export it first.")
    return key


def app_label(app_id):
    return "copy" if app_id == COPY_APP else "live"


def require_live(args, verb):
    """Any app other than the test copy needs --live and, for writes and deletes, a typed LIVE."""
    if args.app == COPY_APP:
        return
    if not args.live:
        sys.exit("This is not the test copy. Add --live to confirm you mean to use another app.")
    if verb and input(f"You are about to {verb} a non-copy app. Type LIVE to continue: ").strip() != "LIVE":
        sys.exit("Cancelled.")


def site_key(url):
    """Website normalized for duplicate checks: host without www plus path, no scheme/query/trailing slash."""
    # A Find returns Url columns as {"Url": ..., "LinkText": ...}, JSON-encoded or parsed.
    if isinstance(url, str) and url.strip().startswith("{"):
        try:
            parsed = json.loads(url)
        except ValueError:
            parsed = None
        if isinstance(parsed, dict):
            url = parsed
    if isinstance(url, dict):
        url = str(url.get("Url") or "").strip() or str(url.get("LinkText") or "")
    url = (url or "").strip()
    if not url:
        return ""
    p = urllib.parse.urlsplit(url if "//" in url else "https://" + url)
    host = p.netloc.lower()
    host = host[4:] if host.startswith("www.") else host
    return host + p.path.rstrip("/")


def load_payload(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    products = data["products"]
    for x in products:
        if not x.get("name") or not x["product"].get("Product Name"):
            sys.exit("Payload problem: a product has no name.")
    return products


def select(products, only):
    if not only:
        return products
    wanted = [n.strip() for n in only.split(",") if n.strip()]
    by_name = {x["name"].strip().lower(): x for x in products}
    missing = [n for n in wanted if n.lower() not in by_name]
    if missing:
        sys.exit("Not in the payload: " + ", ".join(missing))
    return [by_name[n.lower()] for n in wanted]


def dry_run(selected):
    print(f"DRY RUN - nothing is sent. {len(selected)} product(s):")
    tot = {"acr": 0, "res": 0, "sup": 0}
    for x in selected:
        print(f"  {x['name'][:44]:44s} ACR {len(x['acr'])}  resources {len(x['res'])}  supports {len(x['sup'])}")
        for c in x.get("conversions", []):
            print(f"      converted: {c}")
        for k in tot:
            tot[k] += len(x[k])
    print(f"Totals: {len(selected)} Product rows, {tot['acr']} ACR, {tot['res']} Product Resource, {tot['sup']} Product Support.")
    print("To write these, add --apply (and --only \"Name, Name\" to limit the run).")


def write_log(path, log):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(log, f, indent=2)


def unique_path(folder, prefix):
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    path = os.path.join(folder, f"{prefix}-{stamp}-{os.getpid()}.json")
    while os.path.exists(path):
        path = path.replace(".json", "x.json")
    return path


def take_snapshot(args, key):
    """Save every row of the four tables to a new JSON file. Returns the file path."""
    folder = os.path.join(args.logdir, "snapshots")
    os.makedirs(folder, exist_ok=True)
    data, counts = {}, {}
    for table in TABLES:
        rows = call(args, key, table, "Find", [])
        data[table] = rows
        counts[table] = len(rows)
    path = unique_path(folder, f"snapshot-{app_label(args.app)}")
    doc = {"app": args.app, "label": app_label(args.app),
           "taken_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
           "counts": counts, "tables": data}
    with open(path, "x", encoding="utf-8") as f:
        json.dump(doc, f, indent=2)
    with open(path, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    print(f"Snapshot of app ...{args.app[-6:]} ({app_label(args.app)}): "
          + ", ".join(f"{t} {n}" for t, n in counts.items()))
    print(f"  saved to {path}")
    print(f"  sha256 {digest}")
    return path


def snapshot(args):
    key = need_key()
    require_live(args, None)
    take_snapshot(args, key)


def find_clashes(existing, selected):
    """(names that already exist, [(name, existing product with the same website)]) for the selected products."""
    have = {str(r.get("Product Name", "")).strip().lower() for r in existing}
    name_clash = [x["name"] for x in selected if x["name"].strip().lower() in have]
    sites = {}
    for r in existing:
        k = site_key(r.get("Product Website"))
        if k:
            sites.setdefault(k, str(r.get("Product Name", "")))
    site_clash = [(x["name"], sites[site_key(x["product"].get("Product Website"))]) for x in selected
                  if site_key(x["product"].get("Product Website")) in sites and x["name"].strip().lower() not in have]
    return name_clash, site_clash


def payload_columns(selected):
    cols = {T_PRODUCT: set(), T_ACR: set(), T_RES: set(), T_SUP: set()}
    for x in selected:
        cols[T_PRODUCT] |= set(x["product"].keys())
        for k, table in CHILDREN:
            for r in x[k]:
                cols[table] |= set(r.keys())
    for table, link in LINK.items():
        cols[table].add(link)
    return cols


def check(args, selected):
    """Read-only: do the four tables exist with the columns the payload needs, and would anything clash?"""
    key = need_key()
    needed = payload_columns(selected)
    print(f"READ-ONLY CHECK of app ...{args.app[-6:]} for {len(selected)} product(s). Nothing is written.")
    problems = 0
    tables = {}
    for table in TABLES:
        rows = call(args, key, table, "Find", [])
        tables[table] = rows
        if not rows:
            print(f"  {table}: 0 rows, so its columns cannot be read. Add one row by hand or load the trial product first.")
            problems += 1
            continue
        have = set()
        for r in rows[:25]:
            have |= set(r.keys())
        missing = sorted(needed[table] - have)
        status = "all the columns the payload writes are present" if not missing else "MISSING columns: " + ", ".join(missing)
        print(f"  {table}: {len(rows)} rows; {status}")
        problems += 1 if missing else 0
    prods = tables[T_PRODUCT]
    counts = {}
    for r in prods:
        k = str(r.get("Status") or "(blank)")
        counts[k] = counts.get(k, 0) + 1
    print("  Status values in use in the Product table:", dict(sorted(counts.items())))
    if "Candidate" not in counts:
        print("  NOTE: no product currently has Status 'Candidate', so this check cannot confirm the value is accepted.")
    name_clash, site_clash = find_clashes(prods, selected)
    print(f"  Already in the table by name: {', '.join(name_clash) if name_clash else 'none'}")
    if site_clash:
        print("  Same website as an existing product:")
        for n, o in site_clash:
            print(f"    {n}  ->  existing '{o}'")
    else:
        print("  Same website as an existing product: none")
    if problems:
        print(f"RESULT: {problems} problem(s) above. Fix them before loading.")
    elif name_clash or site_clash:
        print("RESULT: tables and columns are fine, but some products already exist (listed above). "
              "A load stops on them unless you add --skip-existing.")
    else:
        print("RESULT: ready to load.")


def apply(args, selected):
    key = need_key()
    require_live(args, "WRITE to")
    try:
        snap = take_snapshot(args, key)
    except (ApiError, OSError) as e:
        sys.exit(f"Stopping before any write: the snapshot failed ({e}).")
    existing = call(args, key, T_PRODUCT, "Find", [])
    clash, site_clash = find_clashes(existing, selected)
    if clash and not args.skip_existing:
        sys.exit("Stopping before any write. These products already exist in the table: " + ", ".join(clash)
                 + ". (Add --skip-existing to leave those alone and load the rest.)")
    if clash:
        by_name = {str(r.get("Product Name", "")).strip().lower(): r for r in existing}
        partial = []
        for x in selected:
            if x["name"] in clash:
                r = by_name[x["name"].strip().lower()]
                got = {t: len([v for v in str(r.get(LIST_COL[t]) or "").split(",") if v.strip()]) for t in LIST_COL}
                want = {T_ACR: len(x["acr"]), T_RES: len(x["res"]), T_SUP: len(x["sup"])}
                if got != want:
                    partial.append(f"{x['name']} (has {got[T_ACR]}/{got[T_RES]}/{got[T_SUP]} ACR/resource/support rows, payload has {want[T_ACR]}/{want[T_RES]}/{want[T_SUP]})")
        if partial:
            sys.exit("Stopping before any write. These products exist but do not match the payload, which usually means an earlier run "
                     "stopped partway. Undo that run with --delete-from-log, or fix them in AppSheet, then retry:\n  " + "\n  ".join(partial))
        print("Skipping products that already exist and match the payload (left untouched): " + ", ".join(clash))
        selected = [x for x in selected if x["name"] not in clash]
        if not selected:
            sys.exit("Nothing left to load.")
    if site_clash:
        lines = [f"{n} has the same website as the existing product '{o}'" for n, o in site_clash]
        if not args.skip_existing:
            sys.exit("Stopping before any write. Possible duplicates by website:\n  " + "\n  ".join(lines)
                     + "\n(Add --skip-existing to leave those alone and load the rest.)")
        print("Skipping products whose website already exists (left untouched):\n  " + "\n  ".join(lines))
        skipped = {n for n, _ in site_clash}
        selected = [x for x in selected if x["name"] not in skipped]
        if not selected:
            sys.exit("Nothing left to load.")
    print(f"Product table currently has {len(existing)} rows. Writing {len(selected)} product(s) to app ...{args.app[-6:]}")
    logpath = unique_path(args.logdir, "load-log")
    log = {"app": args.app, "started": datetime.datetime.now().strftime("%Y%m%d-%H%M%S"),
           "snapshot": snap, "created": []}
    write_log(logpath, log)

    def record(table, row_id, name):
        log["created"].append({"table": table, "row_id": row_id, "name": name})
        write_log(logpath, log)

    expected = {}
    try:
        for x in selected:
            rows = call(args, key, T_PRODUCT, "Add", [x["product"]])
            if len(rows) != 1 or not rows[0].get("Row ID"):
                raise ApiError("Product Add did not return exactly one Row ID")
            pid = rows[0]["Row ID"]
            record(T_PRODUCT, pid, x["name"])
            expected[pid] = {T_ACR: len(x["acr"]), T_RES: len(x["res"]), T_SUP: len(x["sup"])}
            for k, table in CHILDREN:
                items = x[k]
                if not items:
                    continue
                payload = [dict(r, **{LINK[table]: pid}) for r in items]
                out = call(args, key, table, "Add", payload)
                if len(out) != len(payload):
                    raise ApiError(f"{table} Add returned {len(out)} rows for {len(payload)} sent")
                for r in out:
                    if not r.get("Row ID"):
                        raise ApiError(f"{table} Add returned a row without a Row ID")
                    record(table, r["Row ID"], x["name"])
            print(f"  added {x['name'][:44]:44s} ACR {len(x['acr'])}  resources {len(x['res'])}  supports {len(x['sup'])}")
    except ApiError as e:
        print(f"\nSTOPPED: {e}")
        print(f"Rows created before the error are recorded in: {logpath}")
        print(f"To remove them: python3 {sys.argv[0]} --delete-from-log {logpath}")
        sys.exit(1)

    print("\nChecking that each product's lists filled in ...")
    prods = {str(r.get("Row ID")): r for r in call(args, key, T_PRODUCT, "Find", [])}
    bad = 0
    for pid, exp in expected.items():
        r = prods.get(pid)
        if r is None:
            print("  MISSING product row:", pid)
            bad += 1
            continue
        got = {t: len([s for s in str(r.get(LIST_COL[t]) or "").split(",") if s.strip()]) for t in LIST_COL}
        ok = all(got[t] == exp[t] for t in LIST_COL)
        bad += 0 if ok else 1
        if not ok:
            print(f"  MISMATCH for {r.get('Product Name')}: expected {exp}, lists show {got}")
    print("All lists match the rows written." if not bad else f"{bad} product(s) did not match. Check them in AppSheet.")
    print(f"Log of created rows: {logpath}")


def delete_from_log(args, path):
    key = need_key()
    with open(path, encoding="utf-8") as f:
        log = json.load(f)
    if log["app"] != args.app:
        sys.exit(f"The log is for app ...{log['app'][-6:]} but --app is ...{args.app[-6:]}. Nothing deleted.")
    require_live(args, "DELETE rows from")
    by_table = {}
    for c in log["created"]:
        by_table.setdefault(c["table"], []).append(c["row_id"])
    n = sum(len(v) for v in by_table.values())
    print(f"Deleting {n} row(s) recorded in the log (children first):")
    try:
        for table in DELETE_ORDER:
            ids = by_table.get(table, [])
            if ids:
                call(args, key, table, "Delete", [{"Row ID": i} for i in ids])
                print(f"  {table}: {len(ids)} deleted")
    except ApiError as e:
        print(f"  STOPPED deleting: {e}")
    print("Checking that the logged rows are gone ...")
    remaining = []
    for table in DELETE_ORDER:
        ids = set(by_table.get(table, []))
        if not ids:
            continue
        present = {str(r.get("Row ID")) for r in call(args, key, table, "Find", [])} & ids
        print(f"  {table}: {len(ids)} logged, {len(present)} still present")
        remaining += [(table, i) for i in sorted(present)]
    if remaining:
        print(f"UNDO INCOMPLETE: {len(remaining)} rows remain")
        for table, i in remaining:
            print(f"  {table}  {i}")
        sys.exit(1)
    print("UNDO VERIFIED: all logged rows are gone")


def check_separation(args):
    """Add a marker row to the copy, confirm the other app cannot see it, then delete it from the copy."""
    if args.live or args.app != COPY_APP:
        sys.exit("--check-separation writes a marker row, so it only runs against the test copy (no --live, no other --app).")
    if not args.other_app:
        sys.exit("--check-separation needs --other-app <app id>.")
    if args.other_app == args.app:
        sys.exit("--other-app is the same as the target app.")
    key = need_key("APPSHEET_KEY")
    other_key = need_key("APPSHEET_OTHER_KEY")
    name = f"ZZ SEPARATION TEST {datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}-{os.getpid()}"
    selector = {"Selector": 'Filter(Product, [Product Name] = "%s")' % name.replace('"', '""')}
    print(f"SEPARATION CHECK: copy ...{args.app[-6:]} against other app ...{args.other_app[-6:]} (read-only there).")
    row_id, verdict = None, None
    try:
        rows = call(args, key, T_PRODUCT, "Add", [{"Product Name": name}])
        if len(rows) != 1 or not rows[0].get("Row ID"):
            raise ApiError("marker Add did not return exactly one Row ID")
        row_id = rows[0]["Row ID"]
        print(f"  a. marker added to the copy: {name}")
        n = len(call(args, key, T_PRODUCT, "Find", [], selector))
        print(f"  b. marker found in the copy: {n} row(s) (expected 1)")
        if n != 1:
            raise ApiError(f"the copy returned {n} marker rows")
        n = len(call(args, other_key, T_PRODUCT, "Find", [], selector, app=args.other_app))
        print(f"  c. marker found in the other app: {n} row(s) (expected 0)")
        verdict = "SEPARATION: PASS" if n == 0 else "SEPARATION: FAIL (marker visible in other app)"
    except ApiError as e:
        verdict = f"SEPARATION: ERROR ({e})"
    finally:
        if row_id:
            try:
                call(args, key, T_PRODUCT, "Delete", [{"Row ID": row_id}])
                left = len(call(args, key, T_PRODUCT, "Find", [], selector))
                print(f"  d. marker deleted from the copy; {left} left (expected 0)")
                if left:
                    raise ApiError("marker still present after delete")
            except ApiError as e:
                print(f"  d. COULD NOT REMOVE THE MARKER ({e}). Delete it by hand: Product Name '{name}', Row ID {row_id}")
                if verdict == "SEPARATION: PASS":
                    verdict = "SEPARATION: ERROR (marker not removed)"
    print(verdict)
    if verdict != "SEPARATION: PASS":
        sys.exit(1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--payload", default=".scratch/appsheet-load/appsheet-payload-20261123.json")
    ap.add_argument("--app", default=COPY_APP)
    ap.add_argument("--base-url", default="https://www.appsheet.com")
    ap.add_argument("--only", default="", help='comma-separated product names to load, e.g. "Abre, CoGrader"')
    ap.add_argument("--apply", action="store_true", help="write to AppSheet (without it, this is a dry run)")
    ap.add_argument("--live", action="store_true", help="required when --app is not the test copy")
    ap.add_argument("--check", action="store_true", help="read-only: verify tables, columns and duplicates in the target app")
    ap.add_argument("--snapshot", action="store_true", help="read-only: save every row of the four tables to a JSON file")
    ap.add_argument("--check-separation", action="store_true",
                    help="prove the test copy does not share data with --other-app (uses APPSHEET_OTHER_KEY, read-only there)")
    ap.add_argument("--other-app", default="", help="app id for --check-separation")
    ap.add_argument("--skip-existing", action="store_true", help="leave products that already exist alone and load the rest")
    ap.add_argument("--delete-from-log", metavar="LOGFILE", help="delete the rows recorded in a load log, then verify")
    ap.add_argument("--logdir", default=".scratch/appsheet-load")
    args = ap.parse_args()
    os.makedirs(args.logdir, exist_ok=True)
    try:
        if args.check_separation:
            return check_separation(args)
        if args.snapshot:
            return snapshot(args)
        if args.delete_from_log:
            return delete_from_log(args, args.delete_from_log)
        selected = select(load_payload(args.payload), args.only)
        if args.check:
            return check(args, selected)
        if not args.apply:
            return dry_run(selected)
        apply(args, selected)
    except ApiError as e:
        sys.exit(f"ERROR: {e}")


if __name__ == "__main__":
    main()
