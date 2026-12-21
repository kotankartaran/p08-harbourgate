#!/bin/bash
# Installs the HarbourGate AIS relay on p08-web (the PUBLIC web server).
# Run from the unpacked folder:  sudo bash install.sh
set -euo pipefail
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }

echo "== 1/4  user and files"
id p08ais >/dev/null 2>&1 || useradd --system --no-create-home --shell /sbin/nologin p08ais
install -d -m 755 /opt/p08-ais
install -m 644 ais_relay.py /opt/p08-ais/ais_relay.py
install -m 644 p08-ais.service /etc/systemd/system/p08-ais.service
install -m 755 p08-ais-key /usr/local/bin/p08-ais-key

echo "== 2/4  API key"
install -d -m 700 /etc/p08
if [ ! -s /etc/p08/ais.env ]; then
  /usr/local/bin/p08-ais-key --no-restart
else
  echo "Keeping the existing key in /etc/p08/ais.env (change it later with: sudo p08-ais-key)"
fi

echo "== 3/4  Nginx route /api/ais"
CONF=/etc/nginx/nginx.conf
if grep -q "location = /api/ais" "$CONF"; then
  echo "Route already present"
else
  cp "$CONF" "$CONF.before-ais"
  python3 - "$CONF" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
block = """        location = /api/ais {
            limit_req zone=api burst=20 nodelay;
            limit_except GET { deny all; }
            proxy_pass http://127.0.0.1:5100/ais;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_connect_timeout 2s;
            proxy_read_timeout 5s;
        }

"""
anchor = "        location /api/ {"
if anchor not in s:
    sys.exit("Could not find the /api/ block in nginx.conf")
open(p, "w").write(s.replace(anchor, block + anchor, 1))
PY
  if ! nginx -t; then
    echo "Nginx test failed - restoring the previous config"
    cp "$CONF.before-ais" "$CONF"
    exit 1
  fi
fi

echo "== 4/4  start"
systemctl daemon-reload
systemctl enable --now p08-ais
systemctl restart p08-ais
systemctl reload nginx
sleep 4
echo
curl -s http://127.0.0.1:5100/ais | python3 -c 'import json,sys; d=json.load(sys.stdin); print("Relay OK -", d["source"], "- connected:", d["connected"], "- ships:", len(d["ships"]), "- error:", d["error"])'
echo "Done. Open http://<web-public-ip>/api/ais to see the JSON, and the home page for the live map."
