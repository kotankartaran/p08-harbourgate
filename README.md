# Project 08 · Cloud Network Architecture & Security-Group Blueprint

A two-tier application on AWS that **proves its own network security, live**.

- **Web tier** (`p08-web`, public subnet): Nginx serves a Next.js console and forwards `/api/*` to the app tier. It is the only thing the internet can reach, on port 80.
- **App tier** (`p08-app`, private subnet): a Python API that runs nine security checks *on itself* and reads the real AWS configuration from S3 through a gateway endpoint. It has no public IP and no route to the internet.
- **Zero-NAT design**: no NAT Gateway; S3 is reached through a free gateway endpoint; admins use the EC2 Instance Connect Endpoint instead of public SSH.

Region: **ap-southeast-2 (Sydney)**, the region assigned to our project account. The design is region-independent.

---

## What is in this folder

```
p08-cloud-network-blueprint/
├── web/                     Next.js console (static export, light/dark theme)
│   ├── app/                 Pages: / (overview), /console, /config, /evidence, /team
│   ├── components/site/     Our components (simulation, console, config viewer, evidence…)
│   ├── components/ui/       Aceternity UI components (installed by script, see below)
│   ├── lib/project.ts       ALL names, IDs, rules and text: the one file to edit
│   ├── public/evidence/     Files offered for download on the Evidence page
│   └── scripts/             add-ui-components.sh, package-site.sh
├── app-tier/
│   ├── app.py               Private API: 9 live checks, history (SQLite), AWS export reader
│   └── config.json          Bucket name, region, expected role, allowed ports
├── infra/
│   ├── nginx/nginx.conf     Hardened Nginx config (headers, rate limits, method allowlist)
│   ├── user-data/web.sh     EC2 user data for p08-web
│   ├── user-data/app.sh     EC2 user data for p08-app
│   ├── systemd/             p08-app.service (sandboxed service)
│   ├── iam/                 Trust policy, role policies, bucket policy, team group policy
│   └── scripts/export-snapshot.sh   CloudShell script: publishes the live AWS config
├── tests/run-tests.sh       Outside-in tests from a laptop (writes JSON for the Evidence page)
└── docs/                    Project plan and website design plan (PDF)
```

## The website

| Page | What it shows |
| --- | --- |
| **Overview** | Hero with live status of the private tier, security scoreboard, four layers of control, and an animated **network simulation** of 8 scenarios (allowed traffic vs attacks blocked at the exact layer). Scenarios confirmed by the latest live run are marked LIVE · VERIFIED. |
| **Console** | **Run checks**: the private server tests itself (9 checks, PASS/FAIL with evidence), a terminal replay of the run, run history, and **Test from your browser**: the visitor's own browser tries closed ports and fails. |
| **Configuration** | Resources, security group rules and IAM policies read from the AWS export in S3. Falls back to clearly labelled design values if the export is missing. |
| **Evidence** | Traffic rules, STRIDE threat model, laptop test results, NAT vs zero-NAT cost calculator, the site's own security headers, downloads. |
| **Team** | Who built what. |

Theme switch (sun/moon, top right) changes between **light and dark**; the default is dark and the choice is remembered.

### The nine live checks (`app-tier/app.py`)

| # | Check | PASS when | Proves |
| --- | --- | --- | --- |
| 1 | Reached only through the web tier | Request source is in `10.0.1.0/24` | `p08-sg-app` admits only the web tier |
| 2 | No public IP | Metadata `public-ipv4` returns 404 | Private subnet, auto-assign off |
| 3 | No internet (by IP) | TCP to `1.1.1.1:443` times out | Zero-NAT route table |
| 4 | No internet (by name) | `example.com` resolves but TCP 443 times out | DNS works, egress blocked |
| 5 | IMDSv2 required | Metadata without token returns 401 | Credential-theft protection |
| 6 | Correct IAM role | Attached role is `p08-app-role` | Instance profile attached |
| 7 | S3 read via endpoint | `get-object app/config.json` succeeds | Endpoint + read permission |
| 8 | S3 write denied | `put-object` returns AccessDenied | Least privilege |
| 9 | Only expected ports | Non-loopback listeners are only 22 and 5000 | No stray services |

A check that cannot run (for example off AWS) reports **FAIL** with the reason. Nothing is hidden.

---

## 1. Run it on your laptop

Needs Node.js 20+ and Python 3.

```bash
cd web
npm install
bash scripts/add-ui-components.sh        # or: cp ~/Desktop/p08-site/components/ui/*.tsx components/ui/
npm run dev                              # http://localhost:3000
```

To see the Console working locally, start the app tier in a second terminal:

```bash
cd app-tier
P08_DB_PATH=./checks.db python3 app.py   # listens on :5000; npm run dev proxies /api to it
```

Most checks will show FAIL on a laptop (no instance metadata, internet is reachable). That is the honest result: they pass only inside the private subnet on AWS.

## 2. Deploy on AWS

These steps match the phases in `docs/Project-Plan-2-Day.pdf`. Replace `BUCKET_NAME` and `VPCE_ID` in the JSON files with your values.

