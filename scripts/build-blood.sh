#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ "$(uname -s)" = Darwin ]; then
    export BLOOD_CC="${BLOOD_CC:-$(brew --prefix llvm)/bin/clang}"
    export BLOOD_WASM_LD="${BLOOD_WASM_LD:-$(brew --prefix lld)/bin/wasm-ld}"
fi
mkdir -p target/blood/web
blood pkg fetch --frozen
blood build piamp.client --target wasm32-unknown-unknown --emit cdylib -o target/blood/web/piamp.wasm
blood build piamp.server.main -o target/blood/piamp
cp web/style.css web/visualizer.js web/media-session.js web/library-cache.js web/icons.svg web/favicon.ico web/favicon.svg web/apple-touch-icon.png web/icon-192.png web/icon-512.png web/site.webmanifest target/blood/web/
cp web/wasm/host.js web/wasm/wasm.css target/blood/web/
python3 - <<'PY'
from pathlib import Path
import hashlib
out = Path('target/blood/web')
host = out/'host.js'
wasm_url = '/piamp.wasm?v='+hashlib.sha256((out/'piamp.wasm').read_bytes()).hexdigest()[:16]
host.write_text(host.read_text().replace('/piamp.wasm', wasm_url))
html = Path('web/wasm/index.html').read_text().replace('/piamp.wasm', wasm_url)
for p in out.iterdir():
    if p.suffix in ('.css', '.js'):
        html = html.replace('"/'+p.name+'"', '"/'+p.name+'?v='+hashlib.sha256(p.read_bytes()).hexdigest()[:16]+'"')
(out/'index.html').write_text(html)
PY
printf '%s\n' 'Built target/blood/piamp and target/blood/web. Set PIAMP_MUSIC_DIR, then run target/blood/piamp from this directory.'
