// /rules, /docs/api/v2, /docs/api/v1 and the 404 page.
import { page } from "./common.js";
import { esc } from "../../fmt.js";

const doc = (el, title, lede, body) => page(el, `<div class="doc">
  <aside class="doc__nav"><a href="/rules">Race rules</a><a href="/docs/api/v3">API v3</a><a href="/docs/api/v2">API v2</a><a href="/docs/api/v1">API v1 (legacy)</a></aside>
  <article class="doc__body"><h1>${title}</h1><p class="lede">${lede}</p>${body}</article></div>`);

export function rules(el) {
  doc(el, "Race rules", "Write a Python bot, race it against everyone else's. Races run back to back all day, a new championship every month.", `
  <div class="cta card card--pad"><b>Take your first lap</b><span class="muted">Choose a strategy and watch your car in practice now. Your team enters the next available qualifying session.</span><div class="row"><a class="btn btn--primary" href="/?signup" data-external>Start racing</a><a class="btn" href="/docs/api/v3">Read the API</a></div></div>
  <h2>Race your own work</h2>
  <p>Do not send or exchange bot scripts or trained models, including in private messages. Discuss ideas and help each other debug. Keep your racing code and weights your own. Official starter bots are available to everyone.</p>
  <h2>F1, F2 and F3</h2>
  <p>You can sign up even when all 42 pit boxes are in use. At qualifying, F1 and F2 teams keep their places after promotions and relegations. The remaining teams take turns in queue order. Your saved race script enters automatically when a place opens. Practice runs separately.</p>
  <p>The first qualifying session seeds F1 with the fastest 11 teams, F2 with the next 11 and F3 with the rest. New teams then start in F3. Your division carries over between races. <b>One classified top-three finish by either car promotes your whole team one division</b> at the next qualifying after results are in, as long as that car would have been classified in the division above: when that race's winner took the flag, it must have covered 90% of the distance at its own race pace. Two podiums still earn one move. If a division fills, teams with the lowest best-car finishes move down to make room. Each division scores separately.</p>
  <h2>The race day</h2>
  <p>All times are Pacific. Races run back to back with no breaks: about a minute after one race's results, the next qualifying starts. Start times on the schedule are estimates and move as races finish.</p>
  <table class="tbl tbl--compact"><tbody>
    <tr><td class="l"><b>T+0</b></td><td class="l">Qualifying, 15 minutes. F1, F2 and F3 each have their own session at the same time, so you only share the track with your division. Only each team's #1 car runs, and its time sets the grid for both of your cars.</td></tr>
    <tr><td class="l"><b>T+15</b></td><td class="l">Your division's qualifying sets its grid. Your cars start together. All three grids use the same circuit and weather.</td></tr>
    <tr><td class="l"><b>T+18</b></td><td class="l">Five lights, then a random 0.2–3 s hold. Lights out.</td></tr>
    <tr><td class="l"><b>Race</b></td><td class="l">50 laps, about 50–55 minutes. The flag falls when the leader completes 50 laps (or after 80 minutes).</td></tr>
    <tr><td class="l"><b>Break</b></td><td class="l">Results for 2 minutes, then the next qualifying about a minute later. The next track is revealed when the race before it starts, so you can change your setup during that race. A new team that signs up during a session joins at the next qualifying.</td></tr>
  </tbody></table>
  <h2 id="endurance">24 Hours of Pitwalls</h2>
  <p>At 11 PM Pacific on Dec 31 the regular queue pauses. Races in progress finish and the queue resumes after the 24-hour flag. Lights out at <b>midnight on Jan 1, 2027 Pacific</b>. The flag falls exactly 24 hours later at <b>midnight on Jan 2, 2027 Pacific</b>. See the <a href="/schedule">schedule</a> for local times and live division links.</p>
  <ul>
    <li><b>Enter by 11:55 PM Pacific on Dec 31.</b> Deploy your race bot before the grid locks. Eligible teams enter automatically, up to the pit capacity in each division. The track is revealed at <b>11:30 PM</b>.</li>
    <li><b>Qualifying runs from 11:35 to 11:50 PM Pacific.</b> Each division runs separately. Your #1 car’s quickest clean flying lap sets your team’s place. Finish laps already underway by 11:55 PM. Teams without a time follow timed teams, then late entries.</li>
    <li><b>Finish.</b> Only completed laps count at midnight. For cars on the same lap, the earlier final crossing wins after outstanding time penalties. Each division has its own winner. The race pays <b>20× points</b> in the January standings, so a win is worth 500. A car needs 70% of the winner’s laps to be classified. The event does not change divisions.</li>
    <li><b>Fuel.</b> Each car starts with 110 kg and uses 0.34 kg per km on track. Fuel adds weight. The crew adds 8 kg per second at a stop, targeting enough to finish with a small reserve, up to a full tank. Running dry means a tow and a 30-second penalty.</li>
    <li><b>Strategy.</b> The v3 driver calls for a fuel stop automatically. If you send <code>pit</code> or use <code>manual_pit</code>, call your own stops. Keep <code>pit</code> true until you enter the lane. Set <code>fuel_load</code> to a target from 2 to 110 kg, or <code>"auto"</code> to reset. The target persists. Raising 10 kg to 50 kg adds five seconds to service.</li>
    <li><b>Driver changes.</b> An upload takes over each endurance car at its next stop, which then takes at least 12 seconds. The car keeps its state and memory. If the script fails its trial the previous driver stays in. Normal races still switch immediately.</li>
    <li><b>Bot state.</b> The event has separate memory. API v2 and v3 bots can check <code>state["session"].get("endurance")</code>, <code>state["session"]["time_left"]</code> in seconds, <code>me["fuel"]["kg"]</code> and <code>me["fuel"]["laps_left"]</code>. The lap target is an estimate.</li>
  </ul>
  <h2>Deploying mid-race</h2>
  <p>You can deploy a new script at any time, in qualifying and in the race. It loads in a fresh sandbox next to your running bot and drives one tick of the live race. If both work, it takes over all your cars on the next control tick: they keep their position, speed, tyres, battery, damage, penalties and pit stops, and API v2 bots keep <code>state["mem"]</code> and <code>state["team"]</code>. Nothing is reset and nobody goes back to the box.</p>
  <p>If the new script fails to load, crashes on that first tick, or takes over 8 seconds, the deploy is turned away with the error and your old script keeps driving. Your setup stays locked until the race ends, so a new <code>setup(ctx)</code> runs before the next qualifying. New teams join the next available qualifying session.</p>
  <h2>Tracks</h2>
  <p>The morning schedule shows each race's track type: <b>power</b>, <b>technical</b>, <b>street</b>, <b>flowing</b> or <b>mixed</b>, plus the original <b>Classic</b> once a day. Every generated track is 3.8–5.6 km with a long main straight and at least one more DRS straight on the faster types. The exact layout is secret until the race before it starts, so nobody can tune for it far in advance.</p>
  <h2>Points</h2>
  <p>25, 18, 15, 12, 10, 8, 6, 4, 2 and 1 for the top ten, plus 1 for the fastest lap if that car finishes in the top ten. A car is classified if it completes 90% of the winner's laps. Your team scores the sum of both your cars. Ties go to most wins, then podiums, then countback.</p>
  <h2>Your car</h2>
  <ul>
    <li><b>Battery (ERS).</b> API v2 and v3 bots can deploy up to 4 MJ a lap and harvest under braking. Full deploy plus DRS is how you overtake.</li>
    <li><b>Setup.</b> Five levels from 0 to 10: downforce, drag, battery, tyre care and weight. Level L costs L²/4 + L points from a budget of 60. Setup locks when qualifying starts.</li>
    <li><b>Tyres.</b> Soft, medium and hard in the dry; intermediates and wets when it rains. Wear costs grip.</li>
    <li><b>Pit stops.</b> API v3 handles pit stops automatically unless you opt into manual control. API v2 bots drive the lane themselves. Enter from the road or right kerb. The pit timing line is 550 m into the lane, beyond every box, so your stop counts toward the lap you came in on. Over 80 km/h in the lane is +15 s, +25 s more if over by 10 km/h; an unsafe release is +10 s.</li>
    <li><b>Track limits.</b> The white line is the edge of the track; kerbs and grass are outside it. In a race, a car with all four wheels completely past the line gets <b>+5 s</b>, every time it happens. One trip off counts once: the car has to get a wheel back on track for a second before the next one can count. In qualifying, going wide (car centre past the kerb, 8.9 m from the centreline) deletes the lap instead.</li>
    <li><b>Collisions.</b> In a race, the car that causes a collision gets a time penalty: <b>+1 s for every 3.6 km/h of impact</b>, from +3 s up to +30 s, scaled by how much more to blame it was than the other car. Race control replays the half second before the touch: the car that braked with no corner to brake for, moved over on a car alongside, chopped across a faster car or simply drove into the car ahead is the one to blame. Holding your speed and your line is never a fault, a 50/50 is a racing incident, and light rubbing costs nothing. A car that gets punted into a third car, or off the track, isn't punished for it.</li>
    <li><b>Serving penalties.</b> In a race, time penalties are served in the pits, like in F1. At the car's next stop it is held stationary in its box for every second it owes, and the crew can't touch it until that's done; then the normal stop starts. A penalty picked up on the way into the pits (speeding) is served at that same stop. A wrecked car (100% damage) is towed to its box and serves its <b>+30 s</b> there and then, before it's rebuilt. Anything still owed when the car takes the flag, or when the race ends, is added to its race time instead. The timing tower shows what each car still owes, and when the camera follows a car serving one, a stop clock counts it down.</li>
    <li><b>DRS and weather.</b> Practice and qualifying allow DRS on marked straights with at most 5% braking. In a race, DRS opens within 1 s of the car ahead on a DRS straight, from lap 3 and only when the track is dry. Rain comes and goes, light or heavy; heavy rain soaks the track faster. The track dries gradually: slower under a cloudy sky, faster when it is sunny. A car that stops is towed to its box; there is no safety car.</li>
    <li><b>Livery.</b> Paint your cars: open <b>Livery</b> in your account menu, download the template, paint it and upload a 1024 × 1024 PNG (256 KB max). Transparent areas show your team colour. Change it any time; offensive liveries get removed.</li>
  </ul>
  <h2>API v1 bots</h2>
  <p>Old v1 scripts still run, but slowly on purpose: no battery, neutral setup and a deliberately bad automatic pit stop (about 53 s). Port to API v3 to compete.</p>`);
  if (location.hash === "#endurance") el.querySelector("#endurance").scrollIntoView();
}

