# New Year gameplay priorities

Review of main at 32134bf. Server import succeeded locally. The fuel example below uses a synthetic bot state. Race outcomes still need testing.

## 1. Give new teams a fair starting strategy

In [the starter](../examples/v4_template.py), a car 80% through lap 10 of 10 with 0.60 estimated laps of fuel requests lean. It compares 0.60 with 1.00 even though only 0.20 laps remain. Lean multiplies engine power by 0.965. The [automatic controller](../race/vehicle.py) already accounts for partial laps and reserves 0.15 laps in ordinary running.

Let automatic mode handle normal races. Keep the endurance refuelling decision separate. Test the example above, a genuine shortage (0.10 laps of fuel at the same point), a lap crossing and an endurance stop. Check the resulting engine mode after the simulation step.

## 2. Make the second attempt more informative

[Private testing](../test_drive.py) saves the fastest lap. Add a per-lap summary alongside it with lap time, fuel burned, distance in lean mode and the reason a lap was excluded. Keep the fastest valid lap for comparison. A player trying push mode should be able to see the time gained and extra fuel spent on the same lap. Test two scripts on identical starting fuel and include an off-track attempt.

## 3. Rehearse before awarding points

Run the same grid of v3, v4 starter and custom strategy bots twice with positions swapped. Use a dry sprint, a wet transition and an endurance race long enough to require refuelling. Record finish rate, fuel remaining, stops, penalties and retirement causes by bot and starting position. Investigate repeat failures before changing balance.

Include a team calling both cars in together and a driver change during endurance. Verify the second car clears the box, the new script takes over once and the timing sheet agrees with laps completed. Treat a reproducible stranded starter, lost lap or incorrect classification as a ranked release blocker.
