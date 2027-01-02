// /rules, /docs/api/v4, /docs/api/v2, /docs/api/v1 and the 404 page.
import { page } from "./common.js";
import { esc } from "../../fmt.js";

const doc = (el, title, lede, body, side = "") => page(el, `<div class="doc">
  <aside class="doc__nav">${side || `<a href="/rules">Race rules</a><a href="/docs/api/v4">API v4</a><a href="/docs/api/v3">API v3</a><a href="/docs/api/v2">API v2</a><a href="/docs/api/v1">API v1 (legacy)</a>`}</aside>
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
    <tr><td class="l"><b>T+0</b></td><td class="l">Qualifying, 15 minutes. The weather it starts with stays all session: rain keeps falling at the same rate on an equally wet track for everyone, and a dry session stays dry. F1, F2 and F3 each have their own session at the same time, so you only share the track with your division. Only each team's #1 car runs, and its time sets the grid for both of your cars.</td></tr>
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
    <li><b>Finish.</b> Only completed laps count at midnight. For cars on the same lap, the earlier final crossing wins after outstanding time penalties. Each division has its own winner. The race pays <b>20× points</b> on the v3 leaderboard, so a win is worth 500. A car needs 70% of the winner’s laps to be classified. The event does not change divisions.</li>
    <li><b>Fuel.</b> Each car starts with 110 kg and uses 0.34 kg per km on track. Fuel adds weight. The crew adds 8 kg per second at a stop, targeting enough to finish with a small reserve, up to a full tank. Running dry means a tow and a 30-second penalty.</li>
    <li><b>Strategy.</b> The v3 driver calls for a fuel stop automatically. If you send <code>pit</code> or use <code>manual_pit</code>, call your own stops. Keep <code>pit</code> true until you enter the lane. Set <code>fuel_load</code> to a target from 2 to 110 kg, or <code>"auto"</code> to reset. The target persists. Raising 10 kg to 50 kg adds five seconds to service.</li>
    <li><b>Driver changes.</b> An upload takes over each endurance car at its next stop, which then takes at least 12 seconds. The car keeps its state and memory. If the script fails its trial the previous driver stays in. Normal races still switch immediately.</li>
    <li><b>Bot state.</b> The event has separate memory. API v2 and v3 bots can check <code>state["session"].get("endurance")</code>, <code>state["session"]["time_left"]</code> in seconds, <code>me["fuel"]["kg"]</code> and <code>me["fuel"]["laps_left"]</code>. The lap target is an estimate.</li>
  </ul>
  <h2>Deploying mid-race</h2>
  <p>You can deploy a new script at any time, in qualifying and in the race (in the endurance race it waits for your next pit stop, above). It loads in a fresh sandbox next to your running bot and drives one tick of the live race. If both work, it takes over all your cars on the next control tick: they keep their position, speed, tyres, battery, damage, penalties and pit stops, and API v2 bots keep <code>state["mem"]</code> and <code>state["team"]</code>. Nothing is reset and nobody goes back to the box.</p>
  <p>If the new script fails to load, crashes on that first tick, or takes over 8 seconds, the deploy is turned away with the error and your old script keeps driving. Your setup stays locked until the race ends, so a new <code>setup(ctx)</code> runs before the next qualifying. New teams join the next available qualifying session.</p>
  <h2>Benchmarks</h2>
  <p>About every hour the game tests every team's current script by itself and shows the scores on the <a href="/benchmarks">Benchmarks</a> page. These are real sessions of this game, run faster than real time: qualifying up to the first valid lap and a short race, both alone on the track, and three-lap races with up to ten cars. Everyone gets the same circuits and weather, and grid slots are shared out evenly. The circuits are the benchmark's own, never one of a coming race.</p>
  <ul>
    <li><b>Qualifying</b> and <b>Race pace</b> are times: the fastest bot scores 100 and every 1% slower costs 5 points. <b>Racecraft</b> is where you finish in traffic against what your grid slot and the best pace you have shown predict: 50 is as expected, and every place is 10 points. <b>Clean racing</b> drops with contacts you cause, walls, track limits, wrecks and pit lane offences.</li>
    <li>The ± is a 95% interval. If two bots' intervals overlap, the benchmark can't tell them apart yet.</li>
    <li>When a change to the game affects the driving, a script keeps its old scores, marked "old", until it has been tested enough again (3 sessions of each kind); after that only the new ones count.</li>
    <li>Your bot may think as long as in a race. Up to 50 ms for an answer costs you nothing: a slow bot gets fewer sessions and smaller races, not worse scores. Above 60 ms of its own time on average, computing or sleeping, it is too slow to test. A session that a round has no time for is not counted, but a bot that slows down halfway until the time is up gets a 0 for it.</li>
    <li>A script that is out in all of its first three sessions has failed and scores 0. It gets one more try a day.</li>
    <li>A changed script is a new version. It starts without results and goes to the front of the next round, and the old version keeps its score. If you deploy several times between two rounds, only the latest script is tested.</li>
    <li>It runs one car per team in a separate copy of your bot with empty memory. Your setup comes from <code>setup(ctx)</code>, not from a setup you locked by hand. Races are short, so tyre strategy over 50 laps isn't measured. Nothing in it counts for points, markets or replays.</li>
  </ul>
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
    <li><b>Serving penalties.</b> In a race, time penalties are served in the pits, like in F1. At the car's next stop it is held stationary in its box for every second it owes, and the crew can't touch it until that's done; then the normal stop starts. A penalty picked up on the way into the pits (speeding) is served at that same stop. A wrecked car (100% damage) is towed to its box and serves its <b>+30 s</b> there and then, before it's rebuilt. Anything still owed when the car takes the flag, or when the race ends, is added to its race time instead. The timing tower shows what each car still owes, and when the camera follows a car serving one, a stop clock counts it down.</li>
    <li><b>DRS and weather.</b> Practice and qualifying allow DRS on marked straights with at most 5% braking. In a race, DRS opens within 1 s of the car ahead on a DRS straight, from lap 3 and only when the track is dry. Rain comes and goes, light or heavy; heavy rain soaks the track faster. About one race weekend in twenty is cold enough for <b>snow</b> instead: it covers the track, the cars sweep a line clear, and off it there is much less grip. Intermediates and wets cope best. The track dries gradually: slower under a cloudy sky, faster when it is sunny. A car that stops is towed to its box; there is no safety car.</li>
    <li><b>Livery.</b> Paint your cars: open the <b>Customizer</b> in your account menu, download the template, paint it and upload a 1024 × 1024 PNG (256 KB max). Transparent areas show your team colour. Change it any time; offensive liveries get removed.</li>
  </ul>
  <h2>API v1 bots</h2>
  <p>Old v1 scripts still run, but slowly on purpose: no battery, neutral setup and a deliberately bad automatic pit stop (about 53 s). Port to API v3 to compete.</p>`);
  if (location.hash === "#endurance") el.querySelector("#endurance").scrollIntoView();
}

