# Pitwall Dev click audit

[All 212 targets and paths](ux-clicks.csv) · [Browser tests](../tests/ux-clicks.cjs)

**179 standard tasks** average **2.09 actions** across the two layouts. The median is two. **69%** finish in two actions or fewer. The longest standard path takes three ordinary clicks or taps. Counting every recorded path, including alternate methods and chained tasks, gives **2.25** on average and **7** at most.

## Ordinary taps before and after

These are the shortest **ordinary click and tap** routes. The current suite opens every menu explicitly. It never relies on hovering, sliding or a keyboard shortcut to open a tool. For the prior navigation, count one extra tap for opening Garage wherever the old audit used a hover or slide.

| Layout | Prior mean | New mean | Fewer | Same | More | Four before | Over three now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 2.35 | 2.04 | 56 | 123 | 0 | 27 | 0 |
| Phone | 2.46 | 2.13 | 56 | 123 | 0 | 30 | 0 |

Signed-in drivers can open the script editor, practice bot and livery designer or pit garage directly from the timing panel. The break panel includes car setup. Garage still offers the editors, PNG import, telemetry and decision feeds. Account opens the introduction field directly. Account deletion still requires typing the username and pressing Delete forever.

## Original audit compared with today

All 169 original standard goals are still tested. Their combined average changed from **2.91 to 2.07**. This comparison leaves out the 10 new standard tasks and gives equal weight to each goal on both screens. It includes any changes between the original audit and this branch.

| Layout | Before | Now | Fewer | Same | More | Over 3 before | Over 3 now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 2.65 | 2.02 | 68 | 99 | 2 | 42 | 0 |
| Phone | 3.18 | 2.12 | 122 | 47 | 0 | 54 | 0 |

## Current measurements

Pairs below give **desktop clicks / phone taps** from the F1 broadcast. Public starts signed out. Racer starts signed in.

| Start | Goals | Mean | Median | P95 | Max | ≤2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 179 | 2.04 / 2.13 | 2 / 2 | 3 / 3 | 3 / 3 | 126 / 121 |
| Public | 78 | 1.79 / 2.01 | 2.0 / 2.0 | 3 / 3 | 3 / 3 | 66 / 62 |
| Racer | 101 | 2.23 / 2.23 | 2 / 2 | 3 / 3 | 3 / 3 | 60 / 59 |

| Actions | 0 | 1 | 2 | 3 |
| --- | ---: | ---: | ---: | ---: |
| Desktop | 4 | 38 | 84 | 53 |
| Phone | 1 | 32 | 88 | 58 |

Counting identical pairs of paths once per starting role gives **2.10 / 2.20** across 163 routes. Several answers can share a screen.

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
| Apply a finished PNG livery | 8 / 8 | 3 / 3 | Garage → Import PNG → Upload |
| Upload and deploy a Python file | 3 / 3 | 3 / 3 | My script → Open .py → Deploy |
| Start practice and follow your own car | 5 / 6 | 2 / 2 | Practice bot → Run & follow |
| Promote practice edits to the race bot | 6 / 6 | 3 / 3 | Practice bot → Deploy to race → Confirm race deployment |
| Override all five setup levels | 9 / 9 | 3 / 3 | Setup → All levels → Apply manual setup |
| Publish all four profile fields | 7 / 7 | 3 / 3 | Garage → Edit profile → Publish team page |
| Delete a test account | 5 / 5 | 3 / 3 | Account → Delete account… → Delete forever |
| Pin my penalty details | 4 / 4 | 3 / 3 | Garage → Telemetry → Penalty dot |
| Read F2 decision values | 2 / 5 | 2 / 2 | Garage → F2 decisions |
| Publish an introduction | 5 / 5 | 3 / 3 | Account → Edit introduction → Publish team page |
| Save a custom racing number | 5 / 5 | 3 / 3 | Customizer → Add text → Save |
| Save all three garage colours | 7 / 7 | 3 / 3 | Garage → Midnight colour set → Save garage |
| Find the qualifying leader | 2 / 3 | 2 / 2 | Benchmarks → Qualifying |
| Review the sale quote | 2 / 3 | 2 / 2 | Markets → Sell |

