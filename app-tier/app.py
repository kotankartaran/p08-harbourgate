#!/usr/bin/env python3
"""
Project 08 - private app tier API (port 5000).

Runs on p08-app in the private subnet. Python standard library only: the
private subnet has no internet access, so `pip install` is impossible by design.
The AWS CLI (pre-installed on Amazon Linux 2023) is used for S3, with fixed
arguments only - no user input ever reaches a command.

Nginx on the web tier forwards /api/<path> to http://<this-server>:5000/<path>.

Endpoints
  GET  /health          plain "ok"
  GET  /status          instance id, AZ, private IP
  POST /checks/run      run the 9 live security checks (one run at a time)
  GET  /checks/latest   results of the most recent run
  GET  /checks/history  last 20 runs (time, passed, failed)
  GET  /config          the AWS export (network-snapshot.json) read from S3
  GET  /compliance      continuous-compliance summary (checks run every 5 min)
  GET  /events          recent live events (?after=<id>&kind=<kind>&limit=<n>)
  GET  /events/stream   the same events pushed live (Server-Sent Events)
  POST /events/ingest   events from the gatehouse on the web server (never via Nginx)

The 9 checks also run on their own every 5 minutes ("drift detection"): if a
security group or role is ever loosened, the next run fails and the website
shows a red alert within minutes.
"""

from __future__ import annotations

import ipaddress
import json
import os
import socket
import sqlite3
import subprocess
import threading
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def load_config() -> dict:
    defaults = {
        "service_name": "p08-app",
        "region": "ap-southeast-2",
        "bucket": "",
        "app_prefix": "app/",
        "snapshot_key": "app/network-snapshot.json",
        "web_subnet_cidr": "10.0.1.0/24",
        "expected_role": "p08-app-role",
        "allowed_ports": [22, 5000],
        "port": 5000,
        "db_path": "/var/lib/p08/checks.db",
        "schedule_s": 300,
        "ingest_allow": [],
    }
    try:
        with open(os.path.join(BASE_DIR, "config.json"), encoding="utf-8") as f:
            defaults.update(json.load(f))
    except (OSError, ValueError):
        pass
    # Environment overrides (handy for local testing)
    for key in ("bucket", "region", "db_path"):
        env = os.environ.get(f"P08_{key.upper()}")
        if env:
            defaults[key] = env
    if os.environ.get("P08_SCHEDULE_S"):
        defaults["schedule_s"] = int(os.environ["P08_SCHEDULE_S"])
    if os.environ.get("P08_INGEST_ALLOW"):  # local testing only, e.g. 127.0.0.0/8
        defaults["ingest_allow"] = [c.strip() for c in os.environ["P08_INGEST_ALLOW"].split(",") if c.strip()]
    if not defaults["ingest_allow"]:
        defaults["ingest_allow"] = [defaults["web_subnet_cidr"]]
    return defaults


CFG = load_config()
IMDS = "http://169.254.169.254/latest"
RUN_LOCK = threading.Lock()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# --------------------------------------------------------------------------
# Instance metadata (IMDSv2)
# --------------------------------------------------------------------------

