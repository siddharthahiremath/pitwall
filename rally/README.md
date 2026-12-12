# PITWALL Rally

The rally division (by pyzerest): point-to-point and loop stages through forests, jumps, crests and changing
surfaces, cars on four-wheel suspension with a full 3-D rigid body. It is its own app, apart from the Grand Prix:

| piece | where | how it runs |
|---|---|---|
| server | `rally/` (`python -m rally.server`) | its own service on Eric's server, `pitwall-rally.service`, data in `/var/lib/pitwall-rally` |
| site | `rally/web/` | its own Vercel project (root directory `rally/web`), built from GitHub on every push to main by `rally/deploy/vercel_build.sh` |
| bots | every team is two scripts: `examples/rally_driver.py` (drives, no map) and `examples/rally_technician.py` (has the map, calls the road over a radio); docs at `/docs` on the rally site | test at home with `python -m rally.local my_driver.py+my_technician.py` |

Accounts are the Grand Prix's: the rally site logs in against the main server, and the rally server checks each
token with the main server's `GET /api/me` (`PITWALL_MAIN_API`). Benched (unverified) accounts can't enter.
Admin accounts get a weather test panel on the site (`POST /api/admin/weather`). `PITWALL_RALLY_TEST_ADMIN=1` opens it
to requests made on the server's own machine without a login: for testing at home only, never on a published server
(Funnel and proxies connect from 127.0.0.1 too).

The rally car model (`rally/web/models/rally_car.glb`) is not in the repo: its source has no licence. Without it the
site draws a built-in box car. Tree and grass models are CC BY 4.0, see `rally/web/models/CREDITS.md`.

Run both locally:

    PORT=8765 python server.py &
    PITWALL_MAIN_API=http://127.0.0.1:8765 python -m rally.server &          # http://127.0.0.1:18767
    RALLY_API=http://localhost:18767 PITWALL_API=http://localhost:8765 rally/deploy/build_site.sh /tmp/rally-site
    cd /tmp/rally-site && python -m http.server 5000                       # http://localhost:5000

Deploy: copy the repo to `/opt/pitwall-rally/app`, `rally/deploy/pitwall-rally.service` to systemd and
`rally/deploy/pitwall-rally.env.example` to `/etc/pitwall-rally.env`; publish port 18767 with
`tailscale funnel --bg --https=8443 http://127.0.0.1:18767`; the site redeploys itself on every push to main (server URLs default in `rally/deploy/vercel_build.sh`, or set
`RALLY_API` / `PITWALL_API` as Vercel environment variables).