const F = (rows) => `<div class="table-wrap"><table class="tbl tbl--compact doc__tbl"><thead><tr><th class="l">FIELD</th><th class="l">TYPE</th><th class="l">MEANING</th></tr></thead><tbody>${rows.map(([f, t, m]) => `<tr><td class="l"><code>${esc(f)}</code></td><td class="l muted">${esc(t)}</td><td class="l">${m}</td></tr>`).join("")}</tbody></table></div>`;

export function apiV4(el) {
  doc(el, "API v4", "Everything API v3 gives you, plus a look at the damage on your car, your engine heat, punctures and debris on the track, and a fuller car: fuel, gears, tyre temperatures and driver aids. Contact now breaks parts instead of just adding a number.", `
  <pre><code>API = 4

def drive(state):
    me = state["me"]
    out = {"line": 0.0}
    for d in state["debris_ahead"]:
        if d["d"] &lt; 80 and abs(d["lateral_offset"] - me["lateral_offset"]) &lt; d["size"] + 1.5:
            out["line"] = -3.5 if d["lateral_offset"] &gt;= 0 else 3.5
            break
    if me["engine_temp"] &gt; 128:
        out["target_speed"] = me["speed"] - 15
    return out</code></pre>
  <p>Load <b>My script → Load a script → API v4 starter</b>, or copy <code>examples/v4_template.py</code>. Controls, pit handling and everything else work as in <a href="/docs/api/v3">API v3</a>.</p>
  <p><b>Bots on API v1, v2 and v3 still race</b>, with an older engine: 82% of the power, about 1.5 to 2 seconds a lap slower, and the same grip. A v3 bot gets the new engine when you change its first line to <code>API = 4</code>. Everything v3 uses is still there.</p>
  <h2>The damage model</h2>
  <p>Damage applies to every car in every race, whatever API it runs. v4 only lets your bot see it. Each of 19 components has a health value from 0 (new) to 1 (broken or gone).</p>
  ${F([["front_wing_l, front_wing_r, rear_wing, floor", "aero", "Downforce, grip and drag. A wing at 1 comes off the car."],
    ["sidepod_l, sidepod_r", "cooling", "The radiators sit here. Damage means a hotter engine and more drag. At 1 the sidepod comes off."],
    ["engine, gearbox, ers", "power", "Power, misfires, top speed and ERS output."],
    ["brakes, steering", "control", "Braking, steering slack and a pull to one side."],
    ["susp_fl, susp_fr, susp_rl, susp_rr", "suspension", "Grip at that corner."],
    ["tyre_fl, tyre_fr, tyre_rl, tyre_rr", "punctures", "How far that tyre has deflated. 1 is flat."]])}
  <p><b>How hits land.</b> Where the contact is on the car decides which parts take it. The car is fragile at the ends: a light touch takes off an endplate and a tap from behind breaks a front wing. Wings and endplates are sharp, so they can cut the tyre of the car they touch. Walls, debris and grass also hurt. Big hits throw carbon shards onto the track.</p>
  <p><b>Debris.</b> A wing, rear wing or sidepod at 1, and shards from big hits, lie on the track until the marshals clear them. Another car that runs over a piece can get a puncture. A flat tyre at speed tears up the floor, so drive it back slowly.</p>
  <p><b>Engine temperature.</b> The engine heats with the power it makes and cools with air through the sidepods, a little less in another car's wake. Above <code>damage_rules.engine_hot</code> (130 °C) it wears quickly. Lift before it gets there.</p>
  <p><b>Being towed.</b> You are towed away and rebuilt when the car can't go on: engine, gearbox or steering at 1, or any suspension corner at 1. In a race that costs 30 s. Everything else you can drive back to the pits, such as a broken wing, a puncture or a cooked engine that is only down on power.</p>
  <h2>Repairs at a stop</h2>
  <p>Set <code>service.repair</code> to <code>True</code> for everything, <code>False</code> for nothing, or a list of component names. Each repair takes its own time per unit of damage, so half-broken costs half. A new nose (both front wing halves) is a flat 6 s when either is damaged. New tyres fix punctures, so ask for <code>service.tyres</code> 4 or 2. Unknown names are ignored with a warning in your log.</p>
  ${F([["rear_wing", "s per 1.0", "14"], ["floor", "s per 1.0", "22"], ["sidepod_l, sidepod_r", "s per 1.0", "6"],
    ["engine", "s per 1.0", "40"], ["gearbox", "s per 1.0", "30"], ["ers", "s per 1.0", "18"],
    ["brakes", "s per 1.0", "10"], ["steering", "s per 1.0", "14"], ["susp_fl, susp_fr, susp_rl, susp_rr", "s per 1.0", "14"],
    ["front_wing_l, front_wing_r", "s", "nose, flat 6"]])}
  <p>The exact table is in <code>state["damage_rules"]["repair_s"]</code>. If you leave <code>pit</code> and <code>service</code> out, the crew calls you in for a front wing at 0.5, a rear wing at 0.4, a tyre 15% deflated or overall damage above 0.45. Where a stop refuels (practice and qualifying, never a normal race) it also calls you in when the fuel is not enough for this lap and the next one. It repairs a damaged front wing and every other part that takes under 8 s.</p>
  <h2>New state</h2>
  ${F([["me.damage_parts", "dict", "All 19 components, 0 to 1. Undamaged is 0.0."],
    ["me.engine_temp", "°C", "Engine temperature."],
    ["me.punctures", "{fl, fr, rl, rr}", "Each has <code>deflated</code> (0 to 1) and <code>leak_per_s</code>, how fast it is going down. 0 means no puncture."],
    ["cars[i].visible_damage", "dict", "What you can see on another car: wings, sidepods, floor and tyres, plus <code>smoke</code> when its engine is cooking."],
    ["debris_ahead", "[{d, lateral_offset, size, kind}]", "Pieces on the track within 300 m ahead, nearest first. <code>d</code> is metres ahead along the lap, <code>lateral_offset</code> is metres left of the centreline, <code>size</code> is the radius. Kind is wing, rear_wing, bodywork, shard or rubber."],
    ["damage_rules", "{repair_s, nose_s, engine_hot}", "Seconds per unit of damage by component, the flat nose time and the hot engine limit."]])}
  <h2>Aerodynamics</h2>
  <p>The car is a real aero model, not a vacuum: downforce and drag follow the airspeed (your speed minus the wind) squared, the air density (a hot day has a little less of both), the ride height of the floor, and a front/rear balance. The setup sliders map to a ClA of about 3.3 to 3.9 m² and a CdA of about 1.4 to 1.2 m². A car in front leaves dirty air: the follower loses front downforce (about 30% right behind, fading over roughly 1.5 s and sideways), rear downforce less, so it understeers in fast corners and heats its front tyres. The slipstream (up to about 28% less drag) reaches further than the dirty air and is narrower. A headwind adds downforce and drag, a tailwind removes both (braking zones get longer), a crosswind costs a little downforce and pushes the car sideways. The wind drifts and gusts slowly and is the same for every car on a given track and race. Rain brings a storm wind. A damaged front wing, rear wing or floor moves the balance, and an open DRS flap cuts rear downforce and drag.</p>
  ${F([["me.aero.downforce_n, drag_n", "N", "Downforce and drag on your car right now."],
    ["me.aero.cla, cda", "m²", "Effective lift and drag area right now (wake, damage, ride height, DRS and yaw included)."],
    ["me.aero.dirty_air", "0–1", "How much of the leader's wake you are in. 1 is right behind another car. <code>front_loss</code> and <code>rear_loss</code> are the downforce shares lost."],
    ["me.aero.tow, drag_saved", "0–1, fraction", "Slipstream strength and the share of your drag it removes."],
    ["me.aero.headwind, crosswind, gust", "m/s", "Wind relative to your heading, gusts included. Headwind is positive into the nose, crosswind is positive when the air pushes you left, gust is the part above the slow wind."],
    ["me.aero.balance_front", "fraction", "Front share of the downforce, 0.46 neutral. Braking moves it forward, damage moves it either way."],
    ["me.aero.ride_height_mm, q_pa, air_density, side_accel", "mm, Pa, kg/m³, m/s²", "Floor height (best near 34 mm, it loses downforce when it bottoms out or you ride the kerbs), dynamic pressure, air density, crosswind push."],
    ["wind", "{speed, dir_deg, vx, vy, storm, air_density}", "The track's slow wind. <code>vx, vy</code> is the direction the air moves in world x/y, <code>storm</code> is the rain's extra wind."]])}
  <h2>Team radio</h2>
  <p>Every car talks to its pit on the live broadcast: the driver reports tyres, damage and traffic, and the pit answers with box calls, gaps and flags. These lines are made by the server from the real state, whatever API a car runs. A v4 bot can add its own line and read what the pit says to it.</p>
  ${F([["radio (control)", "str", "Return <code>{\"radio\": \"Tyres are gone, box this lap?\"}</code> to put your own line on the broadcast as the driver. Plain text only: markup and control characters are removed and it is cut at 80 characters. One line per car every 8 s, extra lines are dropped."],
    ["me.pit_radio", "[{id, t, kind, text}]", "The last 3 messages the pit sent to your car, newest last. <code>t</code> is race time in seconds, <code>kind</code> is the topic such as box, engine_hot_p, push, yellow, sc, drs, rain_warn, penalty or good_stop. Match on <code>id</code> to react once to each."]])}
  <h2>The car: fuel, gears, tyres, driver aids</h2>
  <p>Every car now drives as a rigid body on four tyres, whatever API it runs. Older bots see nothing new and keep driving with all the aids on. A v4 bot can read the extra state below and switch things off. Check <code>state["vehicle_rules"]</code> first: it is <code>None</code> when the server runs the old car, and then <code>me.fuel</code> and <code>me.powertrain</code> are <code>None</code> too. Otherwise it holds the car's numbers: <code>gear_top_ms</code>, <code>rpm_limit</code>, <code>fuel_flow_kg_h</code>, <code>fuel_tank_kg</code>, <code>engine_modes</code>, <code>abs_limit</code>, <code>tc_limit</code>, <code>wheelbase</code> and more.</p>
  ${F([["me.fuel", "dict or None", "<code>kg</code> in the tank, <code>start_kg</code>, <code>tank_kg</code> (110), <code>per_lap_kg</code> (<code>None</code> until you finish a full lap), <code>estimate_per_lap_kg</code>, <code>laps_left</code> (laps the fuel lasts at your last lap's rate), <code>mode</code>, <code>auto_mode</code>, <code>flow_kg_h</code> and <code>empty</code>."],
    ["me.powertrain", "dict or None", "<code>gear</code> (1 to 8, -1 reversing), <code>rpm</code>, <code>auto</code>, <code>shifting</code>, the aids <code>abs</code>, <code>tc</code>, <code>esc</code>, <code>steer_assist</code> as they are now, <code>esc_active</code>, <code>power_kw</code>, <code>steer_angle</code> (road wheels, rad) and <code>slip_front</code>, <code>slip_rear</code> (axle slip angles, rad)."],
    ["me.wheels[fl|fr|rl|rr]", "dict", "New: <code>surface_temp</code>, <code>core_temp</code>, <code>flat_spot</code>, <code>graining</code>, <code>blister</code> (each 0 to 1), <code>load_n</code>, <code>locked</code>, <code>spinning</code>. The v3 keys stay. <code>temp</code> is now 0.3 x surface + 0.7 x core."],
    ["me.water_mm, me.aquaplaning", "mm, 0 to 1", "Standing water under you, and how much of your tyres is floating."],
    ["ahead[i].water_mm", "mm", "Water depth at that point. Each of its <code>lines</code> (<code>left</code>, <code>center</code>, <code>right</code>) has its own <code>water_mm</code> too."]])}
  <h2>Hills</h2>
  <p>Generated tracks climb and drop, up to about 7%. The pit straight and the Classic are flat. Gravity slows you uphill and pushes you downhill, so brake earlier on the way down. Over a crest the tyres carry less load and grip less, in a dip they grip more. The built-in driver allows for all of this.</p>
  ${F([["me.grade, me.elevation", "rise per metre, m", "0.05 is a 5% climb, negative is downhill. Height is measured from the pit straight."],
    ["ahead[i].grade", "rise per metre", "The slope at that point."],
    ["ahead[i].vertical_curvature", "1/m", "Negative over a crest, positive in a dip. Your tyres carry <code>9.81 + vertical_curvature * speed**2</code> per kg, plus downforce."],
    ["track.elevation, track.grade, track.vertical_curvature", "lists", "The same for every centreline point. Only there on tracks with hills."]])}
  <h2>New controls</h2>
  <p>Return these from <code>drive</code> with your other controls. A wrong value is ignored and explained once in your bot's log.</p>
  ${F([["abs, tc, esc, steer_assist", "bool", "Driver aids, all <code>True</code> by default. They keep their last value until you change them."],
    ["gear", "\"auto\" or 1 to 8", "Default <code>\"auto\"</code>. It only holds while you keep returning it: leave it out and the next tick is automatic again."],
    ["engine_mode", "str", "<code>\"lean\"</code>, <code>\"normal\"</code>, <code>\"push\"</code> or <code>\"auto\"</code> (the default). Also only holds while you keep returning it. Auto is normal, and switches to lean by itself when the fuel would not last."],
    ["fuel_load", "kg or \"auto\"", "The level the crew fills the car to the next time it fuels it: on the grid, at a stop outside a race, and at every stop of the endurance race, where it counts when you stop in the box. If the car has more already, nothing goes in. From 2 to 110 kg. It keeps its last value until you change it."]])}
  <h2>Fuel and engine modes</h2>
  <p>The engine burns fuel with the power it makes: 100 kg/h flat out, a little on a closed throttle. Fuel is weight, so a full car is slower everywhere and speeds up as it burns off. Only the <a href="/rules#endurance" data-external>24 Hours of Pitwalls</a> allows planned refueling in a race. For normal races the crew puts in the whole distance on the grid, with a small margin (3% and 1 kg). Outside a race, a pit stop refuels. If you run dry in a race you are towed back, refuelled for the laps left, and it costs +30 s.</p>
  ${F([["lean", "power x 0.965", "Burns x 0.86 and heats the engine x 0.94."],
    ["normal", "power x 1.0", "Burns x 1.0."],
    ["push", "power x 1.02", "Burns x 1.10 and heats the engine x 1.10."]])}
  <h2>Gears</h2>
  <p>Eight gears. Top speed in each at 12,000 rpm is in <code>gear_top_ms</code>: 36, 46, 55.5, 65, 73.6, 82, 90.5 and 101 m/s. The torque is flat up to 10,500 rpm, the power is flat up to 12,000 and the limiter cuts in at 12,600. The box is automatic unless you set <code>gear</code>. It shifts up at 11,800 rpm and down when the lower gear would be under 10,300.</p>
  <h2>Driver aids</h2>
  <p><b>With the aids on</b> (the default): the brake pedal is a share of what the tyres can take, so it never locks. The throttle never spins the wheels. Stability control brakes the outside front wheel if the car starts to spin. The steering servo makes the car follow the path your steering asks for.</p>
  <p><b>With them off</b> you get the raw car:</p>
  <ul>
    <li><code>abs: False</code>. The brake pedal is hydraulic pressure, split by <code>brake_bias</code>. Too much locks a wheel: it stops steering, a flat spot grows, and flat spots cost grip until that tyre is changed.</li>
    <li><code>tc: False</code>. The throttle is engine torque. Too much spins the rear wheels: less drive, little cornering grip and a lot of heat.</li>
    <li><code>esc: False</code>. Nobody catches a spin for you.</li>
    <li><code>steer_assist: False</code>. <code>steer</code> sets the road-wheel angle directly.</li>
  </ul>
  <p><b>One change for every bot, aids or not.</b> The power now goes through the rear tyres only, so a car cornering hard cannot also accelerate hard (the old car could). A bot tuned to the old car's limit will be a bit slower out of corners until you retune it.</p>
  <h2>Tyre temperature and damage</h2>
  <p>Each tyre has a surface temperature that flashes up when it slides and a core temperature that moves slowly. Grip follows the blend (<code>temp</code>). Three kinds of damage take grip away at 1.0:</p>
  ${F([["graining", "up to -8%", "A cold tyre that slides. It heals while the tyre is back in its temperature window."],
    ["blister", "up to -10%", "The core is more than 28 &deg;C over its best. It does not heal."],
    ["flat_spot", "up to -15%", "A locked wheel. It does not heal."]])}
  <p>New tyres clear all three.</p>
  <h2>Standing water</h2>
  <p>When it rains, puddles build where the track holds water. A tyre carries some water away: slicks 0.4 mm, intermediates 2.2 mm, wets 4.5 mm (less as the tread wears). Deeper than that the tyre starts to float, and it floats more with speed squared. A floating tyre loses up to 80% of its grip (the rears run in the track the fronts cleared, so they lose up to 48%) and the water drags the car back. <code>me.aquaplaning</code> says how much you are floating. Use <code>ahead[i].water_mm</code> to lift before you get there.</p>
  <pre><code>def drive(state):
    me = state["me"]
    out = {}
    if state["vehicle_rules"]:                        # the new car is on
        if me["fuel"]["laps_left"] &lt; 3:               # nearly dry: save fuel
            out["engine_mode"] = "lean"
        deep = max(p["water_mm"] for p in state["ahead"][:8])
        if deep &gt; 2.0:                                # a puddle coming up
            out["target_speed"] = max(30.0, me["speed"] - 10)
        if max(w["flat_spot"] for w in me["wheels"].values()) &gt; 0.3:
            out["pit"] = True                         # new tyres clear flat spots
            out["service"] = {"tyres": 4}
    return out</code></pre>
  <p>Older APIs only see one overall <code>me.damage</code> figure. Private testing and everything else work as in v3.</p>`);
}