def imds_token(timeout: float = 2.0) -> str | None:
    req = urllib.request.Request(
        f"{IMDS}/api/token", method="PUT", headers={"X-aws-ec2-metadata-token-ttl-seconds": "300"}
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read().decode()
    except (urllib.error.URLError, OSError):
        return None


def imds_get(path: str, token: str | None, timeout: float = 2.0) -> tuple[int, str]:
    """Returns (http_status, body). Status 0 means metadata service unreachable."""
    headers = {"X-aws-ec2-metadata-token": token} if token else {}
    req = urllib.request.Request(f"{IMDS}/meta-data/{path}", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, ""
    except (urllib.error.URLError, OSError):
        return 0, ""


_identity_cache: dict = {}


def identity() -> dict:
    if _identity_cache:
        return _identity_cache
    tok = imds_token(timeout=1.0)
    out = {"instance_id": "unknown", "az": "unknown", "private_ip": "unknown"}
    if tok is not None:
        for key, path in (("instance_id", "instance-id"), ("az", "placement/availability-zone"), ("private_ip", "local-ipv4")):
            status, body = imds_get(path, tok)
            out[key] = body if status == 200 else "unknown"
    if out["private_ip"] == "unknown":
        try:
            out["private_ip"] = socket.gethostbyname(socket.gethostname())
        except OSError:
            pass
    if out["instance_id"] != "unknown":
        _identity_cache.update(out)
    return out


# --------------------------------------------------------------------------
# AWS CLI helper (fixed argument lists only)
# --------------------------------------------------------------------------

def aws(args: list[str], timeout: int = 20) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["aws", *args, "--region", CFG["region"], "--no-cli-pager"],
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def short(text: str, limit: int = 160) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


# --------------------------------------------------------------------------
# The nine checks. Each returns (passed: bool, evidence: str).
# --------------------------------------------------------------------------

RECENT_CLIENTS: dict[str, float] = {}


def note_client(ip: str) -> None:
    RECENT_CLIENTS[ip] = time.time()
    if len(RECENT_CLIENTS) > 500:
        cutoff = time.time() - 3600
        for k in [k for k, v in RECENT_CLIENTS.items() if v < cutoff]:
            RECENT_CLIENTS.pop(k, None)


def check_reached_via_web_recent() -> tuple[bool, str]:
    """Scheduled runs have no caller, so check every source that connected in the last 15 minutes."""
    net = ipaddress.ip_network(CFG["web_subnet_cidr"])
    cutoff = time.time() - 900
    sources = sorted(ip for ip, t in list(RECENT_CLIENTS.items()) if t >= cutoff and not ip.startswith("127."))
    if not sources:
        return False, "no inbound connections in the last 15 min to verify"
    outside = []
    for ip in sources:
        try:
            if ipaddress.ip_address(ip) not in net:
                outside.append(ip)
        except ValueError:
            outside.append(ip)
    if outside:
        return False, f"connections from outside the web subnet: {', '.join(outside[:3])}"
    return True, f"all {len(sources)} source(s) in the last 15 min are in {net}: {', '.join(sources[:3])}"


def check_reached_via_web(client_ip: str) -> tuple[bool, str]:
    net = ipaddress.ip_network(CFG["web_subnet_cidr"])
    try:
        inside = ipaddress.ip_address(client_ip) in net
    except ValueError:
        inside = False
    return inside, f"request came from {client_ip}; web subnet is {net}"


def check_no_public_ip() -> tuple[bool, str]:
    tok = imds_token()
    if tok is None:
        return False, "instance metadata unreachable (not running on EC2?)"
    status, body = imds_get("public-ipv4", tok)
    if status == 404:
        return True, "metadata public-ipv4 returned 404: no public address"
    if status == 200:
        return False, f"instance HAS a public IP: {body}"
    return False, f"unexpected metadata status {status}"


def tcp_attempt(host: str, port: int, timeout: float = 3.0) -> tuple[bool, str]:
    """True if a TCP connection was established."""
    start = time.monotonic()
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True, f"connected in {int((time.monotonic() - start) * 1000)} ms"
    except socket.timeout:
        return False, f"timed out after {timeout:.0f} s"
    except OSError as e:
        return False, f"failed: {e.strerror or e}"


def check_no_internet_ip() -> tuple[bool, str]:
    ok, detail = tcp_attempt("1.1.1.1", 443)
    return (not ok), f"TCP 1.1.1.1:443 {detail}"


def check_no_internet_dns() -> tuple[bool, str]:
    try:
        addr = socket.getaddrinfo("example.com", 443, proto=socket.IPPROTO_TCP)[0][4][0]
        dns = f"example.com resolved to {addr}"
    except OSError:
        return False, "example.com did not resolve, so egress by name could not be tested (VPC DNS should work)"
    ok, detail = tcp_attempt(addr, 443)
    return (not ok), f"{dns}; TCP 443 {detail}"


def check_imdsv2_required() -> tuple[bool, str]:
    status, _ = imds_get("instance-id", token=None)
    if status == 401:
        return True, "metadata request without a token returned 401 Unauthorized"
    if status == 200:
        return False, "metadata answered WITHOUT a token: IMDSv1 is still enabled"
    if status == 0:
        return False, "instance metadata unreachable (not running on EC2?)"
    return False, f"unexpected status {status}"


def check_iam_role() -> tuple[bool, str]:
    tok = imds_token()
    if tok is None:
        return False, "instance metadata unreachable (not running on EC2?)"
    status, body = imds_get("iam/security-credentials/", tok)
    if status != 200 or not body.strip():
        return False, "no IAM role attached to this instance"
    role = body.strip().splitlines()[0]
    return role == CFG["expected_role"], f"attached role: {role}; expected {CFG['expected_role']}"


def check_s3_read() -> tuple[bool, str]:
    if not CFG["bucket"]:
        return False, "bucket not set in config.json"
    key = f"{CFG['app_prefix']}config.json"
    try:
        r = aws(["s3api", "get-object", "--bucket", CFG["bucket"], "--key", key, "/tmp/p08-read-check.json"])
    except (FileNotFoundError, subprocess.TimeoutExpired) as e:
        return False, f"aws cli failed: {e}"
    if r.returncode == 0:
        return True, f"downloaded s3://{CFG['bucket']}/{key} through the gateway endpoint"
    return False, short(r.stderr or "read failed")


def check_s3_write_denied() -> tuple[bool, str]:
    if not CFG["bucket"]:
        return False, "bucket not set in config.json"
    key = f"{CFG['app_prefix']}write-test-{uuid.uuid4().hex[:8]}.txt"
    try:
        r = aws(["s3api", "put-object", "--bucket", CFG["bucket"], "--key", key, "--body", "/etc/hostname"])
    except (FileNotFoundError, subprocess.TimeoutExpired) as e:
        return False, f"aws cli failed: {e}"
    if r.returncode == 0:
        return False, f"WRITE SUCCEEDED to s3://{CFG['bucket']}/{key}: role is not read-only"
    if "AccessDenied" in r.stderr:
        return True, "PutObject returned AccessDenied"
    return False, "write failed for another reason: " + short(r.stderr)


def _is_loopback(addr_hex: str, v6: bool) -> bool:
    """/proc/net/tcp stores addresses as little-endian hex."""
    if not v6:
        return addr_hex.endswith("7F")  # 127.x.x.x
    if addr_hex == "00000000000000000000000001000000":  # ::1
        return True
    return addr_hex.startswith("0000000000000000FFFF0000") and addr_hex.endswith("7F")  # ::ffff:127.x


def listening_tcp_ports() -> set[int]:
    ports: set[int] = set()
    for path, v6 in (("/proc/net/tcp", False), ("/proc/net/tcp6", True)):
        try:
            with open(path, encoding="ascii") as f:
                next(f)
                for line in f:
                    parts = line.split()
                    addr_hex, port_hex = parts[1].split(":")
                    if parts[3] == "0A" and not _is_loopback(addr_hex, v6):  # 0A = LISTEN
                        ports.add(int(port_hex, 16))
        except OSError:
            continue
    return ports


def check_listening_ports() -> tuple[bool, str]:
    ports = listening_tcp_ports()
    if not ports:
        return False, "could not read listening ports (/proc/net/tcp)"
    allowed = set(CFG["allowed_ports"])
    extra = sorted(ports - allowed)
    listing = ", ".join(str(p) for p in sorted(ports))
    if extra:
        return False, f"listening on {listing}; unexpected: {', '.join(map(str, extra))}"
    return True, f"listening on {listing} only (loopback ignored)"


CHECKS = [
    ("reached_via_web", "Reached only through the web tier", "p08-sg-app admits only the web tier", None),
    ("no_public_ip", "No public IP on the app server", "Private subnet, auto-assign public IP off", check_no_public_ip),
    ("no_internet_ip", "No internet access (by IP)", "Zero-NAT route table blocks egress", check_no_internet_ip),
    ("no_internet_dns", "No internet access (by name)", "DNS works, egress still blocked", check_no_internet_dns),
    ("imdsv2_required", "IMDSv2 required", "Metadata credential theft protection", check_imdsv2_required),
    ("iam_role", "Correct IAM role attached", "Instance profile is p08-app-role", check_iam_role),
    ("s3_read", "S3 read through the gateway endpoint", "Endpoint and read permission work", check_s3_read),
    ("s3_write_denied", "S3 write denied (least privilege)", "Role is read-only", check_s3_write_denied),
    ("listening_ports", "Only expected ports listening", "No stray services", check_listening_ports),
]


def run_checks(client_ip: str | None, source: str = "manual") -> dict:
    """client_ip is None for scheduled runs."""
    started = now_iso()

    def one(item):
        cid, name, proves, fn = item
        t0 = time.monotonic()
        try:
            if fn is None:
                passed, evidence = check_reached_via_web_recent() if client_ip is None else check_reached_via_web(client_ip)
            else:
                passed, evidence = fn()
        except Exception as e:  # a crashing check is a FAIL, never hidden
            passed, evidence = False, f"check error: {e}"
        return {
            "id": cid,
            "name": name,
            "status": "PASS" if passed else "FAIL",
            "evidence": evidence,
            "proves": proves,
            "ms": int((time.monotonic() - t0) * 1000),
        }

    with ThreadPoolExecutor(max_workers=len(CHECKS)) as pool:
        results = list(pool.map(one, CHECKS))

    passed = sum(r["status"] == "PASS" for r in results)
    run = {
        "run_id": uuid.uuid4().hex[:8],
        "started": started,
        "finished": now_iso(),
        "passed": passed,
        "failed": len(results) - passed,
        "source": source,
        "results": results,
    }
    prev = latest_run()
    save_run(run)
    compliance_event(run, prev)
    return run


def compliance_event(run: dict, prev: dict | None) -> None:
    failed = [r["name"] for r in run["results"] if r["status"] == "FAIL"]
    total = run["passed"] + run["failed"]
    was_ok = prev is not None and prev.get("failed", 1) == 0
    label = "Scheduled" if run["source"] == "scheduled" else "Manual"
    if not failed:
        title = f"{label} compliance run: {run['passed']}/{total} passed"
        if prev is not None and not was_ok:
            title = f"Compliance restored: {run['passed']}/{total} passed"
        add_event({"kind": "compliance", "severity": "info", "title": title, "detail": f"run {run['run_id']}",
                   "data": {"run_id": run["run_id"], "passed": run["passed"], "failed": 0, "source": run["source"]}})
    else:
        title = ("DRIFT DETECTED: " if was_ok else "Compliance failing: ") + f"{len(failed)} of {total} checks failed"
        add_event({"kind": "alert", "severity": "high", "title": title, "detail": "; ".join(failed)[:300],
                   "data": {"run_id": run["run_id"], "passed": run["passed"], "failed": run["failed"], "source": run["source"], "checks": failed}})


# --------------------------------------------------------------------------
# History (SQLite)
# --------------------------------------------------------------------------

def db_path() -> str:
    path = CFG["db_path"]
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "a"):
            pass
        return path
    except OSError:
        return os.path.join(BASE_DIR, "checks.db")  # local fallback


DB = db_path()


_SCHEMA_READY = threading.Event()


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB, timeout=10)
    if not _SCHEMA_READY.is_set():
        conn.execute("CREATE TABLE IF NOT EXISTS runs (run_id TEXT PRIMARY KEY, time TEXT, passed INT, failed INT, body TEXT)")
        cols = {r[1] for r in conn.execute("PRAGMA table_info(runs)")}
        if "source" not in cols:  # upgrade yesterday's table in place
            conn.execute("ALTER TABLE runs ADD COLUMN source TEXT DEFAULT 'manual'")
        conn.execute(
            "CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT UNIQUE, ts REAL, kind TEXT, "
            "severity TEXT, region TEXT, port TEXT, mmsi INTEGER, title TEXT, detail TEXT, data TEXT, demo INT, origin TEXT)"
        )
        conn.execute("CREATE INDEX IF NOT EXISTS events_kind ON events (kind, id)")
        conn.commit()
        _SCHEMA_READY.set()
    return conn


