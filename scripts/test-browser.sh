#!/bin/sh
# Use a temporary synthetic library even when PIAMP_MUSIC_DIR is set.
set -eu
cd "$(dirname "$0")/.."
test -x target/blood/piamp || { echo "Run scripts/build-blood.sh first." >&2; exit 1; }
scratch=$(mktemp -d "${TMPDIR:-/tmp}/piamp-test.XXXXXXXX")
pid=
cleanup() {
    if [ -n "$pid" ]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
    fi
    rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
export PIAMP_LISTEN=127.0.0.1:3031
export PIAMP_TEST_URL="http://$PIAMP_LISTEN"
export PIAMP_WEB_DIR=target/blood/web
PIAMP_MUSIC_DIR=$(TMPDIR="$scratch" python3 scripts/create-browser-fixtures.py)
export PIAMP_MUSIC_DIR
target/blood/piamp &
pid=$!
python3 - "$pid" <<'PY'
import json, os, sys, time, urllib.request
for _ in range(50):
    time.sleep(0.1)
    os.kill(int(sys.argv[1]), 0)
    try:
        with urllib.request.urlopen(os.environ["PIAMP_TEST_URL"] + "/api/health", timeout=1) as res:
            if json.load(res).get("name") == "PiAmp":
                break
    except OSError:
        pass
else:
    raise SystemExit("The test server failed to start on port 3031.")
PY
node tests/blood-browser.cjs
