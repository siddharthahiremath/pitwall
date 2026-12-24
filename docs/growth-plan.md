# Pitwall’s 30-day growth plan

**Can a new player beat their starter bot, then come back to try again?** Run one weekly challenge around that question. Start with people who already have a team, then invite small groups of Python learners and racing fans once new teams can reliably enter.

## What counts as progress

Use complete UTC days. Every week, count distinct signed-in accounts that interacted with Pitwall on **at least two different days**. A driver who returns to inspect a result counts. An unattended car completing 50 races adds nothing.

Use these initial targets to decide what to keep. They are planning goals, not forecasts.

| By day 30 | Target |
| --- | --- |
| Weekly active accounts | 35, including at least 25 active on two or more days |
| Weekly carryover | At least 75% of the previous week’s active accounts return |
| First drive | At least 7 of the next 10 observed signups see their car within 24 hours |
| Rookie return | At least 5 of those 10 interact again on days 1–7 after signup |

If fewer than ten signups have a full observation window, report the actual count and extend the test. Review signups from the last seven days separately until they mature.

## Days 1–3 · Check the grid and signup path

**Engineering** should compare registered accounts with free slots. The [signup handler](../server.py) checks account count against [the track’s 42 pit boxes](../track.py). A division roster only shows racing teams. Check the real registration count before promising places.

1. Record aggregate counts for successful registration and failures by reason, including full grid, Google sign-in, username conflict and rate limit. Keep credentials, raw error text and personal details out of reports.
2. Test [direct signup](https://pitwalls.vercel.app/?signup=1) and [Discord onboarding](https://pitwalls.vercel.app/discord) on phone and desktop. Confirm the player can open their bot after linking, enter qualifying and see their practice car. Check the fallback when practice is closed.
3. If capacity is tight, run the first challenge with current teams only. Show a clear full-grid notice before signup and offer a voluntary waitlist. Separate registration from race entry before a wider launch. Test queuing, promotion, restart recovery and pit allocation with more accounts than boxes. Keep existing teams’ slots intact.

## Days 4–10 · Run the first challenge

**Community lead** recruits six volunteers, including a few people who last played the previous week. Offer one short session in the existing bot development channel. Ask each player to change a single setting and save their result.

> **Can you beat your starter in five laps?**
>
> Run five clean practice laps. Save your fastest time. Change just one thing, such as wing level, and try five more. Share the setting, track and time difference. Come back tomorrow and see whether another change helps.

Use the same track, weather and starting conditions for both attempts. If conditions change, restart the comparison. Rank improvements against each player’s own baseline. Keep this separate from official race wins. A screenshot is enough for the pilot.

**Product** should put a next action beside the first practice result. Show the driver’s best lap, one setting to try and a link back to practice. On the next visit, surface their most recent race result and a replay or telemetry link. For Discord signups, make the first drive easy to find on the successful link screen.

**Decision on day 10** — If fewer than three of six participants return on another day, ask where they stopped and fix that step before expanding. Distinguish failure to start a car from lack of a reason to return.

## Days 11–20 · Compare two ways to find rookies

Open only as many invitations as the server can support. Use the same challenge, first-drive experience and follow-up for both groups. Keep the pilot organic.

| Audience | What to offer | Where to send them |
| --- | --- | --- |
| Python clubs and robotics groups | A 20-minute workshop. Start with the template, explain one line, predict the lap-time change, then test it. Approach three organizers for permission. | [Workshop signup](https://pitwalls.vercel.app/?signup=1&utm_source=club&utm_medium=workshop&utm_campaign=pw-five-laps) |
| Racing and coding video viewers | Two short clips of one real experiment. Open one with the close finish and the other with the code change. Show measured times and end with the same invitation. | [Video profile signup](https://pitwalls.vercel.app/?signup=1&utm_source=youtube&utm_medium=profile&utm_campaign=pw-five-laps) |

Use a distinct source and campaign for each placement when the destination supports it. Verify the tags arrive in analytics before releasing anything. The current growth report filters sources, so include club and referral tags in the report or count them separately. Record unattributed signups separately. Credit player footage only with permission.

## Days 21–30 · Repeat what brought players back

**Community lead** runs a second challenge with a different setting. Give returning players a shareable result with their time delta and an optional invitation for one friend. Offer a single opt-in reminder when the result is available. Measure whether the recipient returns to inspect or improve it.

**Growth lead** compares channels by returning new drivers per hour of work. Count a driver only if they saw their car within 24 hours and interacted on another day in the next week. Repeat a channel that produces at least three such players from a mature cohort. If neither reaches three, review the first drop-off with volunteers before increasing publishing frequency or spending on ads.

## Weekly review

Use the existing [site events](../static/js/track.js) within analytics consent. Count an active account once per day for clicks, keys or explicit select, quality, HUD, graphics or sound actions. Exclude passive heartbeats. Split weekly active accounts into returning, first-ever observed and reactivated accounts where history permits. Label uncertain histories separately.

| Measure | Counting rule |
| --- | --- |
| Tagged visits | Distinct tracked browsers per campaign. Use the last tagged visit on the same browser in the seven days before signup for attribution. |
| Signup friction | Distinct browsers with signup_open followed by signup_complete within 24 hours, divided by browsers that opened signup. Report completions with no observed opening separately. |
| First drive | Distinct new accounts with first_car_seen within 24 hours of signup_complete. Track first_race_saved, first_practice_saved and first_drive_error separately to locate problems. |
| Return | Distinct accounts active on days 1–7 after signup, divided by signups with seven complete follow-up days. Also report day 1 alone. |
| Weekly carryover | Accounts active in both weeks divided by the earlier week’s active accounts. |
| Capacity | Free registrations, failed full-grid attempts and ready teams still waiting for a race. |

Each week write down the counts, the biggest observed loss, one change for the next challenge and who owns it. Keep player identifiers and private performance reports out of the public repository.
