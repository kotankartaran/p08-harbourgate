# HarbourGate real-time upgrade: deploy guide

What this update adds (all real data, still zero-NAT, no new AWS services):

| Feature | Where you see it |
|---|---|
| **Real live ships from Norway (Kystverket) and Finland (Digitraffic)**: open data, no key needed | Home → 05 Live data → **Norway** / **Finland** tabs |
| Sydney and 6 Indian ports, port arrivals/departures, ETAs, ship tracks | Home → 05 Live data (Sydney / India tabs), **India** page |
| Anomaly indicators: AIS gap, loitering, position jump, identity change, unusual MMSI | Ship list ⚠, "Indicators" tab, Watch floor |
| **India Port Watch**: live waves, swell, wind, visibility, berthing advisory per port | **India** page |
| VesselFinder live map of the full Indian coast | **India** page, section 03 |
| **Live threat feed**: real attacks on your server, blocked live (IPs masked) | **Watch floor** page |
| **Drift detection**: the 9 checks run by themselves every 5 minutes | **Watch floor**, **Control tower** |
| **Live event stream** pushed to every open page | Ticker under the header, Watch floor log |

"SEIZED" was relabelled **BLOCKED · stopped at checkpoint** (the sound clip still plays).

> **About aisstream.io:** it stops issuing keys and shuts down on 31 December 2026. If you have an old key, Sydney and India
> stay live until then; without one they show clearly labelled demo ships. **Norway and Finland are always live and need no key.**

---

## 0. Put the files on your Mac

Unzip **over** your existing project folder so your sound clip (`web/public/sfx/`) and any evidence files you made are kept:

```bash
cd ~/Desktop
unzip -o ~/Downloads/harbourgate-v5-realtime.zip -d ~/Desktop/
```
(The zip contains a folder `p08-cloud-network-blueprint/`; `-o` overwrites changed files and keeps everything else.)

Changed or new files:
- `app-tier/app.py`, `app-tier/config.json` (adds `"schedule_s": 300`), `app-tier/update-app.sh` (new)
- `ais-relay/` (whole folder: relay, service, installer, Nginx template)
- `infra/nginx/nginx.conf`, `infra/user-data/web.sh`
- `web/` (new pages `/live` and `/india`, new components, `lib/live.ts`, `lib/regions.ts`, `lib/geo-india.ts`, `public/embed/india-map.html`)
- `tests/run-tests.sh` (3 new outside-in tests)
- `DEPLOY-REALTIME.md` (this file)

---

## 1. Try it on your Mac (optional, 3 Terminal windows)

**Window 1, private app** (port 5050 because AirPlay uses 5000):
```bash
cd ~/Desktop/p08-cloud-network-blueprint/app-tier
P08_PORT=5050 P08_DB_PATH=./checks.db P08_INGEST_ALLOW=127.0.0.0/8 python3 app.py
```
`P08_INGEST_ALLOW` is for the laptop only: on AWS the app accepts events only from the web subnet.

**Window 2, gatehouse relay** (Norway + Finland live, Sydney + India demo):
```bash
cd ~/Desktop/p08-cloud-network-blueprint/ais-relay
P08_APP_URL=http://127.0.0.1:5050 python3 ais_relay.py
```
Within a minute the log shows `norway: connecting to Kystverket ...`. If you still have an old aisstream key and want Sydney/India live too, start it like this instead:
```bash
read -rs "AISSTREAM_API_KEY?Paste your aisstream key: "; echo; export AISSTREAM_API_KEY
P08_APP_URL=http://127.0.0.1:5050 python3 ais_relay.py
```

**Window 3, website**:
```bash
cd ~/Desktop/p08-cloud-network-blueprint/web
P08_API=http://127.0.0.1:5050 npm run dev
```
Open http://localhost:3000, then **Watch floor** and **India**.
Most checks FAIL on a laptop (that is expected: they only pass inside the private subnet on AWS). The threat feed stays empty locally because Nginx is not in front.

If the relay log shows `CERTIFICATE_VERIFY_FAILED`: `open "/Applications/Python 3.14/Install Certificates.command"` (use your Python version).

Check the live feeds: http://localhost:3000/api/gate/health shows each region's `source`, `connected` and `messages`.

---

## 2. Start AWS
EC2 → Instances → start **p08-app** first, then **p08-web**. Note p08-web's **new public IP** (it changes after a stop). The private IP of p08-app does not change.

## 2b. Allow the Norway stream out of the web server (one rule)
Norway's open AIS is a plain TCP stream on port 5631, and `p08-sg-web` only allows HTTPS out. Add one narrow rule:

EC2 → Security Groups → **p08-sg-web** → **Outbound rules** → Edit outbound rules → **Add rule**:
- Type **Custom TCP**, Port range **5631**, Destination **Custom** `153.44.253.27/32`, Description `Kystverket open AIS (Norway)`
- **Save rules**

Finland (Digitraffic) uses HTTPS 443, which is already allowed. The private app server gets **no** new rule: it still has no route to the internet.

## 3. Package on your Mac
```bash
cd ~/Desktop/p08-cloud-network-blueprint
tar -czf p08-ais.tar.gz ais-relay
bash web/scripts/package-site.sh
```