On the phone fixture, the F3 qualifying heading moved from 4,889 px down the report to **179 px**. Each division's result and qualifying tests check that the first row fits on screen. Search uses local finish dates and times, track names and full race IDs. Recent races fall back to their qualifying time until a result arrives. Older records without a timestamp show their ID. The archive loads on demand and a division needs to have published its session. In the original audit, the PNG path required signing in again. It was recorded as a variant and stays outside the matched comparison.

The normal Google path starts with a typed username in the focused field. Sign up & race uses the balanced starter for a new account. Regular signup lets the player configure it first. The file picker opens from the import button and the player reviews the preview or Python code before uploading, deploying or running it.

## Paths above three actions

| Other path | Desktop | Phone |
| --- | ---: | ---: |
| Override all five setup levels with sliders | 7 | 7 |
| Sign up and start with two custom presets | 6 | 6 |
| Publish all four profile fields individually | 6 | 6 |
| Apply a finished PNG livery after signup | 5 | 5 |
| Create account with password | 5 | 5 |
| Save three individually chosen garage colours | 5 | 5 |
| Buy and sell a new position | 5 | 5 |
| Redo a decal edit | 4 | 4 |
| Sign up with Google first | 4 | 4 |

These paths remain in the CSV and the all-path average. The standard setup path accepts five numbers at once. A manual slider edit counts once for each slider. A blank profile accepts a pasted tab-separated row in the headline field. Replacing existing values asks for confirmation. Garage palettes change three colours together. Each trade retains its own review. Password signup requires the password option to be enabled. The signup-to-PNG path combines two goals and keeps the explicit upload step.

## By area

| Area | Goals | Mean | Max |
| --- | ---: | ---: | ---: |
| Account | 4 | 2.50 / 2.50 | 3 / 3 |
| Benchmarks | 12 | 1.75 / 1.75 | 3 / 3 |
| Broadcast | 13 | 1.69 / 2.15 | 3 / 3 |
| Car setup | 6 | 2.50 / 2.50 | 3 / 3 |
| Discord | 9 | 1.67 / 1.67 | 3 / 3 |
| Endurance | 3 | 1.67 / 2.67 | 2 / 3 |
| Garage | 9 | 2.44 / 2.44 | 3 / 3 |
| Getting started | 2 | 3.00 / 3.00 | 3 / 3 |
| Help | 7 | 2.29 / 2.29 | 3 / 3 |
| Live decisions | 6 | 2.00 / 2.00 | 2 / 2 |
| Live racing | 15 | 1.00 / 1.40 | 2 / 3 |
| Livery | 14 | 2.29 / 2.29 | 3 / 3 |
| Markets | 10 | 1.70 / 1.70 | 3 / 3 |
| My script | 13 | 2.31 / 2.31 | 3 / 3 |
| Practice | 12 | 2.17 / 2.33 | 3 / 3 |
| Privacy | 5 | 2.40 / 2.40 | 3 / 3 |
| Race results | 11 | 1.91 / 1.91 | 3 / 3 |
| Standings | 7 | 1.86 / 1.86 | 2 / 2 |
| Team profile | 7 | 2.86 / 2.86 | 3 / 3 |
| Team results | 5 | 2.60 / 2.60 | 3 / 3 |
| Telemetry | 4 | 2.50 / 2.50 | 3 / 3 |
| Wallet | 5 | 2.40 / 2.40 | 3 / 3 |

## What the numbers measure

- Chrome runs the local client at 1440 × 900 and touch-emulated 390 × 844 with reduced motion. [Fixtures](../tests/ux-clicks/fixture.cjs) intercept requests, replace the identity provider and simulate the race and account state. No live accounts, deployments, transactions or uploads are used.
- The 419 checks include 179 standard tasks, 17 variants, 7 chained tasks, 4 admin tasks and 5 tasks specific to one layout. Blank counts indicate a control exclusive to the other layout. A zero means the answer is visible on arrival.
- Each scenario starts in a clean context. Checkpoints within it count all actions from home. Some require an active car, a break between races, holdings or a saved script. The CSV describes the prerequisites.
- Count clicks, taps, manual field focus, range changes, file chooser triggers and confirmations. A native select counts as opening and choosing. Exclude typing, keyboard shortcuts, scrolling, waiting, OS file selection and external provider steps. The Google button itself counts.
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
