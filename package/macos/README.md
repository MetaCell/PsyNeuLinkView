# macOS app build

Builds `PsyNeuLink Viewer.app` for Apple Silicon with its own Python environment inside, and a
`.dmg` users drag into Applications. No conda or Python is needed on the user's Mac.

## Requirements

- An Apple Silicon Mac
- Node 18 and yarn, and `yarn install` already run in the repo root
- [micromamba](https://mamba.readthedocs.io/en/latest/installation/micromamba-installation.html)
  and `conda-pack` on `PATH`

## Build

```bash
package/macos/build_python_env.sh   # Python env with the exact versions in locks/, about 1 minute
package/macos/build_app.sh          # app + .dmg, about 2 minutes
```

Output goes to `$PSNLV_BUILD_DIR`, by default `$TMPDIR/psyneulinkviewer-build`:
`PsyNeuLinkViewer-<version>-arm64.dmg`.

To change package versions (for example to upgrade PsyNeuLink), edit `environment.yml`, run
`package/macos/build_python_env.sh --update-lock`, then test the app and commit the updated files
in `locks/`.

Don't build inside an iCloud-synced folder such as `~/Documents`. The output is several GB, and
synced folders add file attributes that make `codesign` fail.

CI (`.github/workflows/macos-app.yml`) runs on every pull request and release. It builds with
the same two scripts on a fresh Apple Silicon runner, installs the app from the `.dmg` into
`/Applications`, and runs the smoke test (`e2e/`). Releases get the `.dmg` attached only if the
test passed.

## How it works

- **`environment.yml`** pins Python 3.11 and PsyNeuLink 0.15.3.0. llvmlite comes from conda-forge
  because its pip wheel fails to load inside a conda environment.
- **`locks/`** holds the exact versions of every package (66 conda, 161 pip) resolved from
  `environment.yml`, so every build ships the same environment.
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
- **An Intel (x64) build.**
