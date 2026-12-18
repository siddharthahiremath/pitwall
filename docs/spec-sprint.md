# Pitwall Spec Sprint

Tonight's proposed experiment is one unranked race on an isolated server with fresh entries. Keep the regular championship running. Test whether players can point to a decision they wrote that changed their result.

Players report feeling forced to adopt Bitter. Changing tyre wear alone leaves the same incentive if Bitter still drives the fastest lap. For this event everyone gets the same low-level driver. Players write the race plan, including the racing line and braking points. This deliberately gives up custom steering for one evening. Keep the open class for players who love that work.

## What players build

Give players a working starter with just two outputs, line in metres from centre and target speed in m/s. Show speed, position, upcoming bends and nearby cars. The shared driver follows those targets. Run a short dry race with identical cars, no ERS or DRS, and no scheduled stops. Pick a distance that fits one set of tyres. Keep recovery automatic.

Offer three independent example edits, with no model downloads or training.

- Brake early for a hairpin, take a wider entry and deploy on exit. Compare speed at the end of the next straight.
- Move off the preferred line when a slower car blocks it. Return when clear. Compare time spent in traffic against the extra distance.
- Give the two cars different risk margins. Compare clean laps and damage over the whole run.

A model can still propose targets. Locking each decision for half a second makes rapidly alternating extreme targets a poor substitute for direct steering and pedals. Shared solutions may emerge again. This trial measures how quickly players find distinct useful approaches.

## Tonight

First try two different plans on the same corner with the existing built-in driver. If both can finish and there is a visible trade-off, invite volunteers to a short practice and two heats with reversed starting order. Allow edits between heats. Ask players to explain one move they changed.

For a casual trial use a shared starter on the honour system. Label it clearly. The current driver accepts direct overrides, so this is unsuitable for ranked results. A competitive version would need the server to enforce the two outputs and the decision interval, and a simple adapter to hide the rest of v2. If a separate race is unavailable, try a practice session only.

## Decide tomorrow

Ask each entrant privately what they changed, where it helped, and whether they would enter again. Count distinct approaches from voluntary descriptions, not private source inspection. With six or more entrants, try a second circuit if at least half can name a useful change of their own and at least two different approaches finish in the top three teams. With fewer entrants, collect qualitative feedback before expanding. If everyone converges on one script again, hold off on API v3 and investigate which decision dominates.
