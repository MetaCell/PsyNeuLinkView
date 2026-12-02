#!/bin/bash
# Builds PsyNeuLinkViewer.app (Apple Silicon) with the Python environment inside, and a .dmg.
#
# Run after `yarn install` and package/macos/build_python_env.sh.
# Output: $PSNLV_BUILD_DIR/PsyNeuLinkViewer-<version>-arm64.dmg
#
# PSNLV_BUILD_DIR defaults to a folder in $TMPDIR. Keep it out of iCloud-synced folders such as
# ~/Documents: synced folders add file attributes that codesign rejects.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
BUILD="${PSNLV_BUILD_DIR:-${TMPDIR:-/tmp}/psyneulinkviewer-build}"
PYTHON_BUNDLE="$BUILD/python"
APP_NAME="PsyNeuLinkViewer"
VERSION="$(node -p "require('$ROOT/package.json').version")"
ELECTRON_VERSION="$(node -p "require('$ROOT/node_modules/electron/package.json').version")"
STAGE="$BUILD/stage"
APP="$BUILD/app/$APP_NAME-darwin-arm64/$APP_NAME.app"
DMG="$BUILD/$APP_NAME-$VERSION-arm64.dmg"

if [[ ! -x "$PYTHON_BUNDLE/bin/python3" ]]; then
    echo "Missing $PYTHON_BUNDLE. Run package/macos/build_python_env.sh first." >&2
    exit 1
fi

cd "$ROOT"

echo "### Building the frontend"
yarn build

echo "### Staging the app sources"
# The UI is already compiled into build/. Only Electron's main process needs node_modules, so the
# app gets a package.json listing just those packages instead of every UI dependency.
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R build public src "$STAGE/"
cp yarn.lock "$STAGE/"
node -e '
const root = require(process.argv[1]);
const runtime = ["@grpc/grpc-js", "google-protobuf", "electron-is-dev", "electron-debug",
                 "electron-devtools-installer", "lodash", "ps-tree", "tree-kill"];
const dependencies = {};
for (const name of runtime) {
    if (!root.dependencies[name]) { throw new Error("missing dependency " + name); }
    dependencies[name] = root.dependencies[name];
}
const pkg = { name: root.name, productName: "PsyNeuLink Viewer", version: root.version,
              description: root.description, main: root.main, private: true, dependencies };
require("fs").writeFileSync(process.argv[2], JSON.stringify(pkg, null, 2));
' "$ROOT/package.json" "$STAGE/package.json"
(cd "$STAGE" && yarn install --production --pure-lockfile --non-interactive --silent)

echo "### Packaging $APP_NAME $VERSION (arm64, Electron $ELECTRON_VERSION)"
rm -rf "$BUILD/app"
"$ROOT/node_modules/.bin/electron-packager" "$STAGE" "$APP_NAME" \
    --platform=darwin --arch=arm64 \
    --electron-version="$ELECTRON_VERSION" \
    --out="$BUILD/app" --overwrite \
    --app-bundle-id=us.metacell.psyneulinkviewer \
    --app-version="$VERSION" \
    --extra-resource="$PYTHON_BUNDLE" \
    --ignore='^/yarn\.lock$'

echo "### Ad-hoc signing"
# Apple Silicon only runs signed code. Ad-hoc signing ("-") is enough for testing; release
# builds will use MetaCell's Developer ID and notarization instead.
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

echo "### Creating $DMG"
DMG_STAGE="$BUILD/dmg"
rm -rf "$DMG_STAGE" "$DMG"
mkdir -p "$DMG_STAGE"
cp -R "$APP" "$DMG_STAGE/"
ln -s /Applications "$DMG_STAGE/Applications"
hdiutil create -volname "PsyNeuLink Viewer" -srcfolder "$DMG_STAGE" -ov -format ULMO "$DMG"
rm -rf "$DMG_STAGE"

echo "### Done: $DMG ($(du -h "$DMG" | cut -f1))"