1. **Network** (Phases 1–2): VPC `10.0.0.0/16`, subnets `10.0.1.0/24` (public) and `10.0.2.0/24` (private), Internet Gateway, route tables `p08-rt-public` (with `0.0.0.0/0 → igw`) and `p08-rt-private` (local only).
2. **S3** (Phase 3): create the bucket, set `bucket` in `app-tier/config.json`, upload `app-tier/app.py` and `app-tier/config.json` to `s3://<bucket>/app/`. Create the **S3 gateway endpoint** on `p08-rt-private`.
3. **Security groups** (Phase 4): `p08-sg-web`, `p08-sg-app`, `p08-sg-eice` as in the plan. Remove the default allow-all outbound rules.
4. **IAM** (Phase 5): create `p08-app-role` and `p08-web-role` with `infra/iam/ec2-trust-policy.json` and the matching role policy. Apply `infra/iam/bucket-policy.json` to the bucket **after** uploading files.
5. **App server first** (Phase 6): launch `p08-app` (Amazon Linux 2023, t3.micro, private subnet, `p08-sg-app`, `p08-app-role`, **IMDSv2 required**, encrypted volume) with `infra/user-data/app.sh` as user data. Copy its **private IP**.
6. **Web server**: in `infra/user-data/web.sh` set `APP_PRIVATE_IP` to that IP, then launch `p08-web` (public subnet, `p08-sg-web`, `p08-web-role`, IMDSv2 required) with it as user data. Its public IP now shows the placeholder page.
7. **Instance Connect Endpoint** (Phase 7) in the private subnet with `p08-sg-eice`.
8. **Deploy the website**:
   ```bash
   bash web/scripts/package-site.sh      # creates p08-site.tar.gz
   ```
   Upload `p08-site.tar.gz` where the web server can download it (for example a GitHub Release asset), connect to `p08-web` with EC2 Instance Connect and run:
   ```bash
   sudo p08-deploy-site https://github.com/<you>/<repo>/releases/download/v1/p08-site.tar.gz
   ```
9. **Publish the live configuration**: open **CloudShell** in Sydney, upload `infra/scripts/export-snapshot.sh` and run:
   ```bash
   bash export-snapshot.sh <bucket-name>
   ```
   The Configuration page shows it within 5 minutes. The account ID is replaced with `ACCOUNT_ID` before upload.
10. **Test from outside** (from your laptop):
    ```bash
    bash tests/run-tests.sh <web-public-ip>
    cp tests/results/outside-in.json web/public/evidence/outside-in.json
    ```
    Rebuild and redeploy the site (step 8) so the Evidence page shows your real results.

If the app server's IP changes, run `sudo p08-set-app-ip 10.0.2.x` on the web server.

## 3. Before submitting

- [ ] `web/lib/project.ts`: real team names, the S3 endpoint ID, any IDs that changed
- [ ] Real laptop test results copied into `web/public/evidence/outside-in.json` (the shipped file is marked SAMPLE)
- [ ] Console: Run checks shows 9 / 9 PASS on AWS; take screenshots of every page in both themes
- [ ] Your final report PDF added to `web/public/evidence/` and linked in `components/site/evidence.tsx` if you want it downloadable
- [ ] **Cleanup after the demo**: terminate both instances, delete the Instance Connect and S3 endpoints, empty and delete the bucket, delete security groups, subnets, route tables, detach and delete the Internet Gateway, delete the VPC and IAM roles

## Security notes

- No secrets anywhere: instances use IAM roles; there are no access keys, passwords or tokens in this project.
- The app tier runs as an unprivileged `p08` user in a sandboxed systemd service that can only write to `/var/lib/p08`.
- All AWS CLI calls use fixed arguments; no request data reaches a shell.
- Nginx: version hidden, CSP and other security headers, rate limits (10 req/s on `/api`, 2/min on Run checks), GET-only except the one POST endpoint, 1 KB request bodies.
- CSP needs `'unsafe-inline'` for scripts and styles because the Next.js static export uses inline bootstrap code. This trade-off is stated openly.
- Not included (future work): HTTPS (needs a domain and certificate or a paid load balancer), login, multi-AZ, WAF.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Status light red on AWS | Wrong `APP_PRIVATE_IP` in Nginx (`sudo p08-set-app-ip`), app service down (`sudo systemctl status p08-app`), or `p08-sg-app` missing 5000 from `p08-sg-web` |
| Check 7 FAIL | Bucket name in `config.json`, missing gateway endpoint route, or bucket policy has the wrong `VPCE_ID` |
| Check 8 FAIL (write succeeded) | Role policy is too broad: it must allow only `s3:GetObject` on `app/*` |
| Check 5 FAIL | Instance metadata set to "optional": change to **V2 only** |
| Configuration page shows design values | Snapshot not uploaded yet: run `export-snapshot.sh` |
| Blank page after adding headers | CSP too strict for your build: compare with `infra/nginx/nginx.conf` |
| `next build` error about Cache Components | Keep `cacheComponents` and `partialPrefetching` off: they do not work with static export |
