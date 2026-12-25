# Review of the December 24 engine report

Reviewed against [main at `fdcea85`](https://github.com/siddharthahiremath/pitwall/tree/fdcea85abdba6f201d3521c3228110cedfa5edf7). The numbers match the original 33 claims. I found **20 confirmed issues**, **9 that need qualification**, and **4 I would close as reported**. Local simulations and code inspection establish what can happen. They do not measure how often it happens in competition. No live server was tested.

## What to address first

1. **Lap counting and classification (#5, #18–21).** A car can lose a lap at its assigned box, gain one after a tow, or miss the flag because of iteration order. Correct those before changing pit geometry or track-limit policy.
2. **Penalties and promotions (#1, #7, #22).** Preserve the debt and the state that prevents duplicate charges. Only process a promotion when the upper division can make room.
3. **Bot commands (#9, #10, #26, #28).** Honor the requested service and make startup and failure behavior deterministic. Review #23 separately as a security concern.

## Rules and pit lane

| # | Verdict | Finding |
|---|---|---|
| 1 | Confirmed | A stuck car left service with 5 s still owed and 0 s served. Any debt left at classification still counts against race time. Calling `begin_serve()` inside `tow()` alone would start serving an existing debt **before** the wreck surcharge is added. Apply all charges first, then start serving once. See `server.py:994–1013,1918–1923,2149–2155,2204–2211`. |
| 2 | Confirmed | In practice an explicit v3 command opened DRS fully while braking outside a zone, with `drs_available=False`. The v3 default assist respects the zone. Explicit inputs bypass it. Decide how to preserve legacy practice behavior when aligning the sensor and enforcement. See `server.py:1820–1822,1884–1909,2118–2119` and `race/dynamics.py:assist`. |
| 3 | By design | The published rules explicitly delete qualifying laps by **centre offset > 8.9 m** and penalize races by **all four tyres clear**. Both examples reproduce, including a sideways car at 9.1 m. Unifying these changes the rules. See `static/js/ui/pages/docs.js:39`, `race/director.py:266` and `server.py:846–855`. |
| 4 | Confirmed | A correctly aligned car at −20 m entered from the grass. Capture has only an upper lateral bound and precedes wall and track-limit checks. The exact permitted entry width is a design decision. See `server.py:2137–2148,2164,2224`. |
| 5 | Confirmed | Slots 0–27 are before the line, 29–41 after it. **Slot 28 is on the line.** Automated v3 parking there can skip a completed lap entirely. See the reproduction below and `track.py:134–142`, `server.py:1129–1132,1247–1249,1276–1327`. |
| 6 | Qualified | Two cars in separate runs went off during the finishing step. Both got 5 s. Interpolating each pose at the line showed one still legal at 8.481 m and one already off at 8.521 m. Judge the crossing pose when the order matters. Skipping the whole step would excuse the second case. See `server.py:2224–2249`. |
| 7 | Confirmed | Saving and restoring during one continuous excursion took 5 s to 10 s. A single severe speeding episode went from 40 s to 80 s. Persist `tl_armed`, `tl_on_t` and `speeding_tier`. Initialize the last one on every car first because the saver uses unconditional `getattr`. See `server.py:740–741,1215,2143,2389–2418`. |

### Reproducing the missed lap in slot 28

On Classic at 120 Hz, place a v3 car 0.2 m past pit entry, aligned on the centreline with all three checkpoints recorded. Request a stop with automatic lane control and release. Step through pit exit. Repeat at initial speeds of 5, 22, 45 and 80 m/s. Of 168 stops across all 42 slots, only slot 28 missed the lap. These three adjacent slots gave the same results at all four speeds.

| Zero-based slot | Box position relative to line | Lap increment | Tyre age at exit in laps |
|---|---:|---:|---:|
| 27 | −10 m | 1 | 1 |
| 28 | 0 m | 0 | 0 |
| 29 | +10 m | 1 | 0 |

At slot 28 the car stopped less than 0.4 mm short. `park()` snapped it to the mark and returned without `after_move()`. The next motion began at zero, so the crossing was lost. The same concern applies to manual parking just short of that mark. A crossing must be counted exactly once, including when parking changes the position. Moving every garage is unnecessary to fix this loss.

<details>
<summary>Run the slot comparison locally</summary>

Run this from the repository root with the test dependencies installed. It uses a fresh simulation for each stop and injects a single pit command without launching a bot process. The second output column lists slots with an incorrect lap count. The final column shows (lap increment, tyre age) for slots 27–29.

```python
import math
import server as S
from tests.sim.race_tools import bot

def pit_stop(slot, speed):
    sim = S.Sim()
    S.SIM = sim
    sim.rules = "race"
    car = S.Car(1, "probe", 1, bot("v3_template"), slot, "#fff")
    sim.cars[car.name] = car
    car.worker.api = 3
    car.status = "track"
    car.s = S.track.pit_entry_s + 0.2
    car.idx = S.track.idx_at(car.s)
    car.x, car.y, car.h = S.track.point_at(car.s)
    car.vx, car.vy = speed * math.cos(car.h), speed * math.sin(car.h)
    car.cp, car.lap_start = [True] * 3, 0.0
    sim.apply_controls(car, {"pit": True, "release": "auto"})
    for _ in range(60 * S.PHYS_HZ):
        sim.step(1 / S.PHYS_HZ)
        if car.pit_stops and car.status == "track":
            return car.laps, car.laps - car.tyre_laps0
    raise AssertionError(f"Stop did not complete for slot {slot}")

for speed in (5, 22, 45, 80):
    results = [pit_stop(slot, speed) for slot in range(S.track.max_boxes)]
    print(speed, [slot for slot, (laps, age) in enumerate(results) if laps != 1],
          results[27:30])
```

</details>

## Physics, controls and telemetry

| # | Verdict | Finding |
|---|---|---|
| 8 | Superseded | Commit `40a73e4` changed the geometry. Each wheel is projected independently and the penalty test clips tyre treads against road edges. The cited heading shortcut is gone. See `server.py:834–855`, `track.py:210–235` and `tests/sim/test_track_limits.py`. |
| 9 | Confirmed | A v2 car on soft stayed on soft for both top-level wet choices. Explicit `service.compound` worked. The parser accepts wet tyres but the fallback in `server.py:1240` checks only slicks. |
| 10 | Confirmed | A dry v3 two-tyre request on soft became four mediums. Explicitly specifying soft kept two. The assist fills an omitted compound before the crew enforces same-compound service. See `race/dynamics.py:assist` and `server.py:1238–1242`. |
| 11 | By design | Both charges accrue outside races. The existing practice test expects a speeding charge. A forced unsafe release also added 10 s in practice and qualifying. Neither charge is served there, and the grid clears them. See `tests/sim/test_v2_bots.py:test_pit_speeding_is_penalised_and_careful_bots_are_not`, `static/js/ui/pages/docs.js:106` and `race/director.py:582–585`. |
| 12 | Qualified | A 3 s service and its hard-tyre plan survived results and track reveal, then resumed in the next qualifying session. The penalty cleared. Grid formation also retained DRS position and track-limit arming, though a legal grid position normally rearms it. See `server.py:1671–1714,2230–2242` and `race/director.py:244–259,379–384,580–585`. |
| 13 | Confirmed | Both collision paths use fixed mass and inertia despite the setup description. A central 10 m/s impact gave identical outgoing speeds of 3.75 and 6.25 m/s for 800/800 kg and 788/830 kg. See `server.py:1426–1500` and `race/setup.py:1–10`. |
| 14 | Confirmed | Control updates ran on physics steps 7, 13, 19 and so on. The first is one step late. Subsequent intervals are six steps. The world is built before the step advances sim time, so its first timestamp is still 50 ms. See `server.py:2075–2083,2105–2106,2225`. |
| 15 | Confirmed | A tow retained 120 kW and 0.75 wake through a conditions update. These stale readings do not indicate continuing deployment in the box. See `server.py:799–814,932,2065–2069` and `race/dynamics.py:Conditions.step`. |
| 16 | Confirmed | At 2 m/s with full off-brake harvest, an 809 kg car stored 1,771 J while losing only 728 J of kinetic energy in one step. With 1 J of capacity left at 20 m/s it still reported −250 kW and applied full drag. Charge is capped, but power and drag are inconsistent. See `server.py:932–940`. |
| 17 | Qualified | Snapshot `grip` is the wear-based tyre factor. A wet adaptive probe gave 1.000 there and 0.463 for contact grip. Bot telemetry already separates contact grip and available acceleration. A visible HUD error was not established. See `server.py:857–874,1354–1373,2289`. |

## Timing, divisions and bot operation

| # | Verdict | Finding |
|---|---|---|
| 18 | Confirmed | With the v3 starter on Classic, slots 0 and 27 posted 84.567 s and 84.833 s on their first return from the pits. Slots 28 and 29 posted no time then. The director reads the new lap's flying flag. Preserve the completed lap's eligibility separately. See `server.py:1324–1327` and `race/director.py:274–288`. |
| 19 | Confirmed | A lone unfinished car in `pit_in` lost the runoff immediately. It received no finish time but still qualified for points at 9 of 10 laps. Both directors filter for on-track cars. See `race/director.py:181–184`, `race/support.py:250–253` and `race/standings.py:classify`. |
| 20 | Qualified | All three timing defects reproduce. A finished car can replace fastest lap. A lapped car processed before the winner on the same step misses that flag. After 80 minutes any crossing can trigger the flag and winner announcement. **The announced car need not win** because classification sorts finishers by laps first. See `race/director.py:21,268–301` and `race/standings.py:classify`. |
| 21 | Confirmed | Towing from 76% of a lap to slot 0 preserved all checkpoints and awarded a lap on exit without driving the rest of the circuit. From 26%, the same tow filled 69 timing points without driving them, then held the index at 93 while the car was at point 4. Slot 32 instead retained point 24. Invalidate the interrupted lap and reset timing history together. See `server.py:1918–1923` and `race/timing.py:progress,update,forget`. |
| 22 | Confirmed | A void F1 result and three different classified F2 podium teams grew F1 from 11 to 14 through `allocate()`. An abandoned race with populated rows still supplies relegation order. Handle the affected pair of divisions independently so an unrelated result can proceed. See `race/divisions.py:advance,allocate` and `race/director.py:792–796`. |
| 23 | Qualified | The bot and protocol writer share a process. Treat runner output as untrusted and validate messages on the host. This is a credible integrity concern. The review did not test message forgery or establish a sandbox escape or cross-team access. |
| 24 | Qualified | Starting adaptive physics with a car **already on track** and no conditions produced six exceptions before step 7. Normal boxed starts avoid this. A recent race restore with saved weather and surface initializes conditions. The run loop catches step exceptions. See `server.py:985–986,2057–2064,2347–2354` and `race/director.py:764–773`. |
| 25 | Unsupported | No out-of-range index reproduced for valid distances on Classic or lengths 3999.999, 4000, 4000.001 and 4000.006 m, including adjacent floats at the seam and all 41 lookaheads. The server allocates a partial last cell. Rounding the bot length to centimetres can shift the seam but cannot round it past the next 40 m boundary. See `race/dynamics.py:Conditions`, `track.py:278` and `botapi/v3.py:sensors`. |
| 26 | Confirmed | A new host can be send-ready while still reporting v1. The world then lacked both extras in a one-car probe. Other bots can cause shared extras to be included, but v3 per-car fields still depend on that car's API. Normal respawn retains the old API until the handshake. Trial swaps follow a different path. See `server.py:332–371,394–402,421–423,482–483,1792–1798,1831`. |
| 27 | Qualified | Mutating track data affected a teammate and the next tick. Session edits reached the teammate only in the same world. Each new JSON tick rebuilds that data. Team memory is shared intentionally. This is confined to a team's runner. See `runner_core.py:state_for` and `botapi/v2.py:build_state_v2`. |
| 28 | Confirmed | A hang can retain the last command until the 3 s watchdog. An explicit error applies braking at the next control tick but retains DRS, pit and ERS requests. Some error writers omit the worker lock. No lost update was demonstrated. See `server.py:444–450,492–505,603–615,1860–1864,2086–2103`. |
| 29 | Confirmed | At 24.9 m into entry and +3.9 m lateral offset, the first rail step moved 7.27 m and reported 873 m/s. Lane speed stayed 5 m/s. With the same offset at 0.1 m into entry it reported 5.04 m/s. Blend from the actual capture point. See `track.py:256–260` and `server.py:1276–1294,2140–2147`. |
| 30 | Qualified | The safety car is disabled by default. With it enabled, no penalty occurred while the other car was in the pits. After it rejoined behind at speed, the frozen order produced a 5 s charge after more than 10 s. See `server.py:1925–1964`. |
| 31 | Qualified | A direct swap for a parked team with workers and no active cars started an idle process. The upload route normally diverts known active F2/F3 teams first. This affects swaps that reach the main host. See `race/director.py:324–330` and `server.py:3195–3210,3263,4907–4922`. |
| 32 | Confirmed | Grid formation restored battery charge but carried over 4 MJ already used. Deployment stayed at zero until the initial line crossing, then reached 150 kW. This affects launch and the run to the line. See `server.py:900–906,1325,1671–1714` and `race/director.py:582–585`. |
| 33 | Confirmed | Replacing weather within one simulation second retained the prior forecast. The first minute showed 5% rain probability instead of the new forecast's 95% in a seeded example. Qualifying and the race normally share one weather script. Key the cache to the weather instance. See `server.py:1849–1853` and `race/director.py:509–512,641`. |
