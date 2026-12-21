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


def run_checks(client_ip: str) -> dict:
    started = now_iso()

    def one(item):
        cid, name, proves, fn = item
        t0 = time.monotonic()
        try:
            passed, evidence = check_reached_via_web(client_ip) if fn is None else fn()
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
        "results": results,
    }
    save_run(run)
    return run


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


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB, timeout=5)
    conn.execute(
        "CREATE TABLE IF NOT EXISTS runs (run_id TEXT PRIMARY KEY, time TEXT, passed INT, failed INT, body TEXT)"
    )
    return conn


def save_run(run: dict) -> None:
    with db() as conn:
        conn.execute(
            "INSERT INTO runs VALUES (?, ?, ?, ?, ?)",
            (run["run_id"], run["started"], run["passed"], run["failed"], json.dumps(run)),
        )
        conn.execute("DELETE FROM runs WHERE run_id NOT IN (SELECT run_id FROM runs ORDER BY time DESC LIMIT 200)")


def latest_run() -> dict | None:
    with db() as conn:
        row = conn.execute("SELECT body FROM runs ORDER BY time DESC LIMIT 1").fetchone()
    return json.loads(row[0]) if row else None


def history() -> list[dict]:
    with db() as conn:
        rows = conn.execute("SELECT run_id, time, passed, failed FROM runs ORDER BY time DESC LIMIT 20").fetchall()
    return [{"run_id": r[0], "time": r[1], "passed": r[2], "failed": r[3]} for r in rows]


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

    def do_GET(self):
        path = self._path()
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
    print(f"p08-app listening on 0.0.0.0:{port} (db: {DB}, bucket: {CFG['bucket'] or 'NOT SET'})", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
