<div align="center">

# 🏗️ HarbourGate

### Zero-Egress Customs Network on AWS

**Project 08 · Cloud Network Architecture & Basic Security-Group Configuration Blueprint**

A two-tier AWS network for a container port that **proves its own security live**, on a real-time
operations website: live ships, real attacks being blocked, and security checks that re-run by themselves.

`AWS VPC` · `EC2` · `IAM` · `S3 gateway endpoint` · `Nginx` · `Python (standard library)` · `Next.js 16` · `three.js`

Region **ap-southeast-2 (Sydney)** · Geethanjali College of Engineering and Technology · B.Tech Cyber Security

</div>

---

## Contents

1. [What it is](#what-it-is)
2. [Architecture](#architecture)
3. [The website](#the-website)
4. [Real-time features and data sources](#real-time-features-and-data-sources)
5. [The nine live security checks](#the-nine-live-security-checks)
6. [Run it on your laptop](#run-it-on-your-laptop)
7. [Deploy on AWS](#deploy-on-aws)
8. [Testing](#testing)
9. [Security design](#security-design)
10. [Project structure](#project-structure)
11. [Cost](#cost)
12. [Honest limits](#honest-limits)
13. [Team](#team)
14. [Credits and licences](#credits-and-licences)

---

## What it is

**Problem statement (Project 08):** design a network diagram with public/private boundaries, build an AWS VPC with
subnets and route tables (no NAT), write restrictive security groups, apply least-privilege IAM, document the
configuration and its cost, and validate it with tests.

**Our story:** the network is the customs zone of a container port, the fictional **Port of Meridian**.

| Port term | AWS resource | Role |
|---|---|---|
| Gatehouse (gate zone) | `p08-web`, public subnet `10.0.1.0/24` | The only server the internet can reach, on port 80 (Nginx) |
| Clearance engine (bonded zone) | `p08-app`, private subnet `10.0.2.0/24` | Python API; no public IP, **no route to the internet** |
| Checkpoint | `p08-sg-app` | Admits only the gatehouse, on port 5000 |
| Private road | S3 gateway endpoint | The bonded zone reads its manifests from S3 without the internet |
| Badge office | IAM roles | Each server can do only its own job |

**Zero-egress / zero-NAT:** there is no NAT Gateway. The private server reaches S3 through a free gateway endpoint,
and admins connect through the EC2 Instance Connect Endpoint instead of public SSH.

---

## Architecture

```mermaid
flowchart LR
    U([Visitor's browser]) -- "HTTP :80" --> W
    subgraph VPC["VPC 10.0.0.0/16 · ap-southeast-2"]
        subgraph PUB["Public subnet 10.0.1.0/24 (gate zone)"]
            W["p08-web<br/>Nginx + website<br/>+ gatehouse relay"]
        end
        subgraph PRIV["Private subnet 10.0.2.0/24 (bonded zone)"]
            A["p08-app<br/>Python API :5000<br/>9 checks · events · SSE"]
        end
        EP[("S3 gateway<br/>endpoint")]
        EICE["EC2 Instance<br/>Connect Endpoint"]
    end
    W -- ":5000 only (p08-sg-app)" --> A
    A -- "read app/*" --> EP --> S3[("S3 bucket<br/>p08-config")]
    W -- "HTTPS 443" --> EXT["Open data:<br/>Digitraffic · Open-Meteo<br/>(+ aisstream)"]
    W -- "TCP 5631, one IP" --> NO["Kystverket<br/>open AIS (Norway)"]
    ADM([Admin]) -. "IAM-authenticated" .-> EICE -.-> A
    A -. "no route out" .-x X((Internet))
```

| Resource | Setting |
|---|---|
| VPC | `10.0.0.0/16` |
| Subnets | public `10.0.1.0/24`, private `10.0.2.0/24` |
| Route tables | public: `0.0.0.0/0 → IGW`; private: **local only** + S3 prefix list → gateway endpoint |
| `p08-sg-web` | in: 80 from anywhere · out: 5000 to `p08-sg-app`, 443 to anywhere, 5631 to `153.44.253.27/32` |
| `p08-sg-app` | in: 5000 from `p08-sg-web`, 22 from `p08-sg-eice` · out: 443 to the S3 prefix list only |
| Instances | Amazon Linux 2023, t3.micro, **IMDSv2 required**, encrypted gp3 volumes |
| IAM | `p08-app-role`: `s3:GetObject` on `app/*` only · `p08-web-role`: `s3:GetObject` on `ops/*` only |

---

## The website

Next.js static site served by Nginx, with a light/dark theme and a procedural three.js harbour.

| Page | What it shows |
|---|---|
| **Harbour** `/` | Interactive 3D terminal: launch a smuggler and watch it get **BLOCKED** at the checkpoint (with sound); live gate board; a network simulation of 8 attack scenarios; **live ships** in four regions |
| **Control tower** `/console` | **Run inspection**: the private server tests itself (9 checks, PASS/FAIL with evidence), the compliance timeline, and a test that your own browser cannot reach closed ports |
| **Watch floor** `/live` | **Live threat feed** of real attacks on the server, **drift detection** timeline, and the live operations log |
| **India** `/india` | Live sea state and berthing advisory for 6 Indian ports, the India ship chart, and VesselFinder's live map of the coast |
| **Manifest** `/config` | Security groups, routes and IAM read from the real AWS export in S3 |
| **Inspection log** `/evidence` | STRIDE threat model, outside-in test results, NAT vs zero-NAT cost calculator, downloads |
| **Crew** `/team` | Who built what |

A ticker under the header streams live events on every page.

---

## Real-time features and data sources

| Feature | Real data source | Runs on |
|---|---|---|
| Live ships, port arrivals/departures (geofences), ETAs, tracks | **Norway:** Kystverket open AIS (raw NMEA over TCP, decoded in our relay) · **Finland/Gulf of Finland:** Digitraffic open AIS · **Sydney + India:** aisstream.io while a key works | Gatehouse relay on `p08-web` |
| Anomaly indicators: AIS gap, loitering, position jump, identity change, unusual MMSI | The same AIS feeds | Gatehouse relay |
| Sea conditions + berthing advisory (16 ports) | Open-Meteo marine and weather APIs | Gatehouse relay |
| Full Indian coastline map | VesselFinder embed | Visitor's browser, isolated `/embed/` page |
| Live threat feed | Nginx access log → UDP syslog on `127.0.0.1` | Gatehouse relay |
| Drift detection | The 9 checks, every 5 minutes | Private app |
| Live event stream | All of the above, stored on the private app | Server-Sent Events through Nginx |

> **Demo fallback.** aisstream.io stopped issuing keys and closes on 31 Dec 2026. Without a key, Sydney and India show
> **clearly labelled demo ships**. Norway and Finland also switch to labelled demo ships if their open feed can't be reached
> from the current network, and switch back to real ships by themselves as soon as it answers.

---

## The nine live security checks

`app-tier/app.py` runs these **on the private server itself**, on demand and every 5 minutes.

| # | Check | PASS when | Proves |
|---|---|---|---|
| 1 | Reached only through the web tier | Every caller is in `10.0.1.0/24` | `p08-sg-app` admits only the web tier |
| 2 | No public IP | Metadata `public-ipv4` returns 404 | Private subnet, auto-assign off |
| 3 | No internet (by IP) | TCP to `1.1.1.1:443` times out | Zero-NAT route table |
| 4 | No internet (by name) | `example.com` resolves, TCP 443 times out | DNS works, egress blocked |
| 5 | IMDSv2 required | Metadata without a token returns 401 | Credential-theft protection |
| 6 | Correct IAM role | Attached role is `p08-app-role` | Instance profile attached |
| 7 | S3 read via endpoint | `get-object app/config.json` succeeds | Endpoint + read permission |
| 8 | S3 write denied | `put-object` returns AccessDenied | Least privilege |
| 9 | Only expected ports | Non-loopback listeners are 22 and 5000 only | No stray services |

Off AWS (on a laptop) most checks show **FAIL**, which is the honest result: they can only pass inside the private subnet.

---

## Run it on your laptop

Needs **Node.js 20+** and **Python 3.9+** (no pip packages: the backend uses the standard library only).

```bash
# once
cd web && npm install && cd ..
```

Open three terminal windows:

```bash
# 1 · private app (port 5050, because macOS AirPlay uses 5000)
cd app-tier
P08_PORT=5050 P08_DB_PATH=./checks.db P08_INGEST_ALLOW=127.0.0.0/8 python3 app.py
```
```bash
# 2 · gatehouse relay (ships, sea conditions, threat feed)
cd ais-relay
P08_APP_URL=http://127.0.0.1:5050 python3 ais_relay.py
```
```bash
# 3 · website
cd web
P08_API=http://127.0.0.1:5050 npm run dev
```

Open **http://localhost:3000**. Relay status: http://localhost:3000/api/gate/health

- macOS `CERTIFICATE_VERIFY_FAILED` → run `open /Applications/Python\ 3*/Install\ Certificates.command` once.
- "Address already in use" → `lsof -ti tcp:5050,5100,3000 | xargs kill`

---

## Deploy on AWS

The full first-time build (VPC, subnets, endpoints, security groups, IAM, instances) is in `docs/Project-Plan-2-Day.pdf`
and the user-data scripts in `infra/user-data/`. To deploy or update the application:

| Step | Where | Command |
|---|---|---|
| Package | laptop | `tar -czf p08-ais.tar.gz ais-relay && bash web/scripts/package-site.sh` |
| Upload | S3 console | `app/` ← `app.py`, `config.json`, `update-app.sh` · `ops/` ← `p08-ais.tar.gz`, `p08-site.tar.gz` |
| Update the app | `p08-app` (Instance Connect Endpoint) | `aws s3 cp s3://p08-config-kotankartaran/app/update-app.sh /tmp/ --region ap-southeast-2 && sudo bash /tmp/update-app.sh` |
| Install the gatehouse | `p08-web` | `cd /tmp && aws s3 cp s3://p08-config-kotankartaran/ops/p08-ais.tar.gz . --region ap-southeast-2 && tar xzf p08-ais.tar.gz && sudo bash ais-relay/install.sh` |
| Deploy the site | `p08-web` | `aws s3 cp s3://p08-config-kotankartaran/ops/p08-site.tar.gz /tmp/ --region ap-southeast-2 && sudo p08-deploy-site file:///tmp/p08-site.tar.gz` |

Step-by-step with screenshots-level detail, rollback and a demo script: **[DEPLOY-REALTIME.md](DEPLOY-REALTIME.md)**.
Every installer tests its change and rolls back by itself if it fails. Stop both instances (**Stop**, not Terminate) after use.

---

## Testing

| Test | How |
|---|---|
| 9 inside-out checks | Control tower → **Run inspection** (also automatic every 5 min) |
| 12 outside-in tests | `bash tests/run-tests.sh <web-public-ip>` from a laptop: closed ports time out, method/rate limits, security headers, ingest blocked, live stream served |
| Browser reachability | Control tower → your own browser tries ports 5000/3306/8080 and fails |
| Threat feed | Open `http://<ip>/.env` and watch it appear, blocked, on the Watch floor |

---

## Security design

- **No secrets in the repository.** Servers use IAM roles; the optional aisstream key lives in `/etc/p08/ais.env` (root only).
- **Private tier has no way out:** no NAT, no internet route, outbound only to the S3 prefix list.
- **Event ingest** (`POST /events/ingest`) is accepted only from the web subnet, only from the gatehouse, and never through
  Nginx (Nginx marks proxied requests). From the internet it returns **403**.
- **Nginx hardening:** version hidden, CSP and security headers, rate limits (10 req/s API, 2/min Run inspection,
  4 live streams per visitor), GET-only except one POST, 1 KB request bodies.
- **Third-party map** isolated on `/embed/` with its own narrow Content-Security-Policy.
- **Threat feed** masks attacker IPs (`45.142.xx.xx`) before anything is shown.
- **Services** run as unprivileged users under systemd sandboxing (read-only system, no new privileges, memory caps).
- **AWS CLI calls** use fixed arguments only; no request data ever reaches a shell.

---

## Project structure

```
p08-cloud-network-blueprint/
├── app-tier/            Private API: 9 checks (+ every 5 min), live events (SQLite + SSE), AWS export reader
│   ├── app.py
│   ├── config.json
│   └── update-app.sh    Safe updater with automatic rollback
├── ais-relay/           Gatehouse relay (web server only): AIS (NMEA decoder, Digitraffic, aisstream),
│   ├── ais_relay.py     geofences, ETAs, anomaly rules, Open-Meteo, threat feed, event push
│   ├── install.sh       Installer: systemd service, Nginx config with test + rollback
│   └── nginx.conf.template
├── infra/
│   ├── nginx/           Hardened Nginx config
│   ├── user-data/       EC2 user data for both servers
│   ├── systemd/         Sandboxed app service
│   ├── iam/             Trust policy, role policies, bucket policy
│   └── scripts/         export-snapshot.sh (publishes the live AWS config to S3)
├── web/                 Next.js 16 site (static export)
│   ├── app/             Pages: / · /console · /live · /india · /config · /evidence · /team
│   ├── components/site/ Our components (3D harbour, charts, threat feed, compliance, …)
│   ├── components/ui/   Aceternity UI components
│   ├── lib/             project.ts (all names and text), live.ts, regions.ts, coastline data
│   └── public/          sfx, evidence files, /embed map page
├── tests/run-tests.sh   Outside-in tests
├── docs/                Project plan, website design plan, progress report (PDF)
├── DEPLOY-REALTIME.md   Deploy and demo guide
└── README.md
```

---

## Cost

About **US$25/month** if both t3.micro instances run all month (compute, EBS, public IPv4, the Instance Connect
Endpoint is free). A NAT Gateway would add about **US$33+/month**, which the zero-NAT design avoids. The real-time
features add no AWS services; the scheduled checks cost under one US cent a month in S3 requests.
Stop the instances when not demonstrating.

---

## Honest limits

- Free AIS depends on coastal receivers; Indian ports have few. A production system would buy satellite AIS.
- Anomaly indicators are prompts for a human, **never proof**. Berthing thresholds are demo values.
- The threat feed sees only port 80; other ports are dropped by the security group before any software sees them.
- No HTTPS (needs a domain and certificate or a paid load balancer), no login, single AZ. Listed as future work.
- **Port of Meridian is fictional. The AWS network is real.**

---

## Team

| Member | Role | Port role |
|---|---|---|
| Kakumanu Harshith Subrahmanayam | Network lead | Harbour engineer |
| Kotankar Taran | Compute & SG lead | Checkpoint commander |
| Ratan Sagar | IAM lead | Badge office chief |
| Gutala Ashwitha | Test lead | Chief inspector |
| Ayyavaru Haripriya | Docs & website lead | Harbour records officer |

---

## Credits and licences

- AIS (Norway): Norwegian Coastal Administration (Kystverket), open data under the **NLOD** licence
- AIS (Finland): Fintraffic / Digitraffic, **CC BY 4.0**
- Sea and weather: **Open-Meteo**, CC BY 4.0
- Live map: **VesselFinder** embed
- Coastlines: geo-maps `countries-land-1km` (OpenStreetMap contributors, **ODbL**; Natural Earth)
- UI components: Aceternity UI · Icons: Tabler Icons
- The "Seize the ship" sound clip belongs to its original source and is used only in this private college project.

*College project for demonstration and learning. Not for navigation or real customs decisions.*
