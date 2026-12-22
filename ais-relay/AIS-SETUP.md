# Live ships (AIS): setup guide

> **Update (real-time upgrade):** the relay is now the *gatehouse*: Sydney + 6 Indian ports, port calls, ETAs,
> anomaly indicators, sea conditions and the live threat feed. For the full step-by-step deploy, follow
> **`DEPLOY-REALTIME.md`** in the project root. The steps below still work and are kept for reference.

The website's **"Real ships, right now"** section shows live AIS positions around Sydney.
The data path keeps the zero-egress design intact:

    aisstream.io ──443──▶ p08-web (public gatehouse) ── AIS relay on 127.0.0.1:5100
    browser ──▶ /api/ais ──▶ Nginx ──▶ relay
    p08-app (private bonded zone): still no internet at all

Without an API key the relay serves **clearly labelled simulated ships** (badge: "SIMULATED · DEMO TRAFFIC").

---

## A. Try it on your Mac first

1. **Get a free key** at https://aisstream.io (sign in → API Keys → Create). Never paste it into chat or commit it.

2. **Start the relay** in a new Terminal window (Command + N):

   Demo mode (no key):
   ```bash
   cd ~/Desktop/p08-cloud-network-blueprint/ais-relay
   python3 ais_relay.py
   ```
   Live mode (the key is typed hidden, not saved anywhere):
   ```bash
   cd ~/Desktop/p08-cloud-network-blueprint/ais-relay
   read -rs "AISSTREAM_API_KEY?Paste your aisstream key: "; echo; export AISSTREAM_API_KEY
   python3 ais_relay.py
   ```
   If the log shows `CERTIFICATE_VERIFY_FAILED`, your python.org Python needs its certificates installed once:
   ```bash
   open "/Applications/Python 3.14/Install Certificates.command"
   ```

3. **Restart the website** (the dev proxy config changed): press Control + C in the `npm run dev` window, then
   ```bash
   P08_API=http://127.0.0.1:5050 npm run dev
   ```
4. Open http://localhost:3000 and scroll to **05 · Live data**. Check http://localhost:3000/api/ais for the raw JSON.

---

## B. Deploy to AWS

### 1. Let the gatehouse read its own packages (IAM, least privilege)
IAM → Roles → **p08-web-role** → Add permissions → Create inline policy → JSON → paste
`infra/iam/web-role-ops-read.json` → name it **p08-web-ops-read** → Create.

It allows `s3:GetObject` on `p08-config-kotankartaran/ops/*` only. The web server still cannot read `app/*`, write anything, or touch other AWS services.

### 2. Package on your Mac
```bash
cd ~/Desktop/p08-cloud-network-blueprint
tar -czf p08-ais.tar.gz ais-relay
bash web/scripts/package-site.sh
```

### 3. Upload
S3 → **p08-config-kotankartaran** → Create folder **ops** → open it → Upload **p08-ais.tar.gz** and **p08-site.tar.gz**.

### 4. Install on p08-web
EC2 → Instances → **p08-web** → Connect → **EC2 Instance Connect Endpoint** → Connect. Then:
```bash
cd /tmp && aws s3 cp s3://p08-config-kotankartaran/ops/p08-ais.tar.gz . --region ap-southeast-2 && tar xzf p08-ais.tar.gz && sudo bash ais-relay/install.sh
```
When asked, paste your key (input is hidden) and press Enter. Press Enter alone for demo mode.
It should end with `Relay OK - aisstream.io - connected: True`.

### 5. Deploy the new website (no more long presigned links)
```bash
aws s3 cp s3://p08-config-kotankartaran/ops/p08-site.tar.gz /tmp/ --region ap-southeast-2 && sudo p08-deploy-site file:///tmp/p08-site.tar.gz
```

### 6. Check
- `http://3.25.65.121/api/ais`: JSON with `"source": "aisstream.io"` and a list of ships
- `http://3.25.65.121`: scroll to **Real ships, right now**; the badge should say **LIVE · AIS**

---

## Everyday commands (on p08-web)

| Task | Command |
|---|---|
| Change or set the key | `sudo p08-ais-key` |
| Relay status / logs | `systemctl status p08-ais` · `journalctl -u p08-ais -n 50` |
| Restart | `sudo systemctl restart p08-ais` |
| Undo the Nginx change | `sudo ls /etc/nginx/nginx.conf.before-gatehouse-*` then copy that file back to `/etc/nginx/nginx.conf` and `sudo systemctl reload nginx` |
| AIS coverage per port (on your Mac) | `python3 ais_relay.py --coverage-test 10` |

## Security notes (for the report)

- The key lives in `/etc/p08/ais.env`, readable by root only; it never reaches the browser.
- The relay listens on 127.0.0.1 only; browsers reach it through Nginx (`GET` only, rate-limited).
- It runs as an unprivileged `p08ais` user under systemd sandboxing (read-only system, no new privileges, 128 MB memory cap).
- It uses the web tier's existing outbound HTTPS (443) rule. **No change to the private tier**: no NAT, no route out.
- AIS free feeds are best-effort; positions are smoothed in the browser from speed and course between updates.