def save_run(run: dict) -> None:
    with db() as conn:
        conn.execute(
            "INSERT INTO runs (run_id, time, passed, failed, body, source) VALUES (?, ?, ?, ?, ?, ?)",
            (run["run_id"], run["started"], run["passed"], run["failed"], json.dumps(run), run.get("source", "manual")),
        )
        # keep one week of 5-minute runs
        conn.execute("DELETE FROM runs WHERE run_id NOT IN (SELECT run_id FROM runs ORDER BY time DESC LIMIT 2100)")


def latest_run() -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT body FROM runs ORDER BY time DESC LIMIT 1").fetchone()
    return json.loads(row[0]) if row else None


def history() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT run_id, time, passed, failed, source FROM runs ORDER BY time DESC LIMIT 20").fetchall()
    return [{"run_id": r[0], "time": r[1], "passed": r[2], "failed": r[3], "source": r[4] or "manual"} for r in rows]


def compliance_summary() -> dict:
    since = datetime.fromtimestamp(time.time() - 86400, timezone.utc).isoformat(timespec="seconds")
    with db() as conn:
        rows = conn.execute("SELECT run_id, time, passed, failed, source FROM runs WHERE time >= ? ORDER BY time DESC", (since,)).fetchall()
        last_fail = conn.execute("SELECT time, body FROM runs WHERE failed > 0 ORDER BY time DESC LIMIT 1").fetchone()
        last_ok = conn.execute("SELECT time FROM runs WHERE failed = 0 ORDER BY time DESC LIMIT 1").fetchone()
    streak, streak_since = 0, None
    for r in rows:
        if r[3] != 0:
            break
        streak, streak_since = streak + 1, r[1]
    failure = None
    if last_fail:
        try:
            body = json.loads(last_fail[1])
            failure = {"time": last_fail[0], "checks": [x["name"] for x in body["results"] if x["status"] == "FAIL"]}
        except (ValueError, KeyError):
            failure = {"time": last_fail[0], "checks": []}
    current = None if not rows else ("pass" if rows[0][3] == 0 else "fail")
    return {
        "interval_s": CFG["schedule_s"],
        "window_hours": 24,
        "runs_24h": len(rows),
        "passed_24h": sum(1 for r in rows if r[3] == 0),
        "scheduled_24h": sum(1 for r in rows if (r[4] or "manual") == "scheduled"),
        "current": current,
        "last_run": None if not rows else {"run_id": rows[0][0], "time": rows[0][1], "passed": rows[0][2], "failed": rows[0][3], "source": rows[0][4] or "manual"},
        "streak_runs": streak,
        "streak_since": streak_since,
        "last_pass": last_ok[0] if last_ok else None,
        "last_failure": failure,
        "series": [{"time": r[1], "passed": r[2], "failed": r[3], "source": r[4] or "manual"} for r in reversed(rows[:96])],
        "next_run_in_s": max(0, int(SCHEDULE["next"] - time.time())) if SCHEDULE["next"] else None,
    }


# --------------------------------------------------------------------------
# Live events (store + Server-Sent Events)
# --------------------------------------------------------------------------

EV_COND = threading.Condition()
EV_LAST = [0]
SSE_CLIENTS = [0]
SSE_MAX = 40
KINDS = {"arrival", "departure", "anomaly", "resume", "threat", "sea", "coverage", "system", "compliance", "alert"}
SEVERITIES = {"info", "low", "medium", "high"}
REGIONS_OK = {"sydney", "india", "norway", "baltic"}


def _clip(v, n: int):
    return None if v is None else str(v)[:n]


def add_event(ev: dict, origin: str = "app") -> int | None:
    """Store one event; returns its id (None if it was a duplicate or invalid)."""
    kind = ev.get("kind")
    if kind not in KINDS:
        return None
    ts = ev.get("ts")
    try:
        ts = float(ts)
        if abs(ts - time.time()) > 86400:
            ts = time.time()
    except (TypeError, ValueError):
        ts = time.time()
    data = ev.get("data") if isinstance(ev.get("data"), dict) else {}
    data_json = json.dumps(data)[:2000]
    try:
        mmsi = int(ev["mmsi"]) if ev.get("mmsi") is not None else None
    except (TypeError, ValueError):
        mmsi = None
    row = (
        _clip(ev.get("uid") or uuid.uuid4().hex[:16], 32), ts, kind,
        ev.get("severity") if ev.get("severity") in SEVERITIES else "info",
        ev.get("region") if ev.get("region") in REGIONS_OK else None,
        _clip(ev.get("port"), 16), mmsi, _clip(ev.get("title"), 140) or kind, _clip(ev.get("detail"), 300) or "",
        data_json, 1 if ev.get("demo") else 0, origin,
    )
    with db() as conn:
        cur = conn.execute(
            "INSERT OR IGNORE INTO events (uid, ts, kind, severity, region, port, mmsi, title, detail, data, demo, origin) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", row)
        new_id = cur.lastrowid if cur.rowcount else None
        if new_id and new_id % 200 == 0:
            conn.execute("DELETE FROM events WHERE id <= ?", (new_id - 5000,))
    if new_id:
        with EV_COND:
            EV_LAST[0] = max(EV_LAST[0], new_id)
            EV_COND.notify_all()
    return new_id


