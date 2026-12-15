#!/usr/bin/env bash
# Start N.E.R.D. for local development: the Firestore emulator (from
# emulator-data, never exported) and the Next.js dev server.
# Ctrl+C stops both. Emulator output goes to .scratch/logs/.

set -u

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="edtech-agent-2026"
EMU_PORT=8080
DEV_PORT=3000
READY_TIMEOUT=90

fail() { echo "start_local: $*" >&2; exit 1; }

port_in_use() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

cd "$REPO" || fail "cannot cd to $REPO"

command -v firebase >/dev/null 2>&1 || fail "firebase CLI not found on PATH."
command -v java >/dev/null 2>&1 || fail "java not found on PATH (the Firestore emulator needs it)."
command -v npm >/dev/null 2>&1 || fail "npm not found on PATH."
[ -d emulator-data ] || fail "emulator-data/ not found in $REPO."
[ -f frontend/.env.local ] || fail "frontend/.env.local not found."
grep -Eq "^FIRESTORE_EMULATOR_HOST=[\"']?(127\.0\.0\.1|localhost):${EMU_PORT}[\"']?[[:space:]]*$" frontend/.env.local \
  || fail "frontend/.env.local does not set FIRESTORE_EMULATOR_HOST to port ${EMU_PORT} on this machine; refusing to start (the dev server could reach production Firestore)."
port_in_use "$EMU_PORT" && fail "port $EMU_PORT is already in use (another emulator or container?). Stop it first."
port_in_use "$DEV_PORT" && fail "port $DEV_PORT is already in use (another dev server?). Stop it first."

mkdir -p .scratch/logs
LOG=".scratch/logs/emulator-$(date +%Y%m%d-%H%M%S).log"

echo "Branch: $(git branch --show-current)"
CHANGES="$(git status --short | wc -l | tr -d ' ')"
[ "$CHANGES" != "0" ] && echo "Note: $CHANGES uncommitted change(s) in the working tree."

echo "Starting the Firestore emulator (log: $LOG) ..."
env -u GOOGLE_CLOUD_PROJECT firebase emulators:start --only firestore \
  --import=emulator-data --project "$PROJECT" >"$LOG" 2>&1 &
EMU_PID=$!

cleanup() {
  trap - EXIT INT TERM
  if kill -0 "$EMU_PID" 2>/dev/null; then
    echo
    echo "Stopping the Firestore emulator ..."
    kill -INT "$EMU_PID" 2>/dev/null
    for _ in $(seq 1 20); do
      kill -0 "$EMU_PID" 2>/dev/null || break
      sleep 0.5
    done
    kill -0 "$EMU_PID" 2>/dev/null && kill -TERM "$EMU_PID" 2>/dev/null
  fi
  echo "Stopped. Emulator data was not exported."
}
trap cleanup EXIT INT TERM

waited=0
until port_in_use "$EMU_PORT"; do
  kill -0 "$EMU_PID" 2>/dev/null || { echo "start_local: the emulator exited. Last lines of $LOG:" >&2; tail -n 20 "$LOG" >&2; exit 1; }
  [ "$waited" -ge "$READY_TIMEOUT" ] && { echo "start_local: the emulator did not open port $EMU_PORT within ${READY_TIMEOUT}s. See $LOG." >&2; exit 1; }
  sleep 1
  waited=$((waited + 1))
done
echo "Emulator ready on 127.0.0.1:${EMU_PORT}."

echo "Starting the dev server on http://localhost:${DEV_PORT} (Ctrl+C stops both) ..."
cd frontend || exit 1
env -u GOOGLE_CLOUD_PROJECT -u FIREBASE_AUTH_EMULATOR_HOST npm run dev