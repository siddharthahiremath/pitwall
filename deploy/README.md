# Base server deployments

The Debian host checks the public GitHub `main` branch about once a minute.
A burst of merges deploys the newest tip. No inbound webhook, GitHub token
or SSH key is required. Treat write access to `main` as production access.
The existing `pitwall.service` runs the server as root.

## Install or update the job

Run as root from a reviewed checkout inside Debian with systemd, Git,
Python 3.13 and the existing Pitwall installation. The base service must
use `/opt/pitwall/app`, `/opt/pitwall/venv`, a separate data directory
(`/var/lib/pitwall`) and localhost port 8765 with F2, F3 and Practice enabled.
Keep secrets and machine-specific settings in `/etc/pitwall.env`.
The job replaces the entire app directory, including any local edits.

```sh
install -m 644 deploy/base.py /usr/local/sbin/pitwall-deploy.py
install -m 644 deploy/pitwall-deploy.service deploy/pitwall-deploy.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now pitwall-deploy.timer
```

The first run replaces an unmarked installation. The timer runs a single
oneshot service, so deployments cannot overlap. Changes to the job itself
require repeating the installation commands. Dependency changes require
updating the virtual environment separately.

## Check a deployment

```sh
systemctl list-timers pitwall-deploy.timer
journalctl -u pitwall-deploy.service -n 30
cat /opt/pitwall/app/.revision
```

The job waits during qualifying, grid setup, an empty active race or the
chequered flag in any division. The existing server must answer all three
division snapshot requests. An unavailable feed blocks deployment until
the next successful check. A quick restart lets a running race resume
from its checkpoint. Only `pitwall.service` is stopped and started.

Before stopping the service, the job exports the fetched commit, compiles
the server modules and builds two grids with temporary data. The second
grid processes race results and must still place 11, 11 and 5 teams in
F1, F2 and F3. If this fails, the running service stays up.

After startup the job checks all four snapshot feeds. Each active race must
have cars. Practice can be empty. The main simulation clock must advance
unless paused, overnight, on a break or showing results. If startup
or these checks fail, it restores `/opt/pitwall/app.previous` and records
the rejected commit in `/opt/pitwall/failed-revision`. This rolls back
code only. A newer commit is eligible on the next tick.

To pause automatic deployments, run `systemctl disable --now pitwall-deploy.timer`
and let any ongoing deployment finish. To retry a rejected commit after
fixing the underlying problem, remove the failed-revision file and run
`systemctl start pitwall-deploy.service`. Re-enable the timer when ready.

## Google sign-in on the public site

The production web client authorizes `https://pitwalls.live`. In Cloudflare,
keep the Single Redirect from `http://pitwalls.live/*` to `https://pitwalls.live/${1}`
enabled with status 308 and **Preserve query string**. This runs before the
Worker serves HTML, including on a browser's first visit. The rule lives in
the zone, outside Wrangler and the base server deployment.

Run `node tools_web/check_google_origin.mjs` after routing changes. Then log
in with a linked test account and confirm the team appears after account
selection. Google's account chooser alone does not verify the origin.

Before changing domains, match the race API's `/api/auth/config` field
`google_client_id` to the web client in Google Auth Platform → Clients.
Add the exact HTTPS site origin under **Authorized JavaScript origins** and
update `PITWALL_GOOGLE_ORIGIN` in `static/config.js` together with the
redirect and smoke test. This popup flow uses the browser site's origin.
Keep the API host and callback paths out of that field.
