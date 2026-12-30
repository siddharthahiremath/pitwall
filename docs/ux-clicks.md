# How many clicks does Pitwall take?

[All 163 targets, click paths and caveats](ux-clicks.csv) · [Replay script](../tests/ux-clicks.cjs) · Web client at `617e90f`

The **141 comparable goals** average **2.63 desktop clicks** and **3.08 phone taps** (2.85 with equal device weight). Phone takes more actions on 60 goals. Of the 20 phone goals requiring five or more taps, 18 start signed in. The longest standard task is a full manual setup at nine actions. The longest tested sequence is signup through applying a PNG at 10 actions.

## Clicks by starting state

Each pair gives **desktop / phone**. The last two columns count goals. Public starts signed out and Racer starts signed in. Each goal has equal weight, independent of traffic.

| Start | Goals | Mean | Median | P90 | P95 | Max | ≤2 | ≥5 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| All | 141 | 2.63 / 3.08 | 2 / 3 | 5 / 5 | 5 / 5 | 9 / 9 | 79 / 50 | 16 / 20 |
| Public | 61 | 1.93 / 2.59 | 2 / 3 | 3 / 4 | 4 / 4 | 5 / 6 | 49 / 30 | 1 / 2 |
| Racer | 80 | 3.16 / 3.45 | 3 / 3 | 5 / 5 | 5 / 6 | 9 / 9 | 30 / 20 | 15 / 18 |

| Actions | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Desktop | 3 | 25 | 51 | 28 | 18 | 12 | 2 | 1 | 0 | 1 |
| Phone | 1 | 11 | 38 | 47 | 24 | 14 | 4 | 1 | 0 | 1 |

Several questions share one route, especially on a race report. Counting identical pairs of desktop and phone paths once per starting role gives **2.71 / 3.12** across 131 pairs.

## Paths worth inspecting

| Goal | Desktop | Phone | What the user does from F1 |
|---|---:|---:|---|
| Watch F3 live | 1 | 2 | F3, via Menu on phone |
| Check the current F3 grid | 2 | 3 | F3 → Grid after qualifying. Shows pole and gaps |
| Check F3 championship points | 2 | 3 | Standings → F3, via Menu on phone |
| Check qualifying for a listed race in any division | 2 | 3 | Schedule → finished race, via Menu on phone. Scroll to the correct grid |
| Find a race through a participant | 3 | 4 | Standings → team row → history entry, via Menu on phone |
| Create a Pitwall account with Google | 3 | 3 | Sign up → type in focused username field → Agree → Continue with Google |
| Enter qualifying and start practice from signup | 4 | 4 | Same path → Send it. Accept default presets and wait through intro |
| Follow my F2 car | 2 | 1 | F2 → own row on desktop. Watch my team in F2 on phone |
| Upload and deploy a Python file | 3 | 3 | Account → My script → Upload .py. Choosing a file submits it immediately |
| Start practice and watch my car | 5 | 6 | Practice → Run my bot here → Run in practice → Close → own row, via Menu on phone |
| Transfer practice changes to the race bot | 6 | 6 | Account → Practice → copy → Close → Account → My script → paste → Deploy. Keyboard operations excluded |
| Save an image decal | 4 | 4 | Account → Livery → Add image → Save |
| Apply a complete PNG | 6 | 6 | Account → Livery → Paint → Upload a PNG → Choose image → Upload |
| Publish all four profile fields | 7 | 7 | Account → My team → Edit → headline already focused → three more fields → Publish |
| Override all five setup levels | 9 | 9 | Account → Car setup → adjust five controls → Lock this setup → Save setup |

The 10-action signup-to-PNG sequence combines signup, closing First Drive and the six-action upload. Google-first signup takes four because it needs a final submit. Password signup takes five when enabled. Changing two presets before Send it takes six from home. These variants and the chain are outside the mean.

## What to change first

1. **Expose Upload finished PNG beside Add image.** Open the file picker directly, preview the sheet and keep the final Upload action. Account → Livery → Upload finished PNG → Upload would take four clicks. A first-drive shortcut could also skip the return to Account.
2. **Keep useful confirmations.** In My script, selecting a Python file deploys immediately while pasted changes need Deploy. Load the file into the editor for review and keep an explicit Deploy. Preserve account deletion and livery removal safeguards even if they raise the mean.
3. **Surface qualifying by division.** On the [race report](../static/js/ui/pages/race.js) the section is called Grid. With 22 entries per table, F1, F3 and F2 grid headings sit at 450, 1,431 and 2,413 px on desktop. On phone they start at 3,907, 4,889 and 5,871 px. F3 is nearly six screens from the top. Put Results and Qualifying links for each division on the schedule card and at the top of the report. Link to the correct section and focus it. Aim for the first qualifying row in view after the same two or three actions.
4. **Make an older race findable.** The [rolling queue](../race/schedule.py) defaults to four previous races. Team history depends on knowing a participant and finding a current-season entry. An arbitrary date outside that set has no general browser in this UI. Add an archive by date, track and division using the existing [race list](../server.py). Carry the division and season through team links. Currently an F3 row opens a [team page](../static/js/ui/pages/team.js) that fetches unfiltered standings after three clicks or four taps.
5. **Separate Live order from Season standings, and Practice track from Practice script.** On phone the bottom Standings tab shows the current race. The championship is in Menu. Direct Schedule and Season standings links could save one tap on 21 of 141 baseline routes, moving the phone mean to 2.93 if nothing else moved. Test that against lost broadcast space.
6. **Keep racers in context.** Add Run & follow to the practice editor and use it to close the editor and select the car. Target three desktop clicks or four taps from the track route. Add Review for race → Deploy in the practice editor to remove the clipboard transfer and reduce six clicks to four. Keep Car expanded after switching on live decisions.
7. **Explain setup before editing.** A single effective override costs five actions. An unlocked save costs four and the [director](../race/director.py) still uses bot or neutral settings. During a session the [server](../server.py) rejects Save after four wasted actions. Show Bot / Manual and the availability window up front. Allow a draft while locked and show which settings will apply. Five intentional adjustments explain most of the nine-action maximum.

