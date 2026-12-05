#!/bin/bash
# Builds "PsyNeuLink Viewer.app" with the Python environment inside, and a .dmg.
#
# Run after `yarn install` and package/macos/build_python_env.sh (same PSNLV_ARCH).
# PSNLV_ARCH=arm64|x64 picks Apple Silicon or Intel (default: this Mac's). Either can be built
# on either kind of Mac: this step doesn't run any of the app's code.
# Output: $PSNLV_BUILD_DIR/PsyNeuLinkViewer-<version>-<arch>.dmg
#
# PSNLV_BUILD_DIR defaults to a folder in $TMPDIR. Keep it out of iCloud-synced folders such as
# ~/Documents: synced folders add file attributes that codesign rejects.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ASSETS="$HERE/assets"
BUILD="${PSNLV_BUILD_DIR:-${TMPDIR:-/tmp}/psyneulinkviewer-build}"
ARCH="${PSNLV_ARCH:-$(uname -m | sed 's/x86_64/x64/')}"
# Copied to Contents/Resources/python (the app looks for it there).
PYTHON_BUNDLE="$BUILD/$ARCH/python"
APP_NAME="PsyNeuLink Viewer"
VERSION="$(node -p "require('$ROOT/package.json').version")"
ELECTRON_VERSION="$(node -p "require('$ROOT/node_modules/electron/package.json').version")"
STAGE="$BUILD/stage"
APP="$BUILD/app/$APP_NAME-darwin-$ARCH/$APP_NAME.app"
DMG="$BUILD/PsyNeuLinkViewer-$VERSION-$ARCH.dmg"

if [[ ! -x "$PYTHON_BUNDLE/bin/python3" ]]; then
    echo "Missing $PYTHON_BUNDLE. Run PSNLV_ARCH=$ARCH package/macos/build_python_env.sh first." >&2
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

echo "### Packaging $APP_NAME $VERSION ($ARCH, Electron $ELECTRON_VERSION)"
rm -rf "$BUILD/app/$APP_NAME-darwin-$ARCH"
"$ROOT/node_modules/.bin/electron-packager" "$STAGE" "$APP_NAME" \
    --platform=darwin --arch="$ARCH" \
    --electron-version="$ELECTRON_VERSION" \
    --out="$BUILD/app" --overwrite \
    --app-bundle-id=us.metacell.psyneulinkviewer \
    --app-version="$VERSION" \
    --app-category-type=public.app-category.education \
    --icon="$ASSETS/PsyNeuLinkViewer.icns" \
    --ignore='^/yarn\.lock$'

echo "### Adding the Python environment"
# ditto, not the packager's --extra-resource: the packager's copy resets file modification
# times, and Python then treats every timestamp-based .pyc as out of date. (The env's .pyc files
# are also built not to depend on them, see build_python_env.sh; this keeps the env exactly as
# built.) ditto keeps modification times, symlinks and permissions.
ditto "$PYTHON_BUNDLE" "$APP/Contents/Resources/python"

echo "### Ad-hoc signing"
# Apple Silicon only runs signed code. Ad-hoc signing ("-") is enough for testing; release
# builds will use MetaCell's Developer ID and notarization instead.
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

echo "### Creating $DMG"
# appdmg lays out the window (background with the drag arrow, icon positions) without needing
# Finder. Positions must match assets/make_dmg_background.py.
SPEC="$BUILD/dmg-spec-$ARCH.json"
rm -f "$DMG"
node -e '
const [app, assets, spec] = process.argv.slice(1);
require("fs").writeFileSync(spec, JSON.stringify({
  title: "PsyNeuLink Viewer",
  icon: assets + "/PsyNeuLinkViewer.icns",
  background: assets + "/dmg-background.png",
  "icon-size": 128,
  window: { size: { width: 660, height: 420 } },
  format: "ULMO",
  contents: [
    { x: 170, y: 200, type: "file", path: app },
    { x: 490, y: 200, type: "link", path: "/Applications" },
  ],
}, null, 2));
' "$APP" "$ASSETS" "$SPEC"
# appdmg sometimes fails on CI's Intel runners while unmounting its temporary image
# ("hdiutil: detach failed - No such file or directory"), so try up to 3 times, clearing any
# leftover mounted volume and partial .dmg in between.
for attempt in 1 2 3; do
  if "$ROOT/node_modules/.bin/appdmg" "$SPEC" "$DMG"; then
    break
  fi
  if [ "$attempt" = 3 ]; then
    echo "appdmg failed 3 times" >&2
    exit 1
  fi
  echo "### appdmg failed (attempt $attempt of 3), retrying"
  hdiutil detach "/Volumes/PsyNeuLink Viewer" -force 2>/dev/null || true
  rm -f "$DMG"
  sleep 5
done

echo "### Done: $DMG ($(du -h "$DMG" | cut -f1))"