def _event_row(r) -> dict:
    try:
        data = json.loads(r[10] or "{}")
    except ValueError:
        data = {}
    return {"id": r[0], "uid": r[1], "ts": r[2], "kind": r[3], "severity": r[4], "region": r[5], "port": r[6], "mmsi": r[7],
            "title": r[8], "detail": r[9], "data": data, "demo": bool(r[11]), "origin": r[12]}


def list_events(after: int = 0, kind: str | None = None, limit: int = 50) -> list[dict]:
    limit = max(1, min(limit, 200))
    q = "SELECT id, uid, ts, kind, severity, region, port, mmsi, title, detail, data, demo, origin FROM events WHERE id > ?"
    args: list = [after]
    if kind:
        kinds = [k for k in kind.split(",") if k in KINDS]
        if kinds:
            q += f" AND kind IN ({','.join('?' * len(kinds))})"
            args += kinds
    if after:
        q += " ORDER BY id ASC LIMIT ?"
    else:
        q += " ORDER BY id DESC LIMIT ?"
    args.append(limit)
    with db() as conn:
        rows = conn.execute(q, args).fetchall()
    out = [_event_row(r) for r in rows]
    return out if after else list(reversed(out))


def event_counts() -> dict:
    with db() as conn:
        rows = conn.execute("SELECT kind, COUNT(*) FROM events WHERE ts >= ? GROUP BY kind", (time.time() - 86400,)).fetchall()
    return {k: n for k, n in rows}


