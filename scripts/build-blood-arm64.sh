#!/bin/sh
# Build on the workstation. The Pi receives only the finished image archive.
set -eu
cd "$(dirname "$0")/.."
scripts/build-blood.sh
mkdir -p target/blood
if [ -z "${BLOOD_MUSL_SYSROOT:-}" ]; then
    echo 'Set BLOOD_MUSL_SYSROOT to an ARM64 musl sysroot (see README.md).' >&2
    exit 1
fi
export BLOOD_CPU="${BLOOD_CPU:-generic}"
blood build piamp.server.main --target aarch64-unknown-linux-musl -o target/blood/piamp-arm64
python3 scripts/package-arm64.py target/blood/piamp-arm64 target/blood/piamp-arm64-image.tar blood-piamp:local target/blood/web