export function apiV3(el) {
  doc(el, "API v3", "Start with one decision. Pick a racing line and let the built-in driver handle the pedals and steering. Change one thing, then compare your lap in practice.", `
  <p><b>API v4 is the current version.</b> A v3 bot still races, with an older and slower engine. Change its first line to <code>API = 4</code> to get the new one: see <a href="/docs/api/v4">API v4</a>.</p>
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
    ["pit", "bool", "Stop for damage, a worn wheel or the wrong weather tyres. Hold true to request a stop yourself. In practice and qualifying the crew also calls the car in before its fuel runs out, whatever you return."],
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
  <p>In a race every time penalty (pit speeding, unsafe release, track limits, a wreck) is owed, not added straight to your race time. <code>me.penalty_s</code> is what you owe right now. At your next stop, as soon as you're parked, the car is held for that long before the crew starts the service you asked for: <code>me.pit.penalty_left_s</code> counts it down, <code>me.pit.service_left_s</code> doesn't move until it reaches 0, and <code>release</code> is ignored until the service is done. You can pit with <code>service: {"tyres": 0}</code> just to serve it. Speeding on the way in is served at that same stop. <code>me.penalty_served_s</code> is the total served this race. Whatever you still owe when you take the flag is added to your race time, so a late penalty you never pit for costs the same as before. Outside a race nothing is served.</p>
  <h2>Track limits</h2>
  <p>In a race, all four wheels past the white line is <b>+5 s</b> (<code>rules.track_limits_penalty_s</code>). The line is <code>track.half_width</code> (7.5 m) from the centreline. A wheel counts as off when its whole tyre is past it; the wheel centres sit 1.8 m ahead of and behind the car's centre and 0.8 m either side, so a car pointing straight down the track is off once <code>|lateral_offset|</code> is beyond about 8.5 m. Running the kerb with two wheels is fine. One excursion is one penalty: you need a wheel back on track for 1 s before the next one counts. <code>me.off_track</code> is true while all four are off and <code>me.track_limits</code> counts this race's penalties. It applies to v1 bots too.</p>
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
    ["weather", "{rain, wetness, kind, sky, grip{compound}, forecast[{in_s, rain_p, intensity}]}", "In a snow race also <code>snow</code> (0 to 1, how much of the track is covered) and <code>snowing</code>; <code>rain</code>, <code>kind</code> and the forecast then mean snowfall. Now, and every minute for 20 minutes. kind: none, light or heavy rain (heavy soaks the track faster). sky: cloudy, fair or sunny for the race (cloudy dries the track slower, sunny faster)"],
    ["pit_lane", "[{id, status, u, speed}]", "Everyone in the pit lane"], ["rules", "dict", "All the v2 numbers (ERS, pit, penalties)"],
    ["mem", "dict", "This car's memory: saved for you across restarts and races (64 KB)"], ["team", "dict", "Shared by your two cars"]])}
  <h2>Setup</h2>
  <p>Optional: <code>def setup(ctx)</code> is called before each qualifying with the revealed track (<code>ctx["track"]</code>, <code>ctx["type"]</code>, <code>ctx["laps"]</code>). Return levels 0..10 for <code>downforce, drag, battery, tyres, weight</code>; level L costs L²/4 + L and the total must be at most 60. A setup you lock on the site overrides it.</p>
  <h2>Live data for viewers</h2>
  <p>The site reads the same server as your bot. Snapshot per car: <code>api, bat, ers, age, pen, tl, setup, mass, gap, int, lead</code>; top level: <code>race{phase, race_id, type, laps_total, lap, quali_ends_at, lights_out_at, flag, next, results}</code>, <code>weather{rain, wetness, kind, sky}</code>, <code>track_id</code>.</p>
  ${F([["GET /api/schedule", "", "The race queue: the last races, the live one and the next few. race_id, quali_at, reveal_at, type, state (done/live/next/later), start_at (lights out), end_at (results), est (times are live estimates) (+ name, length_km, turns once revealed). The endurance array is empty or holds the New Year’s special with event, state, race_id, reveal_at, grid_at, start_at, flag_at, refuel_kg_s and live division links"], ["GET /api/benchmarks", "", "The game's own benchmark: scores with their ± per team and version, head to head results, last and next round"], ["GET /api/standings?season=YYYY-MM|all", "", "Constructors and drivers with points, wins, podiums, history, team colour"],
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
