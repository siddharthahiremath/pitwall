# Pitwall Studio

Run the existing server from the repository root to preview with an isolated local account store.

```sh
PITWALL_DATA="$(mktemp -d)" PITWALL_V2=0 HOST=127.0.0.1 PORT=4173 python3 server.py
```

Open http://localhost:4173/design/studio/ to see the guest landing page. Signed-in users with a saved sprint return to Sprint. Other signed-in users go directly to the race. On localhost, Studio uses the local server for account requests. On hosted builds, account requests follow the site's API configuration. The main Studio broadcast uses sample data. Market predictions and garage drafts stay in the browser under separate keys for each account and for guests.

## Local guest sprint

On localhost or 127.0.0.1, choose **Race your own bot** to start a [600 m sprint](http://localhost:4173/design/studio/#sprint). The red car starts 44 m behind. Try Speed after the first finish, then change the passing distance. Each choice plays a recorded run of the Python starter against the same rival. Reduced motion shows the finish immediately, with optional replay.

**Save driver & compete** creates a local account and enters the chosen starter on the local race server. Existing scripts and garage drafts stay intact. Sprint shows current position, lap count and best lap from that server. Keep the same data directory across restarts to retain accounts. The endless local server above runs the driving logic with default car physics. A race weekend with the director enabled also applies the bot’s setup. Further sprint experiments and garage drafts stay separate from the entered bot.

Run `python3 -m tools_web.bake_sprint` from the repository root to regenerate the nine runs after starter or physics changes. It runs trusted repository code only. Run `node tools_web/check_sprint.cjs` with Chrome and playwright-core installed to check guest racing, signup and return on an isolated server.

## Trying the preview

- [Race](http://localhost:4173/design/studio/#race) fills the window. Watch race also requests browser fullscreen where supported. Move the pointer or tap to reveal the controls. The arrows cycle through drivers. Use keys 1–6 for cameras, F for fullscreen and M for sound.
- Select Timing or press Escape to return to the timing table. Open Telemetry to compare the selected car with the one ahead, or with the runner-up when following the leader.
- [Schedule](http://localhost:4173/design/studio/#schedule) shows each circuit with its lap split into equal thirds for orientation. Select a completed race for results or open the odds for the current or next race.
- In [Standings](http://localhost:4173/design/studio/#standings), select a numeric column to sort. Each bar segment represents one round. Open any entrant to inspect the points and results.
- In [Markets](http://localhost:4173/design/studio/#markets), scrub the chart with a pointer or the arrow keys. The demo reconstructs early laps before switching to samples from the simulation. Predictions have no cash value or settlement.
- In My garage, Tab indents a line. Press Escape then Tab to leave the editor. Save with Command-S or Control-S, or download a Python file. Saving never runs or deploys the code. Garage and audio sliders follow the pointer freely and settle on whole values. Arrow keys adjust one level at a time.

## Design checks

Impeccable uses this directory as its web workspace. Install the Impeccable skill locally at `.agents/skills/impeccable` under the repository root or link an existing installation there. From the repository root, run `.agents/skills/impeccable/scripts/impeccable doctor --json` to verify setup. For automatic feedback in Codex, review and enable the project hooks in `/hooks`. Local consent and the skill installation stay outside version control.

## Assets

The ASCII viewer draws IBM Plex Mono glyphs from gzip-compressed density and paint samples in `nova.dat`. To rebuild after changing NOVA, start the local server and run `node tools_web/bake_nova.cjs` with Chrome and `playwright-core` available. The renderer samples 576 angles at 200 × 106 cells. The animation completes one turn in 24 seconds, pauses out of view and shows a still frame for reduced motion. The landing page has no camera controls. Race cameras remain interactive.

Web Awesome's button and dropdown are bundled locally. To reproduce the bundle, set `VENDOR` to the absolute path of this directory's `vendor` folder, then run the following in an empty build directory.

```sh
npm install @awesome.me/webawesome@3.16.0 esbuild@0.28.2 @fontsource-variable/geist@5.3.1 @fontsource/ibm-plex-mono@5.3.2
cat > ui.js <<'JS'
import '@awesome.me/webawesome/dist/styles/themes/default.css';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
JS
./node_modules/.bin/esbuild ui.js --bundle --minify --format=esm --outfile="$VENDOR/ui.js" --metafile=meta.json --legal-comments=inline --supported:template-literal=false
cp node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2 "$VENDOR/geist.woff2"
cp node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2 "$VENDOR/plex.woff2"
```

Keep the license files in `vendor` up to date when upgrading dependencies. Use the inputs in `meta.json` to identify bundled packages.