## 4. Upload to S3
S3 → **p08-config-kotankartaran**:
- folder **app/** → upload `app-tier/app.py`, `app-tier/config.json`, `app-tier/update-app.sh` (overwrite)
- folder **ops/** → upload `p08-ais.tar.gz` and `p08-site.tar.gz` (overwrite)

If you never added it: IAM → Roles → **p08-web-role** → Add permissions → Create inline policy → JSON → paste `infra/iam/web-role-ops-read.json` → name **p08-web-ops-read**. (Read-only, `ops/*` only.)

## 5. Update the private app (p08-app)
EC2 → **p08-app** → Connect → EC2 Instance Connect Endpoint → Connect:
```bash
aws s3 cp s3://p08-config-kotankartaran/app/update-app.sh /tmp/ --region ap-southeast-2 && sudo bash /tmp/update-app.sh
```
Expect: `p08-app updated and healthy.` If the new version fails to start it rolls back by itself.

## 6. Update the web server (p08-web)
EC2 → **p08-web** → Connect → EC2 Instance Connect Endpoint → Connect:
```bash
cd /tmp && rm -rf ais-relay && aws s3 cp s3://p08-config-kotankartaran/ops/p08-ais.tar.gz . --region ap-southeast-2 && tar xzf p08-ais.tar.gz && sudo bash ais-relay/install.sh
```
- First time only it asks for an aisstream key (hidden). **Press Enter alone** if you don't have one: Sydney and India use demo ships, Norway and Finland are live anyway.
- It reads the app's IP from the current Nginx config, installs the new Nginx config, tests it (`nginx -t`) and rolls back if the test fails.
- Expect `Relay OK - regions: sydney, india, norway, baltic`, a line per region with its source, and `Threat feed listening: True`. Norway and Finland ships can take up to a minute to appear: run `curl -s http://127.0.0.1:5100/health` again after a minute.

Then deploy the new website:
```bash
aws s3 cp s3://p08-config-kotankartaran/ops/p08-site.tar.gz /tmp/ --region ap-southeast-2 && sudo p08-deploy-site file:///tmp/p08-site.tar.gz
```

After a minute, check the gatehouse is delivering events to the private app:
```bash
curl -s http://127.0.0.1:5100/health
```
`"push": {"ok": true ...}` = working.

## 7. Check (replace IP with your new public IP)

| Open | Expect |
|---|---|
| `http://IP/` | Live ticker under the header; 05 Live data has Sydney / India / Norway / Finland tabs, and Norway + Finland say **LIVE** |
| `http://IP/india` | 6 port cards with sea data, India chart, VesselFinder map |
| `http://IP/live` | Threat feed (bots usually appear within minutes), compliance timeline, live log |
| `http://IP/console` | Run inspection still 9/9 PASS, plus the compliance timeline |
| `http://IP/.env` | 404, and it appears on the Watch floor threat feed within seconds |

From your Mac: `bash tests/run-tests.sh IP` → now **12** tests, all should PASS.

---

## Demo script (2 minutes)
1. **Home**: launch a smuggler → BLOCKED stamp. Point at the live ticker: "these events are pushed from the private server right now."
2. **05 Live data**: open **Norway** → Bergen or Oslo: real ships, live from the Norwegian Coastal Administration. Click one → track, speed timeline, ETA. Then **Finland** → Helsinki. Say: *"aisstream.io closed in December 2026, so we switched our engine to two government open-data AIS feeds."*
3. **India** page: "Can ships berth?" cards: real sea state, advisory. Scroll to VesselFinder for the full coast. Say: *"Free AIS depends on volunteer receivers; India has few, so production would use satellite AIS."*
4. **Watch floor**: real attacks on our server today. Ask a teammate to open `http://IP/.env` on their phone: it appears live, address masked.
5. Compliance timeline: "the private server re-checks itself every 5 minutes; if anyone opened a port, this turns red and every page gets an ALERT."

## Rollback
- Web server Nginx: `sudo ls /etc/nginx/nginx.conf.before-gatehouse-*` then `sudo cp <that file> /etc/nginx/nginx.conf && sudo systemctl reload nginx`
- Previous website: `sudo rm -rf /usr/share/nginx/html/p08 && sudo mv /usr/share/nginx/html/p08.old /usr/share/nginx/html/p08`
- App: `sudo ls /opt/p08/app.py.before-*` then copy it back over `/opt/p08/app.py` and `sudo systemctl restart p08-app`

## Cost
No new AWS services. Scheduled checks add about 600 S3 requests a day (under one US cent). The relay uses the web server's existing outbound HTTPS. Stop both instances (Stop, not Terminate) when you're done.

## Security notes for the viva
- **Ingest path**: gatehouse → app on 5000 (allowed by `p08-sg-app`). The app accepts only from `10.0.1.0/24`, only with the gatehouse header, and rejects anything that came through Nginx. From the internet: 403 (test 10).
- **Live stream**: GET only, unbuffered, max 4 per visitor (Nginx) and 40 total (app).
- **Threat feed**: Nginx → UDP 127.0.0.1:5140 only; IPs masked before display.
- **VesselFinder**: isolated `/embed/` page with its own narrow CSP; only our site can frame it.
- **Private tier**: still no internet route, no NAT, no new outbound rule.
- **Norway rule**: the only new firewall rule is web-tier outbound TCP 5631 to one IP (`153.44.253.27/32`), not to the whole internet.
