# Pitwall · 1,000 accounts by December 31, 2026

**The bet** — A Python creator or racing community sets a real lap time and asks followers to beat it. Anyone can pick a strategy and send their first bot to practice. Experienced players can edit the Python. The next day, the host shows a rookie’s improvement and the change that made it happen.

## Keep score

Use **11:59 p.m. Pacific on December 31** as the finish. Take a private account count at launch and every evening from the authenticated account summary. Subtract known test and duplicate accounts. Count net registrations once, including existing players. Keep Discord joins, bot saves and active drivers separate.

Let **G** be 1,000 minus the current eligible total. Use December 24 for setup. Divide G by the seven full days from December 25 through 31 and round up. Recalculate each morning with the remaining gap and days. If 5% of visitors register, we need 20 × G visitors. At 10% we need 10 × G, at 20% we need 5 × G. These are scenarios. Use the observed rate once a pilot runs.

A target of **10,000 distinct visitors at 10% conversion** would yield 1,000 new registrations. This is a stretch. The biggest unknown is whether partners can actually send that much traffic.

| Source | Work to secure it | Required traffic | Signups at 10% |
| --- | --- | ---: | ---: |
| Python, sim racing and engineering creators | Pitch 30 personally. Aim for 6 hosts who can each drive 1,000 visits. | 6,000 | 600 |
| Racing leagues and coding groups | Ask 25 organizers. Aim for 10 approved challenges averaging 300 visits. | 3,000 | 300 |
| Pitwall clips and player invitations | Share two real lap comparisons daily and invite each finisher to challenge one friend. | 1,000 | 100 |

Track visits across sources without double-counting. Ask hosts about past **link clicks**, audience fit and a concrete posting time. Count confirmed commitments separately from pitches. On December 26, multiply confirmed remaining clicks by the observed conversion rate and add that to the current total. If the projection misses 1,000, ask the best-performing host for introductions to two peers and report the remaining gap. Treat additional posts on Pitwall’s own accounts as an experiment until they deliver traffic.

## The first 24 hours

1. **Engineering** verifies account creation, first save, practice and the full-grid message on desktop and mobile. Record signup errors by reason. Check the signup limit of five per IP per hour before planning shared-network events. Keep the protection in place.
2. **Community** recruits one existing driver to set a benchmark with Balanced setup and Standard overtaking. Capture the track, conditions and best of three clean flying laps. Try Grip or Speed with the same overtaking choice. Score the best lap from three clean flying laps per setup. Only compare runs under matching conditions. Reset the benchmark when the track changes.
3. **Growth** cuts a 15-second clip. Open on the finish and the actual gap, show the one change, then show the signup link. Prepare a screenshot of the setup and a separate tagged link per host. Send the first ten tailored creator pitches and five organizer requests once outreach is approved.
4. **Product** watches ten willing newcomers try the flow in small groups. Aim for seven to see their own car within 24 hours. If they get stuck, record which step failed and fix the largest drop before sending a second wave.

## Daily targets

The percentages below are cumulative shares of the original gap. Recheck at noon and at the end of each day, Pacific time.

| Date | Gap closed | Cumulative visits in the 10,000-visit scenario | Main action |
| --- | ---: | ---: | --- |
| Dec 24 | Launch prep | Pilot | Check signup, record a benchmark and pitch the first hosts. |
| Dec 25 | 5% | 500 | Run the first small challenge. Test a code-first clip against a finish-first clip with the same invitation. |
| Dec 26 | 15% | 1,500 | Finish the 30 creator and 25 organizer pitches. Confirm times and expected clicks. Reforecast. |
| Dec 27 | 30% | 3,000 | Run the first partner challenges in staggered windows. Show the fastest rookie improvement with permission. |
| Dec 28 | 50% | 5,000 | Repeat the best source by activated drivers per 100 visits. Ask its host for a rematch. |
| Dec 29 | 70% | 7,000 | Run a second wave. Ask finishers to send their benchmark to one friend. |
| Dec 30 | 85% | 8,500 | Give returning drivers a fresh benchmark. Publish the best setup breakdown and the final challenge time. |
| Dec 31 | 100% | 10,000 | Run the finale early enough for a second attempt. Record the final account count and publish approved highlights. |

## What to send

**Creator pitch**

> I saw your piece on [specific topic]. Would you set a lap in Pitwall and see whether your audience can beat it with one change? You pick a strategy and a Python bot drives it. I can prepare your replay, a link for your audience and a recap of the best attempts. Would [day and time] work?

**Player invitation**

> Can you beat [host]’s [time] at [track]? Pick Grip, Balanced or Speed, keep overtaking on Standard, then hit **Send it**. Try three clean flying laps. Share your best time and the one change you’d try tomorrow. [Challenge link]

Use a [creator link](https://pitwalls.vercel.app/?signup=1&utm_source=youtube&utm_medium=creator&utm_campaign=pw-lap-host01), [club link](https://pitwalls.vercel.app/?signup=1&utm_source=club&utm_medium=community&utm_campaign=pw-lap-club01) or [friend link](https://pitwalls.vercel.app/?signup=1&utm_source=friend&utm_medium=referral&utm_campaign=pw-lap-friend01). Give each placement a unique campaign code. Test it before release. After the first drive, offer [Discord linking](https://pitwalls.vercel.app/discord) to see earned roles and join the discussion. Keep championship roles tied to real standings. Ask permission before posting in communities or featuring another player.

## Rules for scaling

- **Protect the first lap.** Start with ten players, then twenty. Check free practice places first. Practice defaults to 30 simultaneous cars and displaces the oldest save when full. Pause scheduled waves if players lose their car mid-attempt, saves fail or races degrade. Test added practice capacity under load before any large synchronized event. Offer asynchronous attempts.
- **Set expectations.** Registration is independent of race entry. When 22 places go to F1 and F2, only 20 of 42 pit boxes rotate through F3. With 1,000 deployed teams and fixed divisions, one pass through F3 would take 49 qualifying sessions. Show practice and saved status first. Build queue position and a return link before scaling race-focused promotions.
- **Diagnose weak conversion.** After 100 tracked visitors from a placement, fewer than five observed signups warrants reviewing the promise, mobile signup and errors. At ten or more signups and seven in ten seeing a car, prioritize a repeat. Treat small samples as directional. If fewer than three of the first ten eligible rookies return the next day, test a recap with a specific setting to try.
- **Count real activity.** For consenting visitors, use [site events](../static/js/track.js) to follow tagged visits, signup opens, completed signups, race saves, practice saves and first car seen within 24 hours. Attribute each signup to the last tagged visit in the preceding seven days on that browser. Count unmatched signups separately. Include club and friend codes in the report. Never extrapolate consented events into an exact account total.
- **Review each evening.** Record the account total, net adds, required daily pace, confirmed placements, tracked visitors, signups, first cars seen, next-day returns and top error. Keep private counts out of this public document. Count deliberate signed-in actions for returns. Exclude passive bot laps. On January 8, report how many December recruits returned on days 1–7 and which source brought the most returning drivers per hour of effort.
