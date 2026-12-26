# Why Pitwall still looks simulated

The best shot is the wet trackside pan. The rear light, spray, reflection and blurred background all describe the same moving car. Switch to the dry onboard view and the illusion breaks before the next apex. The road, repeated structures and steering are visible together, for long enough to compare them.

**First investment** — build one convincing corner, from braking through exit. Give its surface a measurable profile, run each wheel over it, and use that same motion for the car and camera. Use the existing lighting and car model as controls. This isolates the benefit before changing the whole circuit generator or race physics.

## What the frames show

Captured locally from fdcea85 in headless Chrome at 1280 × 800, High graphics, Classic, 24 fixture cars, with the browser clock near simulated noon. Use `/?fixtures&phase=race` and `/?fixtures&phase=rain`, select TV or T-cam and hide the interface for clean frames. These are separate passes, not synchronized exposures. The [fixture driver](../static/js/fixture-race.js) prescribes paths and speeds. Spacing, driver skill, race pace and live stream smoothness cannot be judged from these images. No listening test or blinded viewer study was performed.

### Dry onboard exposes the environment

![Dry T-cam approaching a left bend](design/realism/drytcam.jpg)

Follow the left edge of the dark asphalt band into the turn. Its smooth boundary stays legible farther away than most of the road texture. It resembles a guide painted onto the track. At the horizon, three stands have nearly the same roofline, rake and spacing. Behind them, the hills rise while the driving surface stays level. The foreground tyres have broad, smooth highlights with little visible difference across the tread.

- **Road** — [circuitWear](../static/js/three/racing-surface.js) bakes a predicted line, scrub, stains and paving age. The [asphalt shader](../static/js/three/photoreal.js) combines these with seams, aggregate and changing reflectance. Inspect each channel separately before tuning. A resurfaced strip can legitimately be sharply bounded. Rubber should show overlapping paths, local braking deposits and a softer distribution at exits. Compare a fresh session with lap 30 at the same camera pose.
- **Place** — break up this specific skyline with unequal stand lengths, access gaps, service roads and a distinct landmark aligned with the braking zone. Check whether a viewer can recognize the corner with the car and HUD cropped out. Repeated equipment is plausible. Repeating the entire composition gives away the generator.
- **Depth** — [view3d](../static/js/three/view3d.js#L1852) places cars at a constant vertical datum. Surrounding terrain has elevation. The road cannot hide the lower half of a car over a crest or tip the horizon through a banked turn. A level corner is plausible, but every corner has that constraint.

### Trackside hides some problems and introduces others

![Dry TV pan](design/realism/drytv.jpg)

The pan and silhouette work well. The weak areas are the nearly featureless dark region under the floor and the bright, smooth flank against a very uniform wall. In a sequence, look for a fence post, stand or gap in the trees to travel across the paint and change the light under the car. A still cannot establish whether those reflections track correctly. Compare the existing [local lighting](../static/js/three/local-light.js) against a fixed reference pass before increasing gloss or contrast.

In the [normal interface capture](design/realism/tv.jpg), the tower covers the tail and telemetry overlaps the nose. The event banner names a different battle from the featured car. The first-visit consent panel adds temporary clutter. Test framing against the persistent overlay rectangles, and distinguish a field-wide alert from the current shot. The [director](../static/js/three/broadcast.js#L457) already excludes manual chase from automatic broadcast shots.

### Rain improves depth but exposes a second road model

![Wet trackside pan](design/realism/raintv.jpg)

![Wet onboard with spray and a bright pool](design/realism/raintcam.jpg)

The spray separates the cars in depth. The broad sky reflection across the near road also makes a specific promise about where water lies. [Spray and tyre jets](../static/js/three/view3d.js) sample a visual puddle field. [Adaptive grip](../race/dynamics.py#L60) samples three lanes per 40 m section with traffic clearing. A puddle under one tyre can create a splash without a corresponding local grip change. Test one pass through the visible pool and another just outside it. Log depth, slip and spray at each wheel. A visible splash need not cause a slide, but all three should use the same depth and speed inputs.

## What gives the motion away

1. **A kerb hit has no individual wheel history.** [Ride](../static/js/three/ride.js#L20) smooths a car-wide surface category and adds sine waves based on distance travelled. [Body pitch and roll](../static/js/three/view3d.js#L1879) follow pedal and steering inputs. The model can bob without a particular tyre striking a particular ridge. In a straight crossing at 60 m/s, the 3.6 m wheelbase implies a 60 ms front-to-rear delay, about 3.6 frames at 60 fps. A one-sided strike should move the near wheel first, then the sprung body and camera, then the rear wheel as it reaches the ridge. See [Formula 1’s suspension explanation](https://www.formula1.com/en/latest/article/explainer-whats-the-difference-between-pull-rod-and-push-rod-suspension.1I3wL4LEL0nQZbKZbx1Dhz).
2. **The wheels tell a different story from the trajectory.** At 10% steering, the [server](../server.py#L887) requests 0.032 rad (1.83°) before yaw limiting. The [rig](../static/js/three/nova.js#L403) targets 0.384 × 0.1^0.7 = 0.0766 rad (4.39°) before smoothing and Ackermann correction. The visible target is 2.4 times the request. All wheels share one spin phase and one hard-braking slide flag can freeze all four. Start by matching the steering reference and replaying a slow hairpin and a single-wheel lock.
3. **The physics cannot supply all the missing signals yet.** The server tracks four temperatures, wear values and estimated loads, then [combines grip](../server.py#L2071). Steering commands yaw subject to a cap. Longitudinal demand gets priority in a shared friction circle. Front saturation and rear breakaway therefore lack independent axle forces generating yaw. Prototype front and rear slip forces and yaw inertia offline. Check trail braking, throttle oversteer and recovery against existing bot laps before changing competition behavior.
4. **Sound can disagree with the event.** The [gearbox](../static/js/sound/model.js) derives gear and RPM from speed and previous gear. Audio, dashboard and broadcast call it separately. Check a driven-wheel spin, lift and downshift in a recorded replay. Compare RPM, displayed gear, wheel speed and acceleration on one timeline before changing engine timbre.
5. **Long shots expose compressed time.** The [sky](../static/js/three/cycle.js) completes a day in 20 minutes, or 18° of orbital phase per minute. Keep that creative choice available. For a broadcast realism test, hold time of day near the session start and compare shadow movement over several laps.

## How to judge the next change

- **Quick pass** — compare corrected steering, reduced road-band contrast and overlay-aware framing separately. Keep resolution, exposure, camera path and weather fixed.
- **Corner prototype** — put a surveyed or authored kerb, mild camber and a crest on one test sector. Sample height and normal at four contact patches. Check wheel clearance and impact order at 30 and 60 fps, including replay seeks. A car missing the kerb should produce no strike. Update shadows, camera mounts and the [flat-plane wet reflection](../static/js/three/hyper.js) together.
- **Race validation** — replay real server inputs with the same seed. Compare braking points, yaw rate, steering reversals, sector times and incident counts. Keep physics changes isolated from ranked races until reviewed. Measure frame times with a full grid on low and high settings.
- **Viewer test** — randomize short, equally cropped real and simulated clips of the same type of corner at similar speed and focal length. Ask viewers when they first knew and what gave it away. Run silent clean footage first, then restore audio and overlays separately. Track identification accuracy and first-cue reports by camera. A sharper still alone cannot establish success.
