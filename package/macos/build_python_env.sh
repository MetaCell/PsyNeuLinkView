#!/bin/bash
# Builds the Python environment that ships inside the macOS app.
#
# Output: $PSNLV_BUILD_DIR/python  (a relocatable conda env, copied into
#         PsyNeuLinkViewer.app/Contents/Resources/python by build_app.sh)
#
# Needs micromamba on PATH, or MICROMAMBA pointing at it, plus conda-pack.
# Everything is built under PSNLV_BUILD_DIR (default: a folder in $TMPDIR), so the user's own
# conda setup is not touched. Keep it out of iCloud-synced folders such as ~/Documents: the
# output is several GB, and synced folders add file attributes that break code signing.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BUILD="${PSNLV_BUILD_DIR:-${TMPDIR:-/tmp}/psyneulinkviewer-build}"
MICROMAMBA="${MICROMAMBA:-micromamba}"
ENV_PREFIX="$BUILD/env"
OUT="$BUILD/python"

export MAMBA_ROOT_PREFIX="${MAMBA_ROOT_PREFIX:-$BUILD/mamba}"

if [[ "$(uname -s)" != "Darwin" || "$(uname -m)" != "arm64" ]]; then
    echo "This script builds the Apple Silicon (arm64) environment and must run on an arm64 Mac." >&2
    exit 1
fi

rm -rf "$ENV_PREFIX" "$OUT" "$BUILD/python.tar.gz"
mkdir -p "$BUILD"

echo "### Creating environment from environment.yml"
"$MICROMAMBA" create -y -p "$ENV_PREFIX" -f "$HERE/environment.yml"

echo "### Checking the environment"
"$ENV_PREFIX/bin/python" -m pip check
"$ENV_PREFIX/bin/python" -c "import psyneulink, graphviz, redbaron, grpc; print('psyneulink', psyneulink.__version__)"
"$ENV_PREFIX/bin/dot" -V

echo "### Recording exact package versions"
"$MICROMAMBA" env export -p "$ENV_PREFIX" --explicit > "$BUILD/conda-explicit.txt"
"$ENV_PREFIX/bin/python" -m pip freeze > "$BUILD/pip-freeze.txt"

echo "### Packing a relocatable copy"
# conda-pack makes the environment safe to move. The app runs it from inside the bundle
# without running conda-unpack, so the bundle is never modified after install.
conda-pack -p "$ENV_PREFIX" -o "$BUILD/python.tar.gz" -j -1 --ignore-editable-packages -q
mkdir -p "$OUT"
tar -xzf "$BUILD/python.tar.gz" -C "$OUT"
rm -f "$OUT/bin/conda-unpack" "$OUT/bin/deactivate" "$OUT/bin/activate"

echo "### Done: $OUT ($(du -sh "$OUT" | cut -f1))"