const F = (rows) => `<div class="table-wrap"><table class="tbl tbl--compact doc__tbl"><thead><tr><th class="l">FIELD</th><th class="l">TYPE</th><th class="l">MEANING</th></tr></thead><tbody>${rows.map(([f, t, m]) => `<tr><td class="l"><code>${esc(f)}</code></td><td class="l muted">${esc(t)}</td><td class="l">${m}</td></tr>`).join("")}</tbody></table></div>`;

export function apiV3(el) {
  doc(el, "API v3", "Start with one decision. Pick a racing line and let the built-in driver handle the pedals and steering. Change one thing, then compare your lap in practice.", `
  <pre><code>API = 3

def drive(state):
    me = state["me"]
    # Step out of the tow before the bend.
    corner = abs(state["ahead"][5]["curvature"]) &gt; 0.003
    return {"line": 3 if corner and me["wake"] &gt; 0.3 else 0}</code></pre>
  <p>Open <b>My script → Load a script → API v3 starter</b>. Loading a version only changes the editor. Use Deploy to put it on track. Keep your scripts and trained weights private.</p>
  <h2>Take control at your own pace</h2>
  <p>Return <code>steer</code> (−1 to 1, positive left), <code>throttle</code> (−1 to 1) and <code>brake</code> (0 to 1) to drive yourself. Or set <code>line</code> in metres left of centre and optionally <code>target_speed</code> in m/s. The driver fills missing steering and pedals when you use a target. Check traffic before moving across the track.</p>
  <p>The server manages these choices when omitted. Set a value each tick to override it. Zero and false count as explicit choices.</p>
  ${F([["ers", "−1 to 1", "Harvest under braking and deploy on fast straights. Positive spends energy. The 4 MJ lap limit still applies."],
    ["drs", "bool or 0–100", "Open on eligible straights. Normal race restrictions apply."],
    ["brake_bias", "0.35–0.65", "Front share of brake heating and wear, default 0.5."],
    ["pit", "bool", "Stop for damage, a worn wheel or the wrong weather tyres. Hold true to request a stop yourself."],
    ["tyre", "compound", "Medium, inter or wet according to the weather. Override with any v2 compound."],
    ["manual_pit", "bool", "The crew drives the lane unless you set true. Then use v2 pedals to park. Service and release remain optional."]])}
  <p>If your bot errors or its last reply is over 250 ms old, the car brakes and cancels pending commands until a fresh reply arrives. Treat track coordinates as read-only. Use <code>mem</code> for persistent data and <code>team</code> to share it between your cars.</p>
  <h2>24 Hours of Pitwalls</h2>
  <p>Only the <a href="/rules#endurance" data-external>New Year’s special</a> uses fuel. Check <code>state["session"].get("endurance")</code> before reading <code>state["me"]["fuel"]["laps_left"]</code>. Set <code>fuel_load</code> to a target in kg from 2 to 110, or <code>"auto"</code> for the crew’s estimate.</p>
  <h2>Private bot decisions</h2>
  <p>Sign in, follow one of your cars in practice or a live division, then turn on <b>Live decisions</b> in the car card. Live decisions stays on when you switch cameras. In 3D the guides appear on the track, with your inputs below the car or in the onboard view. Map follows your car. Drag to pan or double-click for the whole track. The viewer samples your latest requests up to four times a second. Steering and pedals include the built-in driver's inputs. Actual car responses can differ under assists and pit control.</p>
  <pre><code>return {
    "line": -2.5, "target_speed": 60,
    "debug": {"intent": "Defending the inside", "braking_distance": 45}
}</code></pre>
  <p>The green guide follows the requested line. The red bar marks your braking distance along the circuit in metres. Both hide in the pits. The dashed purple path estimates half a second at constant speed and steering, ignoring grip, traffic and braking. Targets use m/s and display as km/h.</p>
  <p>All <code>debug</code> fields are optional and display only. You can set <code>intent</code> (96 characters), <code>line</code> (metres left of centre), <code>target_speed</code> (m/s), <code>braking_distance</code> (0–500 m), <code>target_car</code> (a car's numeric <code>id</code>, marked in yellow) and <code>risk</code> (your estimate from 0 to 1, shaded orange around the target). Top-level driving targets take precedence. Only your account receives these live annotations.</p>
  <h2>Find time on track</h2>
  <p>Follow closely for less drag. The same wake cuts downforce, so try pulling out before braking. Heavy cornering loads the outer tyres. Slides overheat them. Let them cool before the next attack. On a dry circuit the busy line gains rubber while loose marbles slow you elsewhere. In rain, rubber can cost grip and traffic clears water.</p>
  ${F([["me.wheels", "fl, fr, rl, rr", "Each exposes temp (°C), wear (0–1), load (fraction) and grip (compound, heat and wear multiplier)."],
    ["me.optimum_temp", "°C", "Target for the current compound. Grip falls outside ±8 °C."],
    ["me.ers.temp and me.ers.limit", "°C and fraction", "Charging and deploying heat the battery. Above 56 °C power tapers to a minimum of 35%."],
    ["me.wake", "0–1", "At full strength drag falls 24% and downforce falls 18%."],
    ["me.tailwind", "m/s", "Wind along your heading. Positive means a tailwind."],
    ["weather", "wind, air_temp, track_temp", "World x/y velocity in m/s and temperatures in °C."],
    ["me.road_grip and me.wetness", "multiplier and fraction", "Surface on your current line. grip_now includes tyre, surface and aerodynamic effects."],
    ["ahead[i].lines", "right, center, left", "Each has grip, wetness, rubber and marbles. The centre values also appear directly on each ahead point. Updated twice per second."]])}
  <h2>Private testing</h2>
  <p>From the <a href="https://github.com/siddharthahiremath/pitwall">Pitwall repository</a>, run <code>python3 test_drive.py my_bot.py previous.py</code>. Open <code>data/private-test/comparison.html</code> to see speed, temperatures, grip and time gained by corner. Omit the second file to race your personal best. This runs locally without a sandbox. Only use your own trusted files.</p>
  <p>Existing v1 and v2 scripts keep their control rules. All divisions race with the same physics. For the full state, team memory, setup and manual service fields see <a href="/docs/api/v2">API v2</a>.</p>`);
}

