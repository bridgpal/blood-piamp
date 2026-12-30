#!/usr/bin/env python3
"""Create a scratch Docker image archive without a local Docker daemon."""

import hashlib
import io
import json
from pathlib import Path
import sys
import tarfile


def add_file(archive, name, data, mode=0o644):
    info = tarfile.TarInfo(name)
    info.size = len(data)
    info.mode = mode
    archive.addfile(info, io.BytesIO(data))


def main():
    binary_path, output_path, tag = sys.argv[1:4]
    web_root = Path(sys.argv[4]) if len(sys.argv) == 5 else None
    binary = Path(binary_path).read_bytes()
    if binary[:6] != b"\x7fELF\x02\x01" or binary[18:20] != b"\xb7\x00":
        raise SystemExit("Expected a little-endian ARM64 ELF binary")
    layer = io.BytesIO()
    with tarfile.open(fileobj=layer, mode="w") as archive:
        add_file(archive, "piamp", binary, 0o755)
        if web_root:
            for name in (
                "index.html", "piamp.wasm", "host.js", "wasm.css", "style.css",
                "visualizer.js", "media-session.js", "library-cache.js", "icons.svg",
                "favicon.ico", "favicon.svg", "apple-touch-icon.png", "icon-192.png",
                "icon-512.png", "site.webmanifest",
            ):
                asset = web_root / name
                if asset.is_symlink() or not asset.is_file():
                    raise SystemExit("Missing or invalid web asset: " + name)
                add_file(archive, "web/" + name, asset.read_bytes())
            for name in ["LICENSE", "LICENSES/LUCIDE.txt", "LICENSES/BLOOD.txt", "LICENSES/MUSL.txt", "LICENSES/GCC-RUNTIME-EXCEPTION.txt", "LICENSES/GPL-3.0.txt"]:
                add_file(archive, "licenses/" + Path(name).name, Path(name).read_bytes())
    layer_bytes = layer.getvalue()
    config = {
        "architecture": "arm64",
        "os": "linux",
        "config": {
            "User": "65532:65532",
            "Env": ["PIAMP_LISTEN=0.0.0.0:3030"] + (["PIAMP_WEB_DIR=/web"] if web_root else []),
            "Entrypoint": ["/piamp"],
            "WorkingDir": "/",
            "ExposedPorts": {"3030/tcp": {}},
            "StopSignal": "SIGINT",
        },
        "rootfs": {
            "type": "layers",
            "diff_ids": ["sha256:" + hashlib.sha256(layer_bytes).hexdigest()],
        },
        "history": [{"created_by": "PiAmp local static ARM64 build"}],
    }
    config_bytes = json.dumps(config, separators=(",", ":")).encode()
    config_name = hashlib.sha256(config_bytes).hexdigest() + ".json"
    manifest = [{"Config": config_name, "RepoTags": [tag], "Layers": ["layer.tar"]}]
    with tarfile.open(output_path, mode="w") as archive:
        add_file(archive, config_name, config_bytes)
        add_file(archive, "manifest.json", json.dumps(manifest).encode())
        add_file(archive, "layer.tar", layer_bytes)
    print(f"Image archive: {output_path} ({tag})")


if __name__ == "__main__":
    main()
