# Pitwall click audit

[All 174 targets and paths](ux-clicks.csv) · [Previous measurements](https://github.com/siddharthahiremath/pitwall/blob/3fed8b77938c190d47a9c2f9a2bdbd5f714f77b3/docs/ux-clicks.csv) · [Browser tests](../tests/ux-clicks.cjs)

Using the shortest tested routes, **150 standard tasks** average **2.03 actions** across the two layouts. The median is two. **74%** finish in two actions or fewer. The longest standard path takes three. Counting every recorded path, including alternate methods and chained tasks, gives **2.17** on average and **7** at most.

## Opening Garage with separate taps

The shortest routes count a hover followed by a click on desktop, or a continuous press, slide and release on a phone, as one selection. Opening Garage and then choosing a tool with separate clicks or taps adds one action to those paths. The following counts apply that extra action to every such path in the CSV. The mean becomes **2.41**. The PNG import already uses separate taps, including the final upload after preview.

| Layout | Mean | Within two | Three | Four | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| Desktop | 2.37 | 85 | 45 | 20 | 4 |
| Phone | 2.46 | 82 | 46 | 22 | 4 |

Run `PITWALL_TAP_MENUS=1 node tests/ux-clicks.cjs` to test the separate actions directly. The remaining tables use the shortcuts.

## Same goals before and after

All 141 original standard goals are still tested. Their combined average changed from **2.85 to 2.01**. This comparison leaves out the 9 new standard tasks and gives equal weight to each goal on both screens. It includes any changes between the original audit and this branch.

| Layout | Before | Now | Fewer | Same | More | Over 3 before | Over 3 now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 2.63 | 1.96 | 55 | 86 | 0 | 34 | 0 |
| Phone | 3.08 | 2.06 | 93 | 48 | 0 | 44 | 0 |

## Current measurements

Pairs below give **desktop / phone actions** from the F1 broadcast. Public starts signed out. Racer starts signed in.

| Start | Goals | Mean | Median | P95 | Max | ≤2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 150 | 1.98 / 2.07 | 2.0 / 2.0 | 3 / 3 | 3 / 3 | 113 / 108 |
| Public | 63 | 1.81 / 2.00 | 2 / 2 | 3 / 3 | 3 / 3 | 53 / 51 |
| Racer | 87 | 2.10 / 2.13 | 2 / 2 | 3 / 3 | 3 / 3 | 60 / 57 |

| Actions | 0 | 1 | 2 | 3 |
| --- | ---: | ---: | ---: | ---: |
| Desktop | 3 | 34 | 76 | 37 |
| Phone | 1 | 29 | 78 | 42 |

Counting identical pairs of paths once per starting role gives **2.03 / 2.13** across 140 routes. Several answers can share a screen.

## Common routes

| Goal | Before | Now | Current path on phone |
| --- | ---: | ---: | ---: |
| Watch F3 live | 1 / 2 | 1 / 2 | Menu → F3 |
| Check F3 qualifying times | 2 / 3 | 2 / 2 | Schedule → F3 qualifying |
| Find qualifying by date outside the queue | — | 3 / 3 | Schedule → Find race → F3 qualifying |
| See F3 standings | 2 / 3 | 2 / 2 | Standings → F3 |
| Review race incidents | 2 / 3 | 2 / 2 | Schedule → Incidents |
| Create a Pitwall account with Google | 3 / 3 | 3 / 3 | Sign up → Agree → Continue with Google |
| Enter qualifying and start default practice | 4 / 4 | 3 / 3 | Sign up & race → Agree → Continue with Google |
| Apply a finished PNG livery | 6 / 6 | 3 / 3 | Garage → Import PNG → Upload |
| Upload and deploy a Python file | 3 / 3 | 3 / 3 | Slide Garage to My script → Open .py → Deploy |
| Start practice and follow your own car | 5 / 6 | 2 / 2 | Slide Garage to Practice bot → Run & follow |
| Promote practice edits to the race bot | 6 / 6 | 3 / 3 | Slide Garage to Practice bot → Deploy to race → Confirm race deployment |
| Override all five setup levels | 9 / 9 | 3 / 3 | Slide Garage to Setup → All levels → Apply manual setup |
| Publish all four profile fields | 7 / 7 | 2 / 2 | Slide Garage to Edit profile → Publish team page |
| Delete a test account | 5 / 5 | 3 / 3 | Slide Garage to Your data → Delete my account → Delete forever |
| Read my weekly championship gap | — | 1 / 1 | Slide Garage to Race recap |
| Review my best race this week · qualifying | — | 2 / 2 | Slide Garage to Race recap → Qualifying |
| Stop weekly emails | — | 2 / 2 | Slide Garage to Race recap → Turn off emails |

On the phone fixture, the F3 qualifying heading moved from 4,889 px down the report to **179 px**. Each division's result and qualifying tests check that the first row fits on screen. Search uses local finish dates and times, track names and full race IDs. Recent races fall back to their qualifying time until a result arrives. Older records without a timestamp show their ID. The archive loads on demand and a division needs to have published its session.

The normal Google path starts with a typed username in the focused field. Sign up & race uses the balanced starter for a new account. Regular signup lets the player configure it first. The file picker opens from the import button and the player reviews the preview or Python code before uploading, deploying or running it.

## Paths above three actions

| Other path | Desktop | Phone |
| --- | ---: | ---: |
| Override all five setup levels with sliders | 7 | 7 |
| Sign up and start with two custom presets | 6 | 6 |
| Apply a finished PNG livery after signup | 5 | 5 |
| Create account with password | 5 | 5 |
| Publish all four profile fields individually | 5 | 5 |
| Redo a decal edit | 4 | 4 |
| Sign up with Google first | 4 | 4 |

These paths remain in the CSV and the all-path average. The standard setup path accepts five numbers at once. A manual slider edit counts once for each slider. A blank profile accepts a pasted tab-separated row in the headline field. Replacing existing values asks for confirmation. Password signup requires the password option to be enabled. The signup-to-PNG path combines two goals and keeps the explicit upload step.

## By area

| Area | Goals | Mean | Max |
| --- | ---: | ---: | ---: |
| Account | 4 | 2.50 / 2.50 | 3 / 3 |
| Broadcast | 12 | 1.75 / 2.17 | 3 / 3 |
| Car setup | 6 | 2.50 / 2.50 | 3 / 3 |
| Discord | 8 | 1.75 / 1.75 | 3 / 3 |
| Getting started | 2 | 3.00 / 3.00 | 3 / 3 |
| Help | 6 | 2.17 / 2.17 | 3 / 3 |
| Live decisions | 5 | 1.60 / 2.00 | 2 / 3 |
| Live racing | 13 | 1.08 / 1.46 | 2 / 3 |
| Livery | 14 | 2.29 / 2.29 | 3 / 3 |
| Markets | 10 | 1.70 / 1.70 | 3 / 3 |
| My script | 10 | 2.30 / 2.30 | 3 / 3 |
| Practice | 11 | 2.09 / 2.27 | 3 / 3 |
| Privacy | 5 | 2.20 / 2.20 | 3 / 3 |
| Race recap | 5 | 1.80 / 1.80 | 2 / 2 |
| Race results | 11 | 1.91 / 1.91 | 3 / 3 |
| Standings | 7 | 1.86 / 1.86 | 2 / 2 |
| Team profile | 7 | 2.00 / 2.00 | 3 / 3 |
| Team results | 5 | 2.20 / 2.20 | 3 / 3 |
| Telemetry | 4 | 2.50 / 2.50 | 3 / 3 |
| Wallet | 5 | 2.40 / 2.40 | 3 / 3 |

## What the numbers measure

- Chrome runs the local client at 1440 × 900 and touch-emulated 390 × 844 with reduced motion. [Fixtures](../tests/ux-clicks/fixture.cjs) intercept requests, replace the identity provider and simulate the race and account state. No live accounts, deployments, transactions or uploads are used.
- The 344 checks include 150 standard tasks, 16 variants, 1 chained task, 3 admin tasks and 4 tasks specific to one layout. Blank counts indicate a control exclusive to the other layout. A zero means the answer is visible on arrival.
- Each scenario starts in a clean context. Checkpoints within it count all actions from home. Some require an active car, a break between races, holdings or a saved script. The CSV describes the prerequisites.
- Count clicks, taps, manual field focus, range changes, file chooser triggers and confirmations. A native select counts as opening and choosing. Exclude typing, keyboard shortcuts, scrolling, waiting, OS file selection and external provider steps. The mobile dock appears on live feeds only. The Google button itself counts.
- These are known routes with equal weight. Discovery time, live task frequency and real user completion rates are unmeasured. Repeated options use representative choices. Reports use 22 rows per division. Exact positions can vary with fonts and content. P95 uses nearest rank.

## Replay

From the repository root with Chrome and Node installed, install Playwright if needed. The full run checks both layouts. The shorter command runs only the indicated suites.

```sh
npm install --no-save --package-lock=false playwright@1.57.0
node tests/ux-clicks.cjs results livery
node tests/ux-clicks.cjs --check --write
git diff -- docs/ux-clicks.csv
```

The [reporter](../tests/ux-clicks/report.cjs) fails `--check` when any standard route takes over three actions or at most half finish within two on either layout. It prints every exception, including variants and chains. Use `--check` alone to keep the CSV untouched. Review changes to the paths, assertions and groups before refreshing this snapshot. Add new goals in [the suites](../tests/ux-clicks) and assert the visible outcome or request.

## Compare desktop and phone screenshots

Run the [screenshot tool](../tests/ux-screens.cjs) from a checkout with the click audit, Chrome and Playwright. Pass two local Git revisions followed by a new output directory. For example, to compare the original navigation with the current client, run

```sh
node tests/ux-screens.cjs 603bcd1 HEAD ../pitwall-screens
```

Open `../pitwall-screens/index.html` to compare the live header, signed-out view, account menu, Garage, schedule, F1 results and F3 qualifying. Select an image for its original size. The gallery embeds the screenshots and works offline. The same directory contains the original PNGs and `measurements.json`.

The tool loads each revision's committed static files with the current checkout's [local fixture](../tests/ux-clicks/fixture.cjs). Both clients see the same race, account and 22-row tables. The first revision should use the original mobile menu and the second should have the division shortcuts. The comparison records the bottom of the live navigation, partially or fully hidden links, vertical position of the F3 grid and the number of complete F1 rows visible vertically. Horizontal clipping can still hide columns. Only the original F3 detail view is scrolled. The arrival view shows what appears before scrolling.
