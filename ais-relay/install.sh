#!/bin/bash
# Installs or upgrades the HarbourGate gatehouse relay on p08-web (the PUBLIC web server).
#   live ships (Sydney + India) · sea conditions · threat feed · events to the private app
# Run from the unpacked folder:  sudo bash install.sh
# Safe to run again. The Nginx change is tested first and rolled back if it fails.
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
CONF=/etc/nginx/nginx.conf

echo "== 1/5  user and files"
id p08ais >/dev/null 2>&1 || useradd --system --no-create-home --shell /sbin/nologin p08ais
install -d -m 755 /opt/p08-ais
install -m 644 ais_relay.py /opt/p08-ais/ais_relay.py
install -m 644 p08-ais.service /etc/systemd/system/p08-ais.service
install -m 755 p08-ais-key /usr/local/bin/p08-ais-key

echo "== 2/5  API key"
install -d -m 700 /etc/p08
if [ ! -s /etc/p08/ais.env ]; then
  /usr/local/bin/p08-ais-key --no-restart
else
  echo "Keeping the existing key in /etc/p08/ais.env (change it later with: sudo p08-ais-key)"
fi

echo "== 3/5  private app address (read from the current Nginx config)"
APP_IP="$(grep -oE 'server [0-9]+\.[0-9]+\.[0-9]+\.[0-9]+:5000' "$CONF" | head -1 | awk '{print $2}' | cut -d: -f1 || true)"
if [ -z "$APP_IP" ]; then
  read -rp "Private IP of p08-app (10.0.2.x): " APP_IP
fi
echo "p08-app is at $APP_IP"
umask 077
printf 'P08_APP_URL=http://%s:5000\n' "$APP_IP" > /etc/p08/gatehouse.env
umask 022

echo "== 4/5  Nginx config (threat-feed log, live stream, gatehouse routes, map page)"
STAMP="$(date +%Y%m%d-%H%M%S)"
cp "$CONF" "$CONF.before-gatehouse-$STAMP"
sed "s/APP_PRIVATE_IP/${APP_IP}/" nginx.conf.template > "$CONF"
if ! nginx -t; then
  echo "Nginx test failed - restoring the previous config"
  cp "$CONF.before-gatehouse-$STAMP" "$CONF"
  exit 1
fi
echo "Previous config saved as $CONF.before-gatehouse-$STAMP"

echo "== 5/5  start"
systemctl daemon-reload
systemctl enable p08-ais >/dev/null 2>&1 || true
systemctl restart p08-ais
systemctl reload nginx
sleep 6
echo
python3 - <<'PY'
import json, urllib.request
def get(p):
    with urllib.request.urlopen("http://127.0.0.1:5100" + p, timeout=5) as r:
        return json.load(r)
h = get("/health")
print("Relay OK - regions:", ", ".join(h["regions"]))
for rid in h["regions"]:
    d = get(f"/ais?region={rid}")
    src = h.get("sources", {}).get(rid, {})
    print(f"  {rid:7} source: {src.get('source', '?'):12} connected: {str(src.get('connected')):5} ships: {len(d['ships']):3}  error: {d['error']}")
print("Threat feed listening:", h["threat_listening"])
print("(Norway needs the outbound rule TCP 5631 to 153.44.253.27/32 on p08-sg-web; ships appear within a minute.)")
PY
echo
echo "Events to the private app are retried every few seconds. Check in a minute with:"
echo "  curl -s http://127.0.0.1:5100/health"
echo "  (\"push\": {\"ok\": true ...} means the private app is receiving events)"
echo "Done. Rollback: sudo cp $CONF.before-gatehouse-$STAMP $CONF && sudo systemctl reload nginx"