# --------------------------------------------------------------------------
# Scheduler: the nine checks every 5 minutes (drift detection)
# --------------------------------------------------------------------------

SCHEDULE = {"next": 0.0}


def scheduler_forever() -> None:
    interval = max(60, int(CFG["schedule_s"]))
    SCHEDULE["next"] = time.time() + 20
    while True:
        time.sleep(max(1.0, SCHEDULE["next"] - time.time()))
        SCHEDULE["next"] = time.time() + interval
        if not RUN_LOCK.acquire(blocking=False):
            continue  # a manual run is in progress; it counts too
        try:
            run_checks(None, "scheduled")
        except Exception as e:  # noqa: BLE001 - never let the scheduler die
            print(f"{now_iso()} scheduled run error: {e}", flush=True)
        finally:
            RUN_LOCK.release()


# --------------------------------------------------------------------------
# AWS export from S3 (cached 5 minutes)
# --------------------------------------------------------------------------

_snapshot = {"at": 0.0, "body": None}


def snapshot() -> tuple[int, dict]:
    if _snapshot["body"] is not None and time.time() - _snapshot["at"] < 300:
        return 200, _snapshot["body"]
    if not CFG["bucket"]:
        return 503, {"error": "bucket not set in config.json"}
    try:
        r = aws(["s3", "cp", f"s3://{CFG['bucket']}/{CFG['snapshot_key']}", "-"], timeout=20)
    except (FileNotFoundError, subprocess.TimeoutExpired) as e:
        return 503, {"error": f"aws cli failed: {e}"}
    if r.returncode != 0:
        return 503, {"error": "snapshot not uploaded yet" if "404" in r.stderr or "NoSuchKey" in r.stderr else short(r.stderr)}
    try:
        body = json.loads(r.stdout)
    except ValueError:
        return 503, {"error": "snapshot is not valid JSON"}
    _snapshot.update(at=time.time(), body=body)
    return 200, body


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    server_version = "p08-app"
    sys_version = ""

    def _send(self, code: int, body, content_type: str = "application/json") -> None:
        data = (body if isinstance(body, str) else json.dumps(body)).encode()
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def _path(self) -> str:
        return self.path.split("?", 1)[0].rstrip("/") or "/"

    def _query(self) -> dict:
        from urllib.parse import parse_qs
        return {k: v[0] for k, v in parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "").items()}

    def _int(self, q: dict, key: str, default: int) -> int:
        try:
            return int(q.get(key, default))
        except ValueError:
            return default

    def _stream_events(self) -> None:
        if SSE_CLIENTS[0] >= SSE_MAX:
            return self._send(503, {"error": "too many live viewers, try again shortly"})
        SSE_CLIENTS[0] += 1
        try:
            q = self._query()
            last = self._int(q, "after", 0)
            hdr = self.headers.get("Last-Event-ID")
            if hdr and hdr.isdigit():
                last = int(hdr)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store, no-transform")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            backlog = list_events(after=last, limit=50) if last else list_events(limit=25)
            self.wfile.write(b"retry: 5000\n\n")
            for ev in backlog:
                self.wfile.write(f"id: {ev['id']}\ndata: {json.dumps(ev)}\n\n".encode())
                last = max(last, ev["id"])
            self.wfile.flush()
            opened = time.time()
            while time.time() - opened < 3000:  # browsers reconnect by themselves after this
                with EV_COND:
                    EV_COND.wait_for(lambda: EV_LAST[0] > last, timeout=15)
                new = list_events(after=last, limit=100) if EV_LAST[0] > last else []
                if new:
                    for ev in new:
                        self.wfile.write(f"id: {ev['id']}\ndata: {json.dumps(ev)}\n\n".encode())
                        last = ev["id"]
                else:
                    self.wfile.write(b": keep-alive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            SSE_CLIENTS[0] -= 1

    def _ingest(self) -> None:
        # Only the gatehouse process on the web server, connecting directly (Nginx marks proxied requests).
        src = self.client_address[0]
        allowed = False
        for cidr in CFG["ingest_allow"]:
            try:
                allowed = allowed or ipaddress.ip_address(src) in ipaddress.ip_network(cidr)
            except ValueError:
                continue
        if not allowed or self.headers.get("X-P08-Via") or self.headers.get("X-P08-Source") != "gatehouse":
            return self._send(403, {"error": "ingest is only accepted from the gatehouse on the web tier"})
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            n = 0
        if n <= 0 or n > 512 * 1024:
            return self._send(413, {"error": "body missing or too large"})
        try:
            body = json.loads(self.rfile.read(n).decode("utf-8"))
            events = body.get("events", []) if isinstance(body, dict) else []
        except (ValueError, UnicodeDecodeError):
            return self._send(400, {"error": "invalid JSON"})
        stored = 0
        for ev in events[:200]:
            if isinstance(ev, dict) and ev.get("kind") not in ("compliance", "alert") and add_event(ev, origin="gatehouse"):
                stored += 1
        return self._send(200, {"stored": stored, "received": min(len(events), 200)})

    def do_GET(self):
        note_client(self.client_address[0])
        path = self._path()
        if path == "/events/stream":
            return self._stream_events()
        if path == "/events":
            q = self._query()
            return self._send(200, {"events": list_events(self._int(q, "after", 0), q.get("kind"), self._int(q, "limit", 50)), "counts_24h": event_counts()})
        if path == "/compliance":
            return self._send(200, compliance_summary())
        if path == "/health":
            return self._send(200, "ok\n", "text/plain")
        if path == "/status":
            return self._send(200, {"service": CFG["service_name"], "tier": "private", "time": now_iso(), **identity()})
        if path == "/checks/latest":
            run = latest_run()
            return self._send(200, run) if run else self._send(404, {"error": "no runs yet"})
        if path == "/checks/history":
            return self._send(200, {"runs": history()})
        if path == "/config":
            code, body = snapshot()
            return self._send(code, body)
        return self._send(404, {"error": "not found"})

    def do_POST(self):
        note_client(self.client_address[0])
        if self._path() == "/events/ingest":
            return self._ingest()
        if self._path() != "/checks/run":
            return self._send(404, {"error": "not found"})
        if not RUN_LOCK.acquire(blocking=False):
            return self._send(409, {"error": "a run is already in progress"})
        try:
            return self._send(200, run_checks(self.client_address[0]))
        finally:
            RUN_LOCK.release()

    def do_PUT(self):
        self._send(405, {"error": "method not allowed"})

    do_DELETE = do_PATCH = do_PUT

    def log_message(self, fmt, *args):
        print(f"{now_iso()} {self.address_string()} {fmt % args}", flush=True)


def main() -> None:
    port = int(os.environ.get("P08_PORT", CFG["port"]))
    with db() as conn:  # create / upgrade tables before serving
        row = conn.execute("SELECT MAX(id) FROM events").fetchone()
        EV_LAST[0] = row[0] or 0
    if CFG["schedule_s"] > 0:
        threading.Thread(target=scheduler_forever, daemon=True).start()
    print(f"p08-app listening on 0.0.0.0:{port} (db: {DB}, bucket: {CFG['bucket'] or 'NOT SET'}, "
          f"checks every {CFG['schedule_s']} s)", flush=True)
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    server.daemon_threads = True
    server.serve_forever()


if __name__ == "__main__":
    main()
