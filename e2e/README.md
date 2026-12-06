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

`published-models.spec.ts` does the same with a published model: Cohen & Huston's (1994) Stroop
model from PsyNeuLink's model library (`test_models/published/Cohen_Huston1994_Stroop.py`). It
checks that what the viewer shows and runs is the model in the file:

1. All 7 layers and all 15 links are drawn, including each recurrent layer's link to itself.
2. The properties panel shows the values the script set (e.g. `hetero=-2.0`, `integration_rate=0.1`,
   `pnl.Logistic(x_0=4.0)`).
3. Hovering a link shows its weights.
4. Running a trial gives the same results as plain PsyNeuLink running the same file (with the app's
   own bundled Python, so the expected numbers follow PsyNeuLink upgrades), twice in a row, and
   leaves the file untouched.
5. After changing `integration_rate` in the app, running writes just that argument into the file
   and the results again match plain PsyNeuLink.
6. **Update Model** writes just the changed argument.
7. **Save As** writes the script, with the changes made in the app, to the new file and leaves the
   open one untouched.
8. A layer dropped on the composition and linked both ways with a recurrent layer is written into
   the file as new lines after the composition (the rest of the file stays as it was), without
   asking to rewrite the script, and running gives the same results as plain PsyNeuLink.
9. A layer dragged out of the composition (select tool) makes the app ask before rewriting the
   script; agreeing has PsyNeuLink write it from the live model. The diagram is then the new
   file's, and the new script is the old model without that layer: same layers, link weights and
   results as plain PsyNeuLink taking the layer out of the old script's model.

`canvas-navigation.spec.ts` moves around the Stroop model, which is much taller than the window.
It checks that the model opens zoomed out to fit (no further than 50%) with its top in view, that
scrolling pans and Ctrl + scroll zooms around the pointer, that the zoom buttons zoom in and
out, go back to 100% and fit the whole model, and that opening a composition and coming back
keeps the view.

`hand-written-scripts.spec.ts` adds to a script where it isn't clear where new lines would go (a
layer is set twice, once depending on an option). It checks that the app asks before regenerating
the script, that Cancel leaves the file untouched, and that agreeing (from Run) has PsyNeuLink rewrite it with the new
layer and link, in a script that runs in plain PsyNeuLink.

`build-a-model.spec.ts` builds a model from scratch the way a user does: it drags a composition
and two layers from the sidebar, links them with the link tool, saves with **Update Model** (the
script goes to `~/.untitled-<time>.py`, which the test removes) and runs it. It checks that:

1. The sidebar offers the layer types that can be built, greys out the ones that can't yet
   (learning, control, and KohonenMechanism, which PsyNeuLink itself can't construct), and doesn't
   offer PsyNeuLink's internal base classes.
2. The saved script runs in plain PsyNeuLink and has both layers and the link.
3. Running in the app gives the same results as plain PsyNeuLink.
4. Every layer type the sidebar offers can be added, saved, and built by the saved script. (A
   script the app generated is regenerated when layers are added, not added to line by line.)

The backend's script editing and code generation also have Python unit tests, in `src/server/tests`. They need
PsyNeuLink, so CI runs them with the bundled Python right after building it:
`"$PSNLV_BUILD_DIR/<arch>/python/bin/python3" -m unittest discover -s src/server/tests`.

`conda-override.spec.ts` is optional. It checks that **PNL Settings → Select Conda Environment**
can switch the app from its bundled Python to a conda environment, even when conda isn't on
`PATH` (as when the app is opened from Finder). It runs only when `PSNLV_CONDA_ENV` is set; see
the comment at the top of that file.

CI (`.github/workflows/macos-app.yml`) runs these against the app installed from the `.dmg`, on
a fresh macOS runner:
- **the smoke test, the published model test and the build-a-model test** on every pull request,
  release and manual run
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