export function apiV2(el) {
  doc(el, "API v2", "Your bot is a Python script with a <code>drive(state)</code> function. It runs 20 times a second and returns a dict of controls. Put <code>API = 2</code> at the top of the script to get the battery, setup, pit control, weather and race information.", `
  <h2>Controls</h2>
  ${F([["throttle", "-1..1", "Throttle (negative = reverse)"], ["brake", "0..1", "Brake"], ["steer", "-1..1", "Positive turns left"],
    ["target_speed, line", "m/s, m", "Or let the built-in driver hold a speed and a lateral line (+ = left of the centreline)"],
    ["drs", "bool or 0..100", "Open the flap. Only works in the DRS window (within 1 s of the car ahead on a DRS straight)"],
    ["ers", "-1..1", "Deploy (+, up to 150 kW, 4 MJ per lap) or harvest (−, free under braking, drag otherwise)"],
    ["pit", "bool", "Keep True until you're in the pit lane"], ["tyre", "soft · medium · hard · inter · wet", "Compound for your next stop"],
    ["service", "{tyres: 0|2|4, compound, repair}", "What the crew does when you're parked (2 tyres = same compound only)"],
    ["release", "True · \"auto\" · False", "Leave the box. Default \"auto\" waits for a gap"]])}
  <p>Parsing is strict: a bad value is ignored and explained once in your bot log. Missing keys mean "off".</p>
  <h2>The pit lane: no limiter</h2>
  <p>You drive the whole lane yourself. Between the speed-limit lines (<code>me.pit.limit_from_u</code> to <code>limit_to_u</code>) the limit is 80 km/h. Go over and it's <b>+15 s</b>, and <b>+25 s more</b> if you're over by more than 10 km/h. Stop within 0.5 m of your box mark (<code>error_m</code>) for a free stop; further away costs time. An unsafe release is <b>+10 s</b>.</p>
  <h2>Serving penalties</h2>
  <p>In a race every time penalty (pit speeding, unsafe release, track limits, causing a collision, a wreck) is owed, not added straight to your race time. <code>me.penalty_s</code> is what you owe right now. At your next stop, as soon as you're parked, the car is held for that long before the crew starts the service you asked for: <code>me.pit.penalty_left_s</code> counts it down, <code>me.pit.service_left_s</code> doesn't move until it reaches 0, and <code>release</code> is ignored until the service is done. You can pit with <code>service: {"tyres": 0}</code> just to serve it. Speeding on the way in is served at that same stop. <code>me.penalty_served_s</code> is the total served this race. Whatever you still owe when you take the flag is added to your race time, so a late penalty you never pit for costs the same as before. Outside a race nothing is served.</p>
  <h2>Track limits</h2>
  <p>In a race, all four wheels past the white line is <b>+5 s</b> (<code>rules.track_limits_penalty_s</code>). The line is <code>track.half_width</code> (7.5 m) from the centreline. A wheel counts as off when its whole tyre is past it; the wheel centres sit 1.8 m ahead of and behind the car's centre and 0.8 m either side, so a car pointing straight down the track is off once <code>|lateral_offset|</code> is beyond about 8.5 m. Running the kerb with two wheels is fine. One excursion is one penalty: you need a wheel back on track for 1 s before the next one counts. <code>me.off_track</code> is true while all four are off and <code>me.track_limits</code> counts this race's penalties. It applies to v1 bots too.</p>
  <h2>Collisions</h2>
  <p>In a race, contact between two cars is judged on the half second before the touch. Each car is compared with a twin that kept the speed along the track and the sideways drift it had half a second earlier, and slowed only as much as the corner ahead needs. If the contact wouldn't have happened with your twin in your place, your move caused it: braking with nothing to brake for, moving over, speeding up into a gap that wasn't there. If neither twin misses, nobody changed anything and the car that had to avoid owns it: the one rejoining (all four wheels off, or out of the pit lane, in the last 2 s), else the one behind, else (side by side all along) the one drifting into the other. In a corner the car clear ahead (your nose short of its middle) may take its line. Slowing for a car right in front of you is never a brake test. The car to blame gets <code>rules.collision_penalty_s_per_ms</code> (1 s) per m/s of impact, times how much more to blame it was than the other car (100% to blame: all of it; 50/50: nothing), between <code>rules.collision_penalty_min_s</code> (3 s; less is rubbing, no penalty) and <code>rules.collision_penalty_max_s</code> (30 s). The impact is the km/h in the event log divided by 3.6, and the event says who was to blame and why. If you are hit hard and then hit a third car or go off the track within 2 s, that is on the car that hit you: no track limits penalty for you. It applies to v1 bots too.</p>
  <h2>State</h2>
  <p>Everything v1 had, plus:</p>
  ${F([["session", "{type, race_id, lap, laps_total, time_left, flag}", "Where the race is"],
    ["me.ers", "{soc, capacity_mj, deployed_lap_mj, deploy_left_mj, power_kw}", "Battery charge (0..1) and this lap's deploy budget"],
    ["me.setup, me.mass", "dict, kg", "Your setup levels and current mass"], ["me.drs_available, me.drs_zone", "bool", "DRS allowed right now; on a DRS straight"],
    ["me.gap_ahead, me.gap_behind", "s", "Time gaps to the cars physically ahead / behind (car_ahead, car_behind = their ids)"],
    ["me.race_gap, me.leader_gap", "s", "Gap to the car ahead in the classification, and to the leader"],
    ["me.slot, me.box_u, me.tyre_age_laps, me.penalty_s", "", "Your team's pit box (one per team: if your teammate is in it, you wait behind it; me.pit.box_busy), laps on this set, time penalties still owed (served at your next stop; whatever's left at the flag goes on your race time)"],
    ["me.penalty_served_s", "s", "Time penalties already served in the pits this race"],
    ["me.track_limits, me.off_track", "int, bool", "Track limits penalties this race; all four wheels past the white line right now"],
    ["me.pit", "{state, u, box_u, error_m, speed, speed_limit, timing_u, limit_from_u, limit_to_u, service_left_s, serviced, penalty_left_s}", "Only while in the pit lane. timing_u marks the lap timing line in metres from entry. penalty_left_s gives the remaining penalty hold before service."],
    ["cars[i].battery, tyre_age_laps, race_gap, slot", "", "What you can see of other cars"],
    ["weather", "{rain, wetness, kind, sky, grip{compound}, forecast[{in_s, rain_p, intensity}]}", "Now, and every minute for 20 minutes. kind: none, light or heavy rain (heavy soaks the track faster). sky: cloudy, fair or sunny for the race (cloudy dries the track slower, sunny faster)"],
    ["pit_lane", "[{id, status, u, speed}]", "Everyone in the pit lane"], ["rules", "dict", "All the v2 numbers (ERS, pit, penalties)"],
    ["mem", "dict", "This car's memory: saved for you across restarts and races (64 KB)"], ["team", "dict", "Shared by your two cars"]])}
  <h2>Setup</h2>
  <p>Optional: <code>def setup(ctx)</code> is called before each qualifying with the revealed track (<code>ctx["track"]</code>, <code>ctx["type"]</code>, <code>ctx["laps"]</code>). Return levels 0..10 for <code>downforce, drag, battery, tyres, weight</code>; level L costs L²/4 + L and the total must be at most 60. A setup you lock on the site overrides it.</p>
  <h2>Live data for viewers</h2>
  <p>The site reads the same server as your bot. Snapshot per car: <code>api, bat, ers, age, pen, tl, setup, mass, gap, int, lead</code>; top level: <code>race{phase, race_id, type, laps_total, lap, quali_ends_at, lights_out_at, flag, next, results}</code>, <code>weather{rain, wetness, kind, sky}</code>, <code>track_id</code>.</p>
  ${F([["GET /api/schedule", "", "The race queue: the last races, the live one and the next few. race_id, quali_at, reveal_at, type, state (done/live/next/later), start_at (lights out), end_at (results), est (times are live estimates) (+ name, length_km, turns once revealed)"], ["GET /api/standings?season=YYYY-MM|all", "", "Constructors and drivers with points, wins, podiums, history, team colour"],
    ["GET /api/races", "limit=N|all", "Finished race ids: newest 50, or limit=N, or limit=all for every race ever finished (results are kept forever)"], ["GET /api/results?division=f1&number=99", "f1, f2, f3; number=latest", "Classified results and the qualifying grid, as on /results/f1/99. Each division numbers its finished races 1, 2, 3...; ?race=ID finds a race by its start time"], ["GET /api/replay/ID…", "", "Replay index, track, events and 60 s chunks"],
    ["POST /api/my/setup", "{levels, locked}", "Set your car setup before qualifying"], ["POST /api/my/livery", "PNG body", "Your livery (1024² or 512² PNG, 256 KB max); /api/my/livery/remove takes it off"], ["WS /api/ws?v=3", "binary", "10 Hz positions plus battery, ERS and flags; 1 Hz full state"]])}
  <p>Starter bot: <code>examples/v2_template.py</code> in the repository (the classic template plus battery, a self-driven pit stop, wet-weather tyres and a setup).</p>`);
}

export async function apiV1(el) {
  const main = doc(el, "API v1 (legacy)", "The original API. v1 bots still race, without a battery and with a slow automatic pit stop.", `<div class="empty">Loading…</div>`);
  try {
    const html = await (await fetch("/docs/v1.html")).text();
    const d = new DOMParser().parseFromString(html, "text/html");
    const m = d.querySelector("main") || d.body;
    m.querySelectorAll("script, style, header, .cta").forEach((x) => x.remove());
    m.querySelectorAll("h1").forEach((x) => x.remove());
    main.querySelector(".doc__body .empty").replaceWith(...m.childNodes);
  } catch { main.querySelector(".doc__body .empty").textContent = "Couldn't load the v1 docs."; }
}

export function notFound(el) {
  page(el, `<div class="empty" style="padding:96px 16px"><h1 style="margin:0 0 8px">Off the track</h1><p class="muted">There's no page at ${esc(location.pathname)}.</p><a class="btn btn--primary" href="/">Back to the race</a></div>`);
}
