#!/usr/bin/env python3
"""Prepare pinned ARM64 musl link objects on the workstation, without executing them."""
import hashlib
import os
from pathlib import Path
import platform
import shlex
import shutil
import subprocess
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parent.parent / "target/toolchains"
SYSROOT = ROOT / "musl-arm64"
PACKAGES = [
    ("musl-dev-1.2.5-r24.apk", "8e3a2e5b78069ebd1307cb092972de2f95deb0b21b866a788d1ac7d6972db43e"),
    ("gcc-15.2.0-r2.apk", "a06f4242b1e12a2449c1525a0e750c1503774de9e79db34f554b31241783ce48"),
]
GCC = "usr/lib/gcc/aarch64-alpine-linux-musl/15.2.0"
GCC_FILES = {GCC + "/" + name for name in ("crtbeginT.o", "crtend.o", "libgcc.a", "libgcc_eh.a")}


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    for name, digest in PACKAGES:
        archive = ROOT / name
        if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            urllib.request.urlretrieve("https://dl-cdn.alpinelinux.org/alpine/v3.23/main/aarch64/" + name, archive)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            raise SystemExit("Cross-link package checksum mismatch: " + name)
        with tarfile.open(archive, "r:gz", ignore_zeros=True) as package:
            for member in package:
                rel = Path(member.name)
                if rel.is_absolute() or ".." in rel.parts or not member.isfile():
                    continue
                if name.startswith("gcc-"):
                    wanted = member.name in GCC_FILES
                else:
                    # Blood checks for musl headers when resolving a cross sysroot.
                    wanted = member.name.startswith("usr/include/") or (
                        member.name.startswith("usr/lib/") and member.name.endswith((".a", ".o"))
                    )
                if wanted:
                    target = SYSROOT / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(package.extractfile(member).read())
    if not (SYSROOT / "usr/lib/libc.a").is_file():
        raise SystemExit("The musl archive did not contain static libc.")
    cc = os.environ.get("BLOOD_REAL_CC")
    if not cc and platform.system() == "Darwin":
        cc = subprocess.check_output(["brew", "--prefix", "llvm"], text=True).strip() + "/bin/clang"
    cc = cc or shutil.which("clang")
    if not cc:
        raise SystemExit("Install Clang 16+ or set BLOOD_REAL_CC.")
    gcc = SYSROOT / GCC
    wrapper = ROOT / "clang-musl"
    wrapper.write_text("#!/bin/sh\nexec " + shlex.quote(cc) + " -B" + shlex.quote(str(gcc)) + " -L" + shlex.quote(str(gcc)) + ' "$@"\n')
    wrapper.chmod(0o755)
    print("Prepared pinned ARM64 static link objects in target/toolchains (not executed).")
    print('Set BLOOD_CC="$PWD/target/toolchains/clang-musl" and BLOOD_MUSL_SYSROOT="$PWD/target/toolchains/musl-arm64".')


if __name__ == "__main__":
    main()
