#!/usr/bin/env bash
# Install or update the rally server on Eric's server. Run inside WSL Debian as root, with a tarball of the repo
# (git archive of main) at $1:   bash install_pyzhost.sh /tmp/pitwall-rally.tgz
# Leaves pitwall.service alone. Keeps the previous copy at /opt/pitwall-rally/app.prev for rollback.
set -euo pipefail
TGZ="${1:?tarball of the repo}"
APP=/opt/pitwall-rally/app
mkdir -p /opt/pitwall-rally /var/lib/pitwall-rally
rm -rf "$APP.new" && mkdir -p "$APP.new" && tar -xzf "$TGZ" -C "$APP.new"
[ -d "$APP" ] && rm -rf "$APP.prev" && mv "$APP" "$APP.prev"
mv "$APP.new" "$APP"
if [ ! -f /etc/pitwall-rally.env ]; then
  cp "$APP/rally/deploy/pitwall-rally.env.example" /etc/pitwall-rally.env
  # the main server's port, from its own env (default 8765)
  mport="$(sed -n 's/^PORT=//p' /etc/pitwall.env 2>/dev/null | tail -1)"; mport="${mport:-8765}"
  sed -i "s|^PITWALL_MAIN_API=.*|PITWALL_MAIN_API=http://127.0.0.1:$mport|" /etc/pitwall-rally.env
  chmod 600 /etc/pitwall-rally.env
fi
# run as the same user as the race server (root there means bots get the sandboxed "bot" user)
unit=/etc/systemd/system/pitwall-rally.service
cp "$APP/rally/deploy/pitwall-rally.service" "$unit"
muser="$(systemctl show -p User --value pitwall.service 2>/dev/null || true)"
[ -n "$muser" ] && [ "$muser" != "root" ] && sed -i "/^\[Service\]/a User=$muser" "$unit" && chown -R "$muser" /var/lib/pitwall-rally
py="$(systemctl show -p ExecStart --value pitwall.service 2>/dev/null | grep -o 'path=[^ ;]*' | head -1 | cut -d= -f2)"
case "$py" in */python*) sed -i "s|^ExecStart=/usr/bin/python3|ExecStart=$py|" "$unit";; esac
systemctl daemon-reload
systemctl enable pitwall-rally.service >/dev/null 2>&1
systemctl restart pitwall-rally.service
sleep 4
systemctl --no-pager --lines=5 status pitwall-rally.service | head -12
port="$(sed -n 's/^PORT=//p' /etc/pitwall-rally.env | tail -1)"
curl -fsS "http://127.0.0.1:${port:-18767}/api/health" && echo && echo "rally server up"
