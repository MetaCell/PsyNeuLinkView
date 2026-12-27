# macOS app build

Builds `PsyNeuLink Viewer.app` for Apple Silicon (`arm64`) or Intel (`x64`) with its own Python
environment inside, and a `.dmg` users drag into Applications. No conda or Python is needed on
the user's Mac.

## Requirements

- A Mac. To build the Intel Python environment on Apple Silicon you also need Rosetta. The app
  and `.dmg` step can target either architecture from either kind of Mac.
- Node 18 and yarn, and `yarn install` already run in the repo root
- [micromamba](https://mamba.readthedocs.io/en/latest/installation/micromamba-installation.html)
  and `conda-pack` on `PATH`

## Build

```bash
package/macos/build_python_env.sh   # Python env with the exact versions in locks/, about 1 minute
package/macos/build_app.sh          # app + .dmg, about 2 minutes
```

Both scripts build for this Mac's architecture. Set `PSNLV_ARCH=arm64` or `PSNLV_ARCH=x64` to
choose. Output goes to `$PSNLV_BUILD_DIR`, by default `$TMPDIR/psyneulinkviewer-build`:
`PsyNeuLinkViewer-<version>-<arch>.dmg`.

To change package versions (for example to upgrade PsyNeuLink), edit `environment.yml`, run
`package/macos/build_python_env.sh --update-lock` for **each** architecture
(`PSNLV_ARCH=arm64` and `PSNLV_ARCH=x64`), then test the apps and commit the updated files in
`locks/`.

Don't build inside an iCloud-synced folder such as `~/Documents`. The output is several GB, and
synced folders add file attributes that make `codesign` fail.

CI (`.github/workflows/macos-app.yml`) runs on every pull request and release, once on Apple
Silicon (`macos-15`) and once on Intel (`macos-15-intel`). Each run builds with the same two
scripts on a fresh runner, installs the app from the `.dmg` into
`/Applications`, and runs the smoke test (`e2e/`). Releases get the `.dmg` attached only if the
test passed.

## How it works

- **`environment.yml`** pins Python 3.11 and PsyNeuLink 0.15.3.0. llvmlite comes from conda-forge
  because its pip wheel fails to load inside a conda environment.
- **`locks/`** holds the exact versions of every package resolved from `environment.yml`, one pair
  of files per platform (`osx-arm64`, `osx-64`), so every build ships the same environment.
  Intel gets torch 2.2.x, because PyTorch stopped publishing Intel macOS builds after 2.2.
  Both files of a pair also hold a hash of every package (`lock_pip_hashes.py` adds pip's), and the
  build stops if a downloaded pip package doesn't match. pip packages are never compiled during the
  build.
- **`build_python_env.sh`** creates the environment with micromamba and packs a relocatable copy with
  conda-pack. The app runs it in place, without `conda-unpack`, so the app bundle is never
  modified after install.
- **`build_app.sh`** builds the frontend, then packages the app with only the npm packages Electron's
  main process needs (the UI is already compiled). The Python env goes to
  `Contents/Resources/python`. It signs ad hoc and creates the `.dmg` with `appdmg`.
- **At runtime**, `src/client/interfaces/bundledPython.js` finds the bundled Python, and the app
  starts `src/server/rpc_server.py` with it. Choosing a conda environment from
  **PNL Settings → Select Conda Environment** switches back to conda.

To try a bundled environment while running the app from source, set `PSNLV_PYTHON_HOME` to the
environment folder, for example `$TMPDIR/psyneulinkviewer-build/python`.

## Icon and .dmg window

`assets/` holds the app icon and the `.dmg` background, plus the scripts that generate them:

- **`make_icon.py`** builds `PsyNeuLinkViewer.icns` from Princeton's PsyNeuLink logo
  (`PsyNeuLink_logo_no_text.svg`, from the PsyNeuLink docs), with heavier lines so it reads at
  small sizes.
- **`make_dmg_background.py`** draws the drag-to-Applications background.

Rerun them only to change the design. They need Pillow and `rsvg-convert`.

## Not done yet

- **Signing and notarization** with MetaCell's Developer ID. Until then macOS warns on first launch.
