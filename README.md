# Pitwall · API v3

Write one Python bot for your two cars. Start with the [v3 starter](examples/v3_template.py) and change one decision at a time. Keep your racing scripts and trained models private, including in direct messages. Discuss techniques and help others debug.

```python
API = 3

def drive(state):
    # Try moving one metre left. The built-in driver handles speed and steering.
    return {"line": 1.0}
```

Use `steer`, `throttle` and `brake` instead to drive yourself. The server takes care of ERS, DRS, tyre selection and stops until you override them. Set `manual_pit=True` in the returned controls to drive the pit lane. See **API → API v3** on the site for the new sensors and controls. V1 and v2 scripts still run. Everyone races with the same evolving surface, wind, wakes, tyre and battery temperatures.

You can sign up even when all 42 pit boxes are in use. At qualifying, F1 and F2 teams keep their places after promotions and relegations. The remaining teams take turns in queue order. Your saved race script enters automatically when a place opens. Practice runs separately.

The first qualifying session seeds F1 and F2 with up to 11 teams each. Remaining teams and later newcomers start in F3. From then on each division has its own qualifying, at the same time and on the same track, which sets its grid. One classified podium by either car promotes the team one level at the next qualifying after results are available, if that car would also have been classified in the division above (90% of the distance covered, at its race pace, when that race's winner took the flag). Teams with the lowest best-car finishes move down when space is needed. F1, F2 and F3 score separately. Previous results stay in the full season and all-time tables.

## 24 Hours of Pitwalls

The one-off New Year’s race runs from midnight on January 1 to midnight on January 2, 2027 Pacific. Each division has its own winner. The event pays 20× points in the January standings. Deploy your bot by **11:55 PM Pacific on December 31** to enter. See the [schedule](https://pitwalls.live/schedule) for local times and the F1, F2 and F3 broadcasts.

At 11 PM Pacific on December 31, the regular queue pauses and any race in progress finishes. The circuit is revealed at 11:30 PM. F1, F2 and F3 qualify separately from 11:35 to 11:50 PM. Each team’s #1 car sets its grid position. Flying laps already underway can finish until the 11:55 PM grid lock. Untimed teams follow the timed cars, then late entries. The regular queue resumes after the 24-hour flag.

Each car starts with 110 kg of fuel. The v3 driver calls for stops automatically when you omit `pit` and `manual_pit`. The crew adds 8 kg per second. You can set `fuel_load` to a target from 2 to 110 kg or `"auto"` for the crew’s estimate. Read `state["me"]["fuel"]["laps_left"]` only when `state["session"].get("endurance")` is true. A new script takes over each car at its next stop. [Full rules](https://pitwalls.live/rules#endurance)

## Private testing

Run your own trusted files locally with Python and NumPy. This tool executes Python directly without the game sandbox. It runs accelerated solo laps on the Classic circuit with the same starting conditions for each file.

```sh
python3 test_drive.py examples/v3_template.py --laps 2
python3 test_drive.py my_bot.py previous.py
```

Open `data/private-test/comparison.html` to compare speed, grip, hottest tyre, battery temperature and corner times. Omit the second file to compare against the saved personal best. Use another `--out` directory for a separate record. The site’s Practice track is shared. **My script → Load a script** lets you review a saved race script before deploying it again.

## Hosting divisions

The main server manages both support processes. F2 keeps the existing Race B files and URL. F3 uses `data/f3`, `/f3` and localhost port 18768 (override with `PITWALL_F3_PORT`). Keep the data volume across deployments. `divisions.json` records the current grid and pending results. Set `PITWALL_ADAPTIVE=0` to disable the new physics for the entire field on restart.

![cars, lidar, pit lane, standings](https://img.shields.io/badge/physics-grip%20%C2%B7%20slides%20%C2%B7%20DRS%20%C2%B7%20tyres%20%C2%B7%20collisions-ff2d3f)

## Try the guest flow on localhost

With Node installed, start Pitwall's normal race and practice servers in a separate local data directory. For a fresh track, seed two opponents from the example drivers once.

```sh
export PITWALL_DATA="$PWD/data/guest-preview"
python3 manage.py init
mkdir -p "$PITWALL_DATA/practice/bots"
for grid in bots practice/bots; do
  cp -n examples/apex.py "$PITWALL_DATA/$grid/sid.py"
  cp -n examples/comet.py "$PITWALL_DATA/$grid/logan.py"
done
```

Run the server and open [localhost:4174](http://localhost:4174/). Reuse the same data directory on later runs to keep accounts and results.

```sh
PITWALL_DATA="$PWD/data/guest-preview" PITWALL_LOCAL_GUESTS=1 HOST=127.0.0.1 PORT=4174 \
  PITWALL_PRACTICE_PORT=18774 PITWALL_SUPPORT=0 PITWALL_LAPS=3 PITWALL_QUALI_S=100 python3 server.py
```

The site opens on the live race. Choose **Launch my bot** in the top bar or the broadcast prompt to open the [recorded demo](http://localhost:4174/demo). You can try all nine combinations in the regular 3D viewer without connecting to practice or creating a guest.

1. Watch the blue Python bot chase a rival for 600 m. Choose **Try Speed** to compare its finish time with Balanced on the same stretch of track.
2. Choose **Time your pass** and pick **Early** or **Late** in the garage. Expand **See the Python** to watch the passing distance change. **Watch this run** plays the recording for those settings.
3. **Replay** repeats the sprint. **Tune bot** lets you experiment further. **Join live practice** starts a guest with your chosen settings and follows it on the real practice track.
4. Tune again and compare full laps in practice. **Save & compete** creates a local account and enters your driver for qualifying. Return to **My team & results** to check finishes.

Run `python3 -m tools_web.bake_demo` to refresh the recordings after changing the starters or simulation. This runs the generated Python against the same rival on Classic and saves the telemetry to `static/fixtures/first-drive.json`.

Only the local preview uses Node at startup to load the nine built-in Python starters. Guest practice accepts preset names only. Guest cars expire 30 minutes after the last change. Normal servers keep the signup flow below.

## macOS app

A small native window onto the [live site](https://pitwalls.vercel.app/), so it shows the same races, accounts and pages as the browser. Build it on a Mac with Xcode Command Line Tools installed.

```sh
./macos/build_app.sh
open dist/Pitwall.app
```

- **Updates.** Every commit on `main` deploys to the site. The app checks GitHub every five minutes and reloads when one changes `static/`. It waits until the session you're watching ends and until you've closed any dialog, script editor or unsaved input.
- **Menu bar.** The checkered flag shows the current session or the minutes to the next qualifying. Its menu can alert you 5 minutes before qualifying and 1 minute before lights out. Closing the window unloads the page and keeps the menu bar item. Quit with ⌘Q.
- **Ultra graphics.** The app adds a level to the race view's **Graphics** menu. It rebuilds a sharp Retina picture from several smaller frames, shades the scene by how much sky each surface can see, and adds sun shadows beyond the site's 44 m on Medium. It builds on Medium, or on High with 10 or more processor cores.
- **Photo mode.** The camera button, or ⇧⌘P, freezes the race. Drag to look around, scroll to zoom and click to focus. The app then averages 192 exposures over the lens, the shutter, the sun and the sky, and saves a full-size PNG.
- **How the graphics attach.** `macos/graphics` runs inside the live page and uses the renderer the site exposes as `window.v3`. If a site update removes something it needs, those two controls disappear and the site runs as usual.
- **Sharing.** `./macos/build_dmg.sh` packs the built app into `dist/Pitwall.dmg`, an installer window with a shortcut to Applications.
- **Local server.** Run `open dist/Pitwall.app --args -site http://localhost:4174`.

The app keeps its own login, separate from your browser's. It is ad-hoc signed, not notarized, so macOS blocks a downloaded copy until you choose **Open Anyway** in System Settings > Privacy & Security.

## Watching in Broadcast mode

Open the [live race](https://pitwalls.live/) for the automatic **Director** cameras. Select **TV** for trackside shots, **T-cam** for the view over the halo, **Onboard** for the cockpit or **Rear** to look over the rear wing. **Hover** floats along above your car, always from the same side: scroll to zoom, drag to turn. **Fixed** stands still over the whole track, with a numbered marker on every car: scroll or pinch to zoom in on a spot, drag to move, Shift+drag to turn, and double-click to see the whole track again. Press **H** to hide the HUD.

Open `/?fixtures&phase=race&camera=cockpit&light=day` to start a sample race onboard in daylight. Use `camera=tcam` or `camera=tv` for the same circuit from the other cameras. Low graphics streams the full steering wheel and cockpit on demand for onboard views. Medium and High also show live mirrors.

Broadcast follows a 24-hour day synchronized to the server clock, with noon at 12 UTC. Clouds, shadows and floodlights follow the sun. Add `?cycle=fast` to preview a full day in 20 minutes. The live feed supplies rain and surface wetness in both modes.

Grades, banking and wheel travel are visual effects. The viewer estimates tyre slip from the car’s motion and controls, and tracks rubber and displaced water from traffic seen since you joined. The dashboard, driver card and engine use the same estimated gear and RPM when the 3D car is in view. Race physics, timing and bot inputs stay on the server.

**Graphics** defaults to **Auto**. It uses the browser's logical processor count, available device memory estimate and pointer type to choose **Low**, **Medium** or **High**. You can also select a level yourself. Older Low and Potato preferences carry over as Low. Changing levels reloads the scene. Resolution adapts to measured frame times unless you enable **Fixed 4K** on High. Performance depends on the GPU, browser and scene.

Tap or press a key to start sound. **S** mutes the broadcast. The engine mix follows the active camera, throttle, gear, surface and wetness. Music starts at 32% for new viewers and recedes onboard and in rain. Saved levels, including mute, take precedence. The sound panel controls the soundtrack and the leader’s anthem. Run `node tools_web/engine_render.mjs demo /tmp/pitwall.wav` to hear an offline engine test or `node tools_web/engine_render.mjs bench` to time the 22-car mix.

The animated spectators use two original, AI-generated texture sheets of fictional adult faces and neutral fabrics in `static/assets/crowd-*.webp`. Both are optional. The renderer uses procedural details while they load or if the files are unavailable.

The [daylight Director replay](https://pitwalls.live/?broadcast=director&light=day&hud=0) loops a minute of 22 cars at San Varo. The normal Director chooses the drivers, cameras and framing. Cars keep their Pitwall teams and race numbers. Uploaded artwork takes priority over factory paint. Tap or press **H** to show the controls. The [offline graphics benchmark](tools_web/vision/README.md) compares these and other races with F1 photography.

The [wet pit replay](https://pitwalls.live/?broadcast=pit&camera=cockpit) loops 26 seconds of Harrowfield from Pitwall's replay archive. The 22 cars, weather, tyres and service events come from race `2026-12-25-1030`, chunk 18. Camera cuts and pit crew movements are animated. Run `python3 tools_web/bake_pit_replay.py` to rebuild the clip while the archive is available.

With Chrome and Playwright installed, benchmark a local server. The first command measures the live race. The second measures the replay with a throttled CPU. Add `--extra` for cockpit and wheel cameras. The benchmark reports rendered frames, frame times, internal and output resolution and car movement. CPU throttling does not simulate a low-end GPU.

```sh
node tools_web/broadcast_bench.cjs 'http://127.0.0.1:4174/' --mode=auto --seconds=10
node tools_web/broadcast_bench.cjs 'http://127.0.0.1:4174/?broadcast=pit' --mode=auto --level=low --seconds=27 --cpu=4 --uncapped
```

After re-exporting the NOVA car meshes, rebuild the broadcast lighting data with Chrome and `playwright-core`. The offline bake records how much light reaches each vertex at all three levels of detail, on all seven chassis profiles and on both front uprights. If only the procedural fittings changed, pass `--fittings-only`. The graphics tests check the files against the meshes.

```sh
node tools_web/bake_nova_visibility.cjs
python3 -m pytest tests/unit/test_graphics.py
```

## Playing

1. Open the race site and click **Sign up**. Pick a username and follow the sign-in prompt. Returning players can use **Log in**.
2. Choose a car setup and when to pull out for a pass. Click **Start my team & watch** to follow one car in live practice and enter your team for the next available qualifying session. The generated Python bot is yours to edit. Practice and race scripts are saved separately.
3. To code directly, choose **Write my own script** instead. **My script** opens the first-lap setup if you have no race script yet. Otherwise it opens your saved race bot. Edit it, then hit **Deploy** (or ⌘S), or use **Upload .py**. A new team joins the next available qualifying session. Every deploy after that hot-swaps the code on all of
   them, in qualifying and mid-race too; laps, positions, tyres, battery and API v2 memory carry over. The new
   script first loads in its own sandbox and drives one tick of the live race: if it fails to load, crashes,
   or takes over 8 s, the deploy is rejected with the error and your old script keeps driving. `state["me"]["car_number"]` (1–2) lets one script give each
   car a different job, and `teammate` marks your other cars in `state["cars"]`.
4. Click your car to see its speed, tyre wear, onboard camera, lidar and your `print()` output.
   Only you can see your own logs and code.

## Direct controls

Your file defines `drive(state) -> dict`. It's called about 20× per second:

```python
def drive(state):
    me = state["me"]
    return {
        "throttle": 1.0,   # -1..1  (negative = slow reverse)
        "brake": 0.0,      # 0..1
        "steer": 0.0,      # -1..1  (+ = left)
        "drs": 0,          # 0..100 %: less drag (faster straights), less downforce (slower corners)
        "pit": False,      # True = take the pit lane next time past the entry; the crew autopilot does the rest
        "tyre": "medium",  # soft | medium | hard, fitted at your next stop
    }
```

`state` has everything that's happening right now:
- **`me`**: position, heading, speed, acceleration, current inputs, lap and lap times, tyre wear and grip,
  damage, whether you're sliding, and your hitbox.
- **`cars`**: every other car, including where it is relative to you and its hitbox.
- **`lidar`**: a 36-ray scan around your car that says whether each ray hit the track edge, a wall or a car.
- **`ahead`**: the next 400 m of track, with curvature.
- **`track`**: the full map, including the pit lane and boxes.
- **`params`**: the physics constants.

The full list is at the top of [`examples/template.py`](examples/template.py).
[`examples/`](examples) also has four tuned sample bots.

**Physics, briefly:**
- **Grip:** grip = μ × surface × tyre × (g + downforce). Downforce grows with speed².
- **Friction circle:** braking or throttle uses up some of the grip you have for turning.
- **Sliding:** ask for more grip than you have and the car slides. Grip drops, tyres wear fast, and you can spin.
- **DRS** trades corner grip for straight-line speed.
- **Tyres:** softs grip most but wear fastest. All compounds fall off a cliff past ~75% wear, so you need to pit.
- **Grass** gives half grip.
- **Collisions:** car-to-car and wall hits are real impacts. They push you around and cause damage.
- **Pit stops:** return `pit: True` and the pit crew handles everything.
- **Stuck cars** get towed to their box after 10 s.

`print()` works. Module-level variables persist between calls until you redeploy.
`numpy` and the standard library are available. Bots run sandboxed: no network, no file access.

## Hosting your own race (use this repo as a template)

Needs Python 3.9+ with `numpy`. Bot sandboxing uses macOS `sandbox-exec`. On other OSes bots run
unsandboxed, so only host people you trust.

```bash
pip install numpy
# edit the PLAYERS list in manage.py, then:
python3 manage.py init      # creates accounts; passwords land in data/ACCOUNTS.local.txt
python3 server.py           # http://localhost:8765
```

The [live race benchmark](benchmarks/README.md) measures page load times and browser, server and bot CPU usage with a full 22-car grid.

- **Making it public from your own machine:** `./go_live.sh` keeps your Mac awake, runs the server, and opens a
  free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/).
  It then publishes the tunnel address to a secret gist that the static site (in `static/`) reads.
  Run `./go_live.sh --deploy` once from a terminal to put the site on Vercel. Re-run `./go_live.sh`
  after a reboot.
- **Accounts:** `python3 manage.py add NAME` adds a player and `python3 manage.py passwd NAME` resets a
  password. Restart the server after either.
- **Saved data:** everything lives in `data/` (git-ignored): accounts as salted hashes, sessions, uploaded
  scripts, all-time stats, and car positions (saved every 5 s and on shutdown, so a quick restart resumes the
  race mid-lap). `CARS_PER_PLAYER` in `server.py` sets the team size.
- **Admin:** an admin account also gets pause and sim speed (presets or any value from 0.1× to 50×).
  The header shows the actual speed if the CPU can't keep up. Each bot builds its own view of the world
  (`botview.py`) in its own process, so speed scales well with the number of cars. Very high speeds give
  bots less sim time to react, so expect more mistakes.

Files: `server.py` (physics, collisions, lidar, pit autopilot, HTTP/SSE API), `runner.py` + `botview.py` (per-bot
process and its view of the world), `track.py` (circuit geometry), `static/` (the web UI), `sandbox.sb` (bot sandbox profile).

## Google account emails

Pitwall saves the verified email returned by Google when a player signs up, signs in with Google or links a Google account. A returning player with a linked account can choose **Confirm email** in the account menu and select the same Google account without signing out. Dismissing the reminder leaves racing and verification unchanged.

On the server, run `python3 manage.py list --emails` with the same `PITWALL_DATA` or `PITWALL_ACCOUNTS_FILE` as the race service. The private list shows a username and address, `pending` for linked players who have yet to confirm, or `unlinked` for accounts without Google. The default list omits emails. Keep the output out of shared logs and Git.

## Privacy and legal pages

The site has a Privacy Policy, Terms of Use, Cookies & storage, Credits & licenses and Accessibility pages
(`/privacy`, `/terms`, `/cookies`, `/credits`, `/accessibility`, all in `static/js/ui/pages/legal.js`), linked from
every page footer and the More menu. Keep them true to the code:

- **Set `CONTACT_EMAIL`** at the top of `legal.js` to a private inbox. Until then the pages send privacy, copyright and
  legal requests to GitHub issues.
- **Consent** (`static/js/consent.js`): visitors whose time zone is in the EU/EEA, UK or Switzerland get nothing
  optional (site analytics, team anthems on the broadcast) until they allow it. Everyone else gets a notice with a
  one-click opt-out, and a Global Privacy Control or Do Not Track signal turns analytics off. The server also drops
  analytics batches sent with `Sec-GPC: 1`.
- **Players' rights:** `GET /api/my/data` downloads everything stored about the logged-in account, and
  `POST /api/my/delete {confirm: <username>}` deletes it (scripts and their history, livery, profile, bot memory, other
  divisions' and rally files, market items). The name is retired like a kick, and past results keep it. The buttons
  are on `/privacy`.
- **Sign-up** needs `"agree": true` (the "13 or older, Terms and Privacy Policy" checkbox). The account records the
  accepted `TERMS_VERSION` (server.py) and when. Bump it, and `UPDATED` in `legal.js`, when the Terms change.
- **No third-party requests on page load:** Titillium Web is in `static/assets/fonts/` and three.js in `static/vendor/three/`
  (the same for rally in `rally/web/fonts/` and `rally/web/vendor/`). Don't add Google Fonts, CDNs or trackers back
  without updating the Privacy Policy and the consent banner.
- **New assets:** record where every model, texture, sound and font came from, with its license, and add attribution
  to `/credits` when the license asks for it (CC BY does).

## Festive season

From 1 December to 6 January, non-racing pages show holiday lights and snow. The site respects reduced motion and previous opt-outs. The live circuit follows the same game weather and clock throughout the year.

## Hosting on Railway (always on)

The repo has a `Dockerfile` and `railway.json`. On Railway: create a service from this repo (or `railway up`),
add a **volume mounted at `/data`**, and generate a domain. Then create accounts with
`railway ssh -- python3 manage.py init`. On Linux, bot scripts run as an unprivileged user that can't read
the data volume, can't write files, and have network, subprocesses and ctypes blocked by a Python audit hook.