The proposed click counts are design targets. Replay the changed journeys before claiming any savings.

## Area breakdown

| Area | Goals | Mean desktop / phone | Max desktop / phone |
|---|---:|---:|---:|
| Car setup | 5 | 4.60 / 4.60 | 9 / 9 |
| Team profile | 7 | 4.43 / 4.43 | 7 / 7 |
| Livery | 13 | 4.00 / 4.00 | 6 / 6 |
| Telemetry | 4 | 3.50 / 4.00 | 4 / 5 |
| Practice | 11 | 3.36 / 3.73 | 6 / 6 |
| Wallet | 5 | 2.60 / 3.60 | 4 / 5 |
| Getting started | 2 | 3.50 / 3.50 | 4 / 4 |
| My script | 10 | 3.50 / 3.50 | 5 / 5 |
| Live decisions | 5 | 1.60 / 3.40 | 2 / 5 |
| Privacy | 5 | 3.20 / 3.20 | 5 / 5 |
| Team results | 4 | 2.50 / 3.00 | 3 / 4 |
| Markets | 10 | 1.90 / 2.90 | 3 / 4 |
| Standings | 7 | 1.86 / 2.86 | 2 / 3 |
| Race results | 10 | 1.80 / 2.80 | 2 / 3 |
| Broadcast | 12 | 2.00 / 2.75 | 5 / 6 |
| Account | 4 | 2.50 / 2.50 | 3 / 3 |
| Help | 6 | 2.17 / 2.17 | 3 / 3 |
| Discord | 8 | 1.75 / 1.75 | 3 / 3 |
| Live racing | 13 | 1.08 / 1.46 | 2 / 3 |

## Measurement contract

- 322 browser checkpoints across 163 targets. The [CSV](ux-clicks.csv) also records 12 variants, 1 chained journey, 3 admin tasks, 4 layout-specific tasks, 2 blocked attempts. These are excluded from the baseline. Blocked rows measure the attempt up to the obstacle. Blank cells mean a layout-specific control. A zero in the baseline means the goal is available on arrival. A blocked zero means no entry point. Each scenario starts in a clean browser context. Checkpoints in a scenario are cumulative from home.
- Local web UI in Chrome at 1440 × 900 and touch-emulated 390 × 844. Start on the F1 broadcast, normally mid-race, with consent set, low graphics and reduced motion. The two first-visit variants choose their own browser time zones and start without a consent record. Some flows need a break, existing script, active practice, holdings, verification or another eligible state. First-visit variants show that choosing necessary storage takes one or two actions depending on the notice.
- Count intentional taps or clicks on controls, field focus, range changes, in-app file chooser triggers and confirmations. A native select is modelled as open plus pick. Exclude typing, automatic focus, clipboard shortcuts, scrolling, waiting, browser chrome, OS file selection and external identity or invite steps. The mocked provider button counts. No manual URL entry or deep-link shortcuts.
- The [fixture](../tests/ux-clicks/fixture.cjs) serves local client files, routes requests in memory, disables WebSockets and service workers, and mocks accounts, race state and transactions. No live accounts, uploads, purchases or control requests. A check verifies the target content, UI state, download or outgoing request. It does not verify production services. A rendered table can be below the fold. Heading offsets measure page position, not the distance a user must scroll or the number of swipes.
- Race reports repeat a 22-row sample per division to make layout comparable. Polling, local fonts, browser versions and real field sizes can change distances. Equivalent repeated choices such as cameras, versions and colours use representative paths. The audit covers the primary web client. Local guest demos, unrelated clients and every permutation of edits are outside scope.
- These are scripted routes a knowledgeable user can take. They estimate interaction cost. They do not prove shortest paths, task success rates, actual traffic averages or time to discovery. Percentiles use nearest rank. For prioritization, measure real completion and abandonment by task and device with appropriate consent.

## Reproduce

From the repository root with Chrome installed and Node able to resolve Playwright (tested with 1.57.0), run the following. Install Playwright only if missing. No race server or credentials are needed.

```sh
npm install --no-save --package-lock=false playwright@1.57.0
node tests/ux-clicks.cjs results livery
node tests/ux-clicks.cjs --write
git diff -- docs/ux-clicks.csv
```

A full run without `--write` prints the distribution and summaries. The CSV is replaced only after a successful full run. Investigate failures before accepting a new baseline. A fixed blocker should become a positive completion check. Add new journeys in [the suites](../tests/ux-clicks), use the action helpers, assert the outcome with `check` and update this snapshot after reviewing the diff.
