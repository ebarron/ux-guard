# Event Hub: React and wireframe parity

The React reference and the standalone HTML/CSS/JS wireframe are independent implementations. The browser workflow builds the React app in production mode and serves it and the wireframe on separate ephemeral loopback origins. Both use disposable local data: eight upcoming events, two navigation groups, two view choices, page actions, and per-event edit dialogs. The dialogs do not persist changes.

From the repository root, with Node.js 22.12+ (or a newer Vite-supported Node release):

```sh
npm ci --ignore-scripts
npm --prefix examples/event-hub ci --ignore-scripts
npm --prefix examples/event-hub exec -- playwright install chromium
npm --prefix examples/event-hub run test:browser
npm --prefix examples/event-hub run evidence:regenerate
npm --prefix examples/event-hub run evidence:check
node bin/ux-guard.mjs check --root examples/event-hub
node bin/ux-guard.mjs doctor --root examples/event-hub --strict
node bin/ux-guard.mjs contracts parity --root examples/event-hub
```

On Linux hosts missing Chromium system libraries, use `playwright install --with-deps chromium` in the same example package. React, Vite, Playwright, and Chromium are only needed for the opt-in example work; normal ux-guard installs and tests do not require a browser.

The `Event Hub browser parity` job in `.github/workflows/ci.yml` runs on the same pull requests, pushes to `main`, and manual dispatches as the normal CI workflow. It runs both locked installs above, installs Chromium with `--with-deps`, and runs `test:browser`. The suite fails the job unless freshly collected evidence passes contract parity at both widths. It does not read or update the saved snapshots and does not compare geometry across operating systems.

`evidence:regenerate` writes the two `ux-guard/evidence/*-browser.json` snapshots only after clean parity and contract checks at 1280×800 and 375×667. `evidence:check` repeats the live captures, checks the saved snapshots, and compares stable DOM and behavioral facts. Rectangles and computed CSS are collected and validated on each side, but aren't compared byte for byte with the saved files because font metrics and browser defaults can vary by OS. Probe URLs keep their observed paths without the ephemeral origin; the prototype route is mapped to the same logical `/clubs/demo/events` route as React.

The browser tests check radio selection, a row-specific edit dialog, and archive navigation on both sites. On disposable pages they also intercept the actual Create event click: React navigates instead of opening the dialog, and the wireframe does nothing. Each mutation fails parity independently. Separate fixtures verify which controls may click and that the probe sequence stops after a failed reset.

To explore manually, run `npm --prefix examples/event-hub run dev` and open `/clubs/demo/events` on the printed URL. In a separate terminal, run `npm --prefix examples/event-hub run dev:wireframe` and open `http://127.0.0.1:4174/wireframe/events.html`.
