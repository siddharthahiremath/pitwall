# Pitwall · API v3

Write one Python bot for your two cars. Start with the [v3 starter](examples/v3_template.py) and change one decision at a time. Keep your racing scripts and trained models private, including in direct messages. Discuss techniques and help others debug.

```python
API = 3

def drive(state):
    # Try moving one metre left. The built-in driver handles speed and steering.
    return {"line": 1.0}
```

Use `steer`, `throttle` and `brake` instead to drive yourself. The server takes care of ERS, DRS, tyre selection and stops until you override them. Set `manual_pit=True` in the returned controls to drive the pit lane. See **API → API v3** on the site for the new sensors and controls. V1 and v2 scripts still run. Everyone races with the same evolving surface, wind, wakes, tyre and battery temperatures.

The first qualifying session seeds F1 and F2 with up to 11 teams each. Remaining teams and later newcomers start in F3. From then on each division has its own qualifying, at the same time and on the same track, which sets its grid. One classified podium by either car promotes the team one level at the next qualifying after results are available. Teams with the lowest best-car finishes move down when space is needed. F1, F2 and F3 score separately. Previous results stay in the full season and all-time tables.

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

## Playing

1. Open the race site and click **Sign up**. Pick a username and follow the sign-in prompt. Returning players can use **Log in**.
2. Choose a car setup and when to pull out for a pass. Click **Start my team & watch** to follow one car in live practice and enter your team for the next qualifying. The generated Python bot is yours to edit. Practice and race scripts are saved separately.
3. To code directly, choose **Write my own script** instead. **My script** opens the first-lap setup if you have no race script yet. Otherwise it opens your saved race bot. Edit it, then hit **Deploy** (or ⌘S), or use **Upload .py**. A new team's cars join at the next qualifying. Every deploy after that hot-swaps the code on all of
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

## Hosting on Railway (always on)

The repo has a `Dockerfile` and `railway.json`. On Railway: create a service from this repo (or `railway up`),
add a **volume mounted at `/data`**, and generate a domain. Then create accounts with
`railway ssh -- python3 manage.py init`. On Linux, bot scripts run as an unprivileged user that can't read
the data volume, can't write files, and have network, subprocesses and ctypes blocked by a Python audit hook.
