# End-to-end smoke test

`smoke.spec.ts` drives the **packaged** PsyNeuLink Viewer app with
[Playwright](https://playwright.dev/docs/api/class-electron) and checks the basics a user does:

1. The app starts, shows "Starting PsyNeuLink…", and its Python backend comes up.
2. Opening `test_models/working_tests/pnlv-plotting-test.py` draws its three mechanisms and the
   `comp` composition.
3. Selecting `mid` with the pointer tool and showing its properties displays its function
   (`pnl.Linear(slope=2, …)`).
4. Running `comp` with input `[1, 2, 3]` switches to the Visualise view with the run's results.
5. Opening `ex_pnl_model_learning.py` replaces the first model (mechanisms A–E, `comp1`).
6. Quitting the app also stops the Python backend.

`conda-override.spec.ts` is optional. It checks that **PNL Settings → Select Conda Environment**
can switch the app from its bundled Python to a conda environment, even when conda isn't on
`PATH` (as when the app is opened from Finder). It runs only when `PSNLV_CONDA_ENV` is set; see
the comment at the top of that file.

CI (`.github/workflows/macos-app.yml`) runs these against the app installed from the `.dmg`, on
a fresh macOS runner:
- **the smoke test** on every pull request, release and manual run
- **the conda override test** on releases and manual runs. The workflow installs Miniconda in
  `~/miniconda3` and creates a `psnl015` environment from `package/macos/environment.yml`, which
  adds about 3–5 minutes.

## Run it

Build the app first (see `package/macos/README.md`), then:

```bash
PSNLV_APP="$TMPDIR/psyneulinkviewer-build/app/PsyNeuLink Viewer-darwin-arm64/PsyNeuLink Viewer.app" yarn test:e2e
```

`PSNLV_APP` can also be an installed copy, for example
`"/Applications/PsyNeuLink Viewer.app"`. The run takes about 15 seconds. A failing step saves a
screenshot and a Playwright trace in `e2e-results/`, and `e2e-report/` has an HTML report
(`npx playwright show-report e2e-report`).

## Notes

- **Close other copies of the viewer first.** The backend always uses port 50051.
- **Models are copied to a temp folder.** The viewer writes layout changes back into the `.py`
  file, so the test never touches the files in `test_models/`.
- **File > Open isn't clicked.** Playwright can't drive macOS's native file dialog, so the test
  sends the same `open_file` message the menu sends after the dialog closes.
- **Electron data goes to a temp folder** (`--user-data-dir`). macOS still writes the app's
  preferences file, `~/Library/Preferences/us.metacell.psyneulinkviewer.plist`. Remove it with
  `defaults delete us.metacell.psyneulinkviewer` if you don't use the app on that Mac.
