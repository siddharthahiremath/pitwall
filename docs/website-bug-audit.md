# Pitwall website bug audit

## Fix verification

The findings below record the original failures and source locations before the fixes. The division diagnostic now exits 0. F2 rejects the broken driver, both support divisions report their running cars, and F3 keeps its accepted update on the grid. Browser tests also cover team standings, live results, signup and saved designs.

The site-wide privacy prompt was removed. Optional account analytics require a separate choice at signup. Existing accounts stay off by default, and players can withdraw under **Privacy → Your data**. The sound panel controls team anthems. Authenticated administrators can request daily feature counts from `/api/admin/analytics?summary=activity`. These counts include retries and polls, omit user identifiers and are saved at most once per minute.

## Original findings

Tested commit `617e90f` on December 30, 2026. The review covered player data, deployment, race reporting, live feeds, liveries and Markets. It excluded layout, navigation design and the number of steps to reach a feature. This report and the accompanying diagnostic leave product behavior unchanged.

**Start with deployment, deletion, consent and livery saves.** During testing, the site confirmed operations that had failed or affected the wrong account. The most consequential cases are 1–2 and 4–8 below.

## How to read the evidence

- **Live** means a read-only observation on [Pitwall](https://pitwalls.live/) and its public race APIs. Counts refer to one snapshot, not a rate or a lifetime total. Race IDs are schedule slots and can run ahead of the calendar.
- **Local** means a disposable Python server or a direct check of the race code. Chrome ran against local test accounts. No production account, bot, market or livery was changed.
- **Browser** means the real client in Chrome or Chromium with controlled data, response ordering or connectivity. These cases show what triggers a failure. They do not establish how often it occurs on the live site.

File references use the audited revision. Each numbered case gives the trigger, the observed behavior and what a regression check should verify. The standings “Last 5” problem already has [PR #175](https://github.com/siddharthahiremath/pitwall/pull/175) and is excluded here.

## Bot deployment and account data

**1. F2 accepts a bot that crashes on its first tick.** Local. During split qualifying, replace a working bot with a syntactically valid `drive` that raises `ValueError`. F1 rejected it with HTTP 400 and `kept_old: true`. F2 reported HTTP 200 and a successful swap, then the car showed an error. The support branch writes the file before the trial used by F1. A rejected update should leave the old driver running in every division. See `server.py:5173–5188, 4140–4148` and the promise in `static/js/ui/pages/docs.js:26–28`.

**2. Grid formation undoes a successful qualifying deploy.** Local. In F3, switch from an API 3 bot to API 2 during qualifying. The live snapshot confirmed API 2. When the grid formed both cars ran API 3 again, while My script still returned API 2. The grid copies the older main file over the active division copy. F2 uses the same path. The script accepted during qualifying should survive the transition. See `server.py:4069–4078, 4706–4711, 5180–5182` and `race/director.py:614–617`.

**3. My script loses F2 and F3 logs and errors.** Local. Run a printing bot in each division during qualifying. Both support feeds showed a running car, but their owners received `running: false` and an empty `cars` object from `/api/my/status`. This also hid the F2 error from case 1. The endpoint only inspects the main simulation. It should read the owner's current division. See `server.py:4712–4717` and `static/js/ui/account.js:21–24, 207–210`.

### Reproduce cases 1–3

From the repository root with Python and NumPy installed, run the [local diagnostic](../tools_web/audit_division_deploys.py).

```sh
python3 -m tools_web.audit_division_deploys
```

It launches F1, F2 and F3 on loopback in a temporary data directory. It signs up three sample teams, waits for separate qualifying sessions, submits test scripts and checks the grid. Expect a nonzero exit while the bugs are present. The two F1 checks passed. The F2 and F3 status checks, F2 rejection and driver health checks, and F3 grid check failed. The normal test suite does not run this diagnostic.

**4. Deleted F3 teams keep racing.** Local. Delete a disposable account while both cars are on the F3 grid. The server confirmed deletion. Three seconds after lights out, both cars still reported `alive: true` and speeds near 40 m/s. Removing the bot file makes the support scan skip the owner while existing workers keep running. Deletion should remove the cars and stop their workers as the confirmation promises. See `server.py:3196–3228, 3284–3295, 4139–4148` and `static/js/ui/pages/legal.js:136`.

## Consent and unsaved work

**5. “Necessary only” can leave analytics and media enabled.** Local and browser. Use a US Pacific browser with Global Privacy Control off and block local storage. Choose Necessary only. The banner vanished, but both preferences stayed enabled and the browser sent a request to `/api/t` that included the choice click. Saving reads the failed write back and applies regional defaults. The current tab should honor the choice even when persistence fails. See `static/js/consent.js:31–45` and `static/js/store.js:55–57`.

**6. Enabling analytics sends clicks made while opted out.** Local. Begin with an explicit analytics opt-out, open Car setup, cancel it, then enable analytics within ten seconds. The first outgoing batch included those earlier actions. The queue accepts events even during an explicit opt-out and flushes on opt-in. Only new actions after opt-in should be eligible for upload. See `static/js/track.js:18–23, 31–46`.

**7. A livery can overwrite another account’s saved work.** Local. Give one sample account a circle and another a star. Load the circle, sign out and sign in as the second account in the same designer tab. The editor retained the circle and reported “No livery yet”. Save replaced the second account's stored star with the circle. Account changes should isolate the previous design and undo history and load the incoming account's design. See `static/js/livery_gp.js:656–669`.

**8. Edits during a save get a false success state.** Local. Delay the successful response from `POST /api/my/livery/design`. Save two layers, then add a third before releasing the response. The designer showed three layers as saved, disabled Save and reopened with two. The saved-state comparison uses the live editor after the request finishes. The PNG, design and saved state should all describe the submitted revision, with subsequent edits left unsaved. See `static/js/livery_gp.js:558–577`.

## Script editor, setup and sessions

**9. Escape closes the script editor underneath Car setup.** Local. Change a script without deploying, open Car setup from the editor, then press Escape once. Both dialogs disappeared and so did the edits. Each dialog registers its own document listener. Only the top dialog should close. See `static/js/ui/account.js:304` and `static/js/ui/components.js:203–206`.

**10. Reopening and saving Car setup can erase a locked setup.** Local. Before the first race, save downforce 6 with Lock enabled. Reopen during the break. It showed 5 with Lock unchecked. Saving again without edits wrote those defaults to disk. The dialog reads a live car and never initializes the checkbox from saved settings. It should round-trip both the pending levels and the lock. See `static/js/ui/account.js:323–342`, `server.py:5261–5270` and `race/director.py:558–564`.

**11. Account export and deletion both omit setup files.** Local. Save a setup, download account data, then delete the disposable account. The export omitted the setup and `setups/<user>.json` survived deletion. Both paths share a file list that excludes the setup. Include the file in the export and remove it on deletion as described in the confirmation. See `server.py:3240–3266, 3284–3295, 5269` and `static/js/ui/pages/legal.js:109, 136`.

**12. A slow session check logs out a newly signed-in player.** Local. Start with an expired session, hold its anonymous `/api/me` response and complete a fresh login. The account menu appeared. Releasing the old response removed the new token and brought back the login buttons. A response should only update the session that requested it. See `static/js/ui/account.js:10–18, 69–72`.

**13. An unavailable track prevents login restoration.** Local. With a valid session and Practice disabled, open `/practice`. Two track attempts returned 404, the page offered sign-up and no request reached `/api/me` on the healthy main server. Account initialization waits for an unbounded track retry loop. Session restoration should proceed independently of the selected feed. See `static/js/main.js:208–209` and `static/js/net.js:352–358`.

## Livery editing and display

**14. Nine built-in shapes break editable saves.** Local. Start from one saved shape, add eight more and save. The editor showed 9 of 24 decals. The PNG succeeded, but the design POST returned HTTP 400 with “at most 8 different pictures”. Reload restored only the first shape. Every built-in shape gets a separate image entry, even without any imported pictures. Validate the same limits before changing either saved representation. See `static/js/livery_gp.js:477–478, 558–575` and `livery_design.py:145–149`.

**15. A single resize or flip can leave Save disabled.** Local. Save a 30 cm circle, focus Size and press Right once. The editor showed 31 cm and “Saved”, but the server still had 30 cm. Flip behaved the same way. Button state was recomputed before the mutation. Recompute it after each edit so the first change can be saved. See `static/js/livery_gp.js:143–149, 342–354, 375–379`.

**16. Deleted pictures consume the import limit.** Browser. Import a PNG and delete its layer eight times. The ninth import failed at the eight-picture limit despite no imported layers remaining. Removing layers or clearing the preview leaves old pictures in the collection used to check capacity. Count pictures in use by the current design, separately from undo history. See `static/js/livery_gp.js:396–399, 460, 604`.

**17. One temporary texture failure hides the livery for the page lifetime.** Browser. Return 503 once for a livery image and restore the URL. A second call for the same version returned null without another request. A changed version succeeded. The texture cache retains the failed result and the viewer only reloads on a version or owner change. Allow a bounded retry after errors. See `static/js/three/livery.js:51–57` and `static/js/three/view3d.js:2090–2097`.

## Team pages and results

**18. Team Overview says active lower-division teams have never raced.** Live. Compare the [F3 standings](https://pitwalls.live/standings?view=f3) with the team page for a team that has raced only outside F1. A team with 32 starts and 962 points showed “hasn’t raced this season yet”. At the January 2027 season snapshot, 6 of 11 current F2 teams and all 7 F3 teams had raced outside F1 and were absent from the main table. Overview reads only `/api/standings` and the main feed. It should show the relevant division and season records. See `static/js/ui/pages/team.js:10–24` and `server.py:4407–4418, 4505–4512`.

**19. Telemetry denies that active F3 cars are racing.** Live. The same team's Telemetry tab said it had no cars in the race while the public F3 snapshot had both cars on lap 37 in P3 and P4. The endpoint reads the main simulation only. Route the request to the active division so its laps and violations appear. See `static/js/ui/pages/telemetry.js:51–54` and `server.py:4627–4628, 5663–5671`.

**20. Race control can announce the wrong winner.** Local. Let Alpha cross at 3,000 s with a five-second penalty, then Bravo at 3,002 s without a penalty on the same lap. The director announced Alpha as winner. Official classification awarded Bravo the win. Report the flag separately and wait for classification before naming the winner. See `race/director.py:309–316`, `race/standings.py:15–20` and `static/js/ui/broadcast.js:712`.

**21. Schedule ignores penalties in winning margins.** Live and browser. The [17:46 UTC race](https://pitwalls.live/race/2027-01-07-1830) had raw times of 3,062.858 and 3,075.233 s. The winner owed five seconds. Schedule showed 12.4 s instead of 7.4 s. The case 20 fixture produced “won by -2.0 s”. Use the same adjusted times as classification for same-lap finishers. See `static/js/ui/pages/schedule.js:74–84`.

**22. The results table misreports lap deficits, even for a winner.** Live and browser. In [race 2027-01-07-2000](https://pitwalls.live/race/2027-01-07-2000), F2 P2 finished one lap down but appeared as `+7.192`. The F3 winner completed 48 of 50 scheduled laps and was shown as `+2 laps` behind itself. When a lapped car crossed two seconds after a winner with a five-second penalty, the table printed `+-3.000`. Compare completed laps with the winning car's actual lap count before subtracting times. See `static/js/ui/pages/race.js:34–36` and `race/standings.py:15–24`.

**23. A finished division’s results stay hidden until F1 finishes.** Browser. Supply an F2 classification and both grids while F1 results are pending. The F2 results link opened only grids and a Watch F2 button. Supplying F1 results made the unchanged F2 rows appear. Render each division according to its own result availability. See `server.py:4558–4565` and `static/js/ui/pages/race.js:14–25`.

**24. Late F3 results never reach an open Schedule page.** Browser. Return F1 and F2 results first, then make F3 available at the next 15-second refresh. Two schedule loads produced only one results request and two winner labels. The cache marks the whole race complete when F1 rows exist. Refresh incomplete divisions until they finish or the race leaves the queue. See `static/js/ui/pages/schedule.js:25–35, 104–108`.

**25. Schedule keeps the old championship table after a refresh.** Browser. Change the standings response from 15 to 30 points at the next queue refresh. Schedule kept showing 15 and never fetched the updated table. The season is read only at mount. Refresh standings when another race finishes. See `static/js/ui/pages/schedule.js:36, 90–108`.

**26. Schedule can award F1 pole to a driver on another grid.** Browser. Give the two F1 drivers qualifying laps of 67.5 and 67.6 seconds and an F2 driver 63.5. The live F1 card credited the F2 driver. The director merges qualifying times across divisions and the card sorts all of them. Use the actual F1 grid. See `race/director.py:165–168, 584–594` and `static/js/ui/pages/schedule.js:77, 88`.

**27. A race header mixes Pacific dates with local times.** Live. In a Tokyo browser the [18:55 UTC result](https://pitwalls.live/race/2027-01-07-2000) displayed Wednesday, December 30 at 3:55 AM. The Tokyo date was Thursday, December 31. Format both fields in the same time zone. See `static/js/fmt.js:44–50, 64` and `static/js/ui/pages/race.js:42`.

## Live broadcast

**28. The broadcast keeps running over another page.** Browser. Hold the Schedule response, open F1, let Schedule finish loading, then open Standings. The stage and canvas were still visible, H still toggled the broadcast HUD and a TypeError repeated every half second. The older page's asynchronous mount overwrote the current cleanup function. A stale mount should release its own resources without replacing the active view's cleanup. See `static/js/router.js:32–42` and `static/js/ui/broadcast.js:405, 1067`.

**29. An offline grid still counts down to GO.** Browser. Start polling with a valid grid snapshot seven seconds before lights out. Fail the following four polls. The connection state reached offline, but the page displayed GO with a green flag and no offline warning. Only the no-snapshot branch checks connection status. Suppress new start signals while the feed is stale. See `static/js/net.js:305–308`, `static/js/main.js:95` and `static/js/ui/broadcast.js:750, 776–779`.

**30. Reconnects replay old incidents as new alerts.** Browser. Send safety-car event 42, wait for initial loading to finish, then reconnect twice with the same event in the backlog. Race Control showed the incident twice. Each connection receives recent events, while the client only skips the first 2.5 seconds after mounting. Deduplicate within a race across reconnects. See `server.py:5418`, `static/js/net.js:168–172` and `static/js/ui/broadcast.js:682–689`.

**31. The live tower misses whole-lap gaps.** Browser. Feed two cars at the same track position with 22 and 20 completed laps and a leader gap of 125 seconds. Leader mode showed `+125` instead of two laps. The server includes time gaps but no `lapsDown`. The client calculates it only when time gaps are absent. Derive or send lap deficits for the current feed format. See `server.py:2474–2475`, `static/js/store.js:157–168` and `static/js/ui/broadcast.js:355`.

## Markets

**32. Logging out leaves a stale bet slip and balance.** Browser. Open a Buy slip, then log out through the account menu. The main wallet disappeared. The slip stayed open with the previous 9,000-coin balance and threw a TypeError reading `cash` on a null wallet. Close the slip when the account changes. This check did not submit a trade. See `static/js/ui/pages/markets.js:327–334, 429` and `server.py:3082`.

**33. A refresh clears an unsent transfer.** Browser. Fill in a player and 123 coins, move focus to the heading and allow an open market's three-second refresh. Both fields became empty. The page replaces the whole form on refresh unless an input is currently focused. Preserve pending entries for the same account until submission or cancellation. See `static/js/ui/pages/markets.js:67, 253–260, 431–436`.

**34. Markets never loads if storage is blocked.** Browser. Make local storage throw a browser SecurityError, then open `/markets`. The skeleton stayed up and the browser made zero market requests. An optional help preference is read before fetching the data. Use the existing storage helper and continue with defaults. See `static/js/ui/pages/markets.js:39, 418` and `static/js/store.js:55–57`.
