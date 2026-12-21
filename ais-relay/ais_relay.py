#!/usr/bin/env python3
"""
HarbourGate AIS relay: live ship positions for the website.

Runs on the PUBLIC web server (p08-web) only. It holds the aisstream.io API
key, keeps one WebSocket open to aisstream.io, keeps the latest position of
every vessel inside the Sydney approaches box, and serves that list as JSON on
127.0.0.1:5100/ais. Nginx exposes it to browsers as /api/ais.

The private app server (p08-app) is never involved, so the bonded zone stays
zero-egress: external data enters through the gate zone only.

Python standard library only (no pip installs). Settings come from the
environment:
  AISSTREAM_API_KEY   your aisstream.io key (required for live data)
  AIS_DEMO=1          serve clearly-labelled simulated ships instead
  AIS_BBOX            "lat_min,lon_min,lat_max,lon_max"  (default: Sydney approaches)
  AIS_PORT            listen port (default 5100, always 127.0.0.1)
  AIS_URL             stream URL (default wss://stream.aisstream.io/v0/stream)
"""

from __future__ import annotations

import base64
import json
import math
import os
import random
import socket
import ssl
import struct
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

API_KEY = os.environ.get("AISSTREAM_API_KEY", "").strip()
DEMO = os.environ.get("AIS_DEMO") == "1" or not API_KEY
PORT = int(os.environ.get("AIS_PORT", "5100"))
STREAM_URL = os.environ.get("AIS_URL", "wss://stream.aisstream.io/v0/stream")
BBOX = [float(v) for v in os.environ.get("AIS_BBOX", "-34.20,150.98,-33.68,151.50").split(",")]
STALE_AFTER_S = 30 * 60  # forget ships not heard from for 30 minutes
MAX_SHIPS = 300

lock = threading.Lock()
ships: dict[int, dict] = {}
state = {"connected": False, "last_message": None, "messages": 0, "error": None, "since": None}


def log(*a):
    print(datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), *a, flush=True)


# ---------------------------------------------------------------- WebSocket client (RFC 6455)

class WebSocket:
    """Minimal client: TLS, handshake, framing, ping/pong, fragmentation."""

    def __init__(self, url: str, timeout: float = 30):
        u = urlparse(url)
        secure = u.scheme == "wss"
        host = u.hostname or ""
        port = u.port or (443 if secure else 80)
        raw = socket.create_connection((host, port), timeout=timeout)
        self.sock = ssl.create_default_context().wrap_socket(raw, server_hostname=host) if secure else raw
        key = base64.b64encode(os.urandom(16)).decode()
        path = (u.path or "/") + (f"?{u.query}" if u.query else "")
        self.sock.sendall(
            (
                f"GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nUser-Agent: harbourgate-ais-relay\r\n\r\n"
            ).encode()
        )
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("connection closed during handshake")
            buf += chunk
            if len(buf) > 65536:
                raise ConnectionError("handshake too large")
        head, self.buf = buf.split(b"\r\n\r\n", 1)
        status = head.split(b"\r\n", 1)[0]
        if b" 101" not in status:
            raise ConnectionError(f"handshake refused: {status.decode(errors='replace')}")

    def _exact(self, n: int) -> bytes:
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("connection closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send(self, payload: bytes, opcode: int = 1):
        mask = os.urandom(4)
        n = len(payload)
        head = bytes([0x80 | opcode])
        if n < 126:
            head += bytes([0x80 | n])
        elif n < 65536:
            head += bytes([0x80 | 126]) + struct.pack("!H", n)
        else:
            head += bytes([0x80 | 127]) + struct.pack("!Q", n)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(head + mask + masked)

    def recv(self) -> bytes | None:
        """Next complete text/binary message, or None when the server closes."""
        parts: list[bytes] = []
        while True:
            b0, b1 = self._exact(2)
            fin, op = b0 & 0x80, b0 & 0x0F
            n = b1 & 0x7F
            if n == 126:
                n = struct.unpack("!H", self._exact(2))[0]
            elif n == 127:
                n = struct.unpack("!Q", self._exact(8))[0]
            if n > 16 * 1024 * 1024:
                raise ConnectionError("frame too large")
            mask = self._exact(4) if b1 & 0x80 else None
            data = self._exact(n)
            if mask:
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
            if op == 0x9:  # ping
                self.send(data, 0xA)
                continue
            if op == 0xA:  # pong
                continue
            if op == 0x8:  # close
                return None
            parts.append(data)
            if fin:
                return b"".join(parts)

    def close(self):
        try:
            self.send(b"", 0x8)
        except OSError:
            pass
        try:
            self.sock.close()
        except OSError:
            pass


# ---------------------------------------------------------------- message handling

def _get(d: dict, *names, default=None):
    """Case-insensitive key lookup (field casing varies between message types)."""
    if not isinstance(d, dict):
        return default
    lower = {k.lower(): v for k, v in d.items()}
    for n in names:
        if n.lower() in lower and lower[n.lower()] is not None:
            return lower[n.lower()]
    return default


def _clean_name(v) -> str:
    return " ".join(str(v or "").replace("@", " ").split())[:40]


def handle(msg: dict):
    mtype = _get(msg, "MessageType", default="")
    meta = _get(msg, "MetaData", default={}) or {}
    body = (_get(msg, "Message", default={}) or {}).get(mtype, {}) or {}
    mmsi = _get(meta, "MMSI") or _get(body, "UserID")
    if not mmsi:
        return
    mmsi = int(mmsi)
    now = time.time()
    with lock:
        s = ships.setdefault(mmsi, {"mmsi": mmsi})
        name = _clean_name(_get(meta, "ShipName"))
        if name:
            s["name"] = name
        if mtype in ("PositionReport", "StandardClassBPositionReport", "ExtendedClassBPositionReport"):
            lat = _get(body, "Latitude", default=_get(meta, "latitude"))
            lon = _get(body, "Longitude", default=_get(meta, "longitude"))
            if lat is None or lon is None or abs(lat) > 90 or abs(lon) > 180:
                return
            s["lat"], s["lon"] = round(float(lat), 5), round(float(lon), 5)
            sog = _get(body, "Sog")
            cog = _get(body, "Cog")
            hdg = _get(body, "TrueHeading")
            s["sog"] = round(float(sog), 1) if sog is not None and sog < 102.3 else None
            s["cog"] = round(float(cog), 1) if cog is not None and cog < 360 else None
            s["heading"] = int(hdg) if hdg is not None and hdg < 360 else None
            st = _get(body, "NavigationalStatus")
            if st is not None:
                s["status"] = int(st)
            s["seen"] = now
            s["class"] = "B" if "ClassB" in mtype else "A"
        elif mtype in ("ShipStaticData", "StaticDataReport"):
            nm = _clean_name(_get(body, "Name") or _get(_get(body, "ReportA", default={}), "Name"))
            if nm:
                s["name"] = nm
            t = _get(body, "Type") or _get(_get(body, "ReportB", default={}), "ShipType")
            if t:
                s["type"] = int(t)
            dest = _clean_name(_get(body, "Destination"))
            if dest:
                s["dest"] = dest
            dim = _get(body, "Dimension") or _get(_get(body, "ReportB", default={}), "Dimension") or {}
            a, b = _get(dim, "A", default=0) or 0, _get(dim, "B", default=0) or 0
            if a + b:
                s["length"] = int(a + b)
            cs = _clean_name(_get(body, "CallSign") or _get(_get(body, "ReportB", default={}), "CallSign"))
            if cs:
                s["callsign"] = cs
        state["messages"] += 1
        state["last_message"] = now
        if len(ships) > MAX_SHIPS * 2:
            prune(now)


def prune(now: float):
    for k in [k for k, v in ships.items() if now - v.get("seen", 0) > STALE_AFTER_S]:
        del ships[k]


def stream_forever():
    backoff = 2
    sub = json.dumps(
        {
            "APIKey": API_KEY,
            "BoundingBoxes": [[[BBOX[0], BBOX[1]], [BBOX[2], BBOX[3]]]],
            "FilterMessageTypes": ["PositionReport", "StandardClassBPositionReport", "ShipStaticData", "StaticDataReport"],
        }
    ).encode()
    while True:
        ws = None
        try:
            log("connecting to", STREAM_URL)
            ws = WebSocket(STREAM_URL)
            ws.sock.settimeout(180)  # quiet waters are fine; total silence means a dead link
            ws.send(sub)
            state.update(connected=True, error=None, since=time.time())
            log("subscribed to box", BBOX)
            backoff = 2
            while True:
                raw = ws.recv()
                if raw is None:
                    raise ConnectionError("server closed the stream")
                try:
                    msg = json.loads(raw.decode("utf-8"))
                except ValueError:
                    continue
                if isinstance(msg, dict) and _get(msg, "error"):
                    raise ConnectionError(f"aisstream error: {_get(msg, 'error')}")
                handle(msg)
        except Exception as e:  # noqa: BLE001 - log and reconnect on anything
            state.update(connected=False, error=str(e)[:200])
            log("stream error:", e, f"- retrying in {backoff}s")
        finally:
            if ws:
                ws.close()
        time.sleep(backoff + random.random())
        backoff = min(backoff * 2, 120)


# ---------------------------------------------------------------- demo traffic (clearly labelled)

DEMO_ROUTES = [
    # (name, type, length, waypoints [(lat, lon)], knots)
    ("DEMO CONTAINER A", 71, 300, [(-34.12, 151.42), (-34.02, 151.28), (-34.005, 151.235), (-33.985, 151.205)], 11),
    ("DEMO CONTAINER B", 70, 260, [(-33.98, 151.21), (-34.003, 151.24), (-34.06, 151.33), (-34.18, 151.45)], 12),
    ("DEMO TANKER", 80, 180, [(-33.70, 151.48), (-33.86, 151.38), (-34.00, 151.30), (-34.02, 151.26)], 9),
    ("DEMO CRUISE", 60, 290, [(-33.90, 151.48), (-33.85, 151.33), (-33.838, 151.29), (-33.85, 151.24)], 10),
    ("DEMO PILOT", 50, 20, [(-34.00, 151.25), (-34.04, 151.32), (-34.00, 151.25)], 18),
    ("DEMO TUG 1", 52, 32, [(-33.99, 151.215), (-34.002, 151.236), (-33.99, 151.215)], 7),
    ("DEMO FERRY", 69, 70, [(-33.80, 151.287), (-33.84, 151.27), (-33.861, 151.212)], 15),
    ("DEMO FISHING", 30, 25, [(-33.95, 151.36), (-33.92, 151.40), (-33.97, 151.42), (-33.95, 151.36)], 5),
    ("DEMO YACHT", 36, 14, [(-33.82, 151.27), (-33.78, 151.33), (-33.83, 151.36), (-33.82, 151.27)], 6),
    ("DEMO BULK", 70, 230, [(-34.15, 151.30), (-33.90, 151.42), (-33.72, 151.45)], 10),
]


def _bearing(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def demo_forever():
    t0 = time.time()
    state.update(connected=True, since=t0)
    while True:
        t = time.time() - t0
        with lock:
            for i, (name, typ, length, wps, kn) in enumerate(DEMO_ROUTES):
                legs = list(zip(wps, wps[1:]))
                lens = [math.dist((a[0], a[1] * 0.83), (b[0], b[1] * 0.83)) * 60 for a, b in legs]  # nm
                total = sum(lens)
                d = ((t / 3600) * kn * 40 + i * 1.7) % total  # sped up 40x so movement is visible
                for (a, b), ln in zip(legs, lens):
                    if d <= ln:
                        f = d / ln
                        lat, lon = a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f
                        crs = _bearing(a, b)
                        break
                    d -= ln
                mmsi = 999000000 + i
                ships[mmsi] = {
                    "mmsi": mmsi, "name": name, "type": typ, "length": length, "lat": round(lat, 5), "lon": round(lon, 5),
                    "sog": float(kn), "cog": round(crs, 1), "heading": int(crs), "status": 0, "seen": time.time(),
                    "dest": "AU BTB" if "CONTAINER" in name else "AU SYD", "class": "A",
                }
            state.update(last_message=time.time(), messages=state["messages"] + 1)
        time.sleep(2)


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "harbourgate-ais"
    sys_version = ""

    def log_message(self, *_):
        pass

    def _json(self, code: int, body: dict):
        data = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?", 1)[0].rstrip("/")
        if path in ("", "/health"):
            return self._json(200, {"ok": True})
        if path != "/ais":
            return self._json(404, {"error": "not found"})
        now = time.time()
        with lock:
            prune(now)
            out = []
            for s in ships.values():
                if "lat" not in s:
                    continue
                if not (BBOX[0] <= s["lat"] <= BBOX[2] and BBOX[1] <= s["lon"] <= BBOX[3]):
                    continue
                item = {k: v for k, v in s.items() if k != "seen"}
                item["age"] = int(now - s.get("seen", now))
                out.append(item)
        out.sort(key=lambda s: s["age"])
        return self._json(
            200,
            {
                "source": "simulated" if DEMO else "aisstream.io",
                "demo": DEMO,
                "connected": state["connected"],
                "error": None if DEMO else state["error"],
                "updated": int(state["last_message"]) if state["last_message"] else None,
                "messages": state["messages"],
                "bbox": BBOX,
                "ships": out[:MAX_SHIPS],
            },
        )


def main():
    threading.Thread(target=demo_forever if DEMO else stream_forever, daemon=True).start()
    log(f"AIS relay on 127.0.0.1:{PORT} ({'DEMO - simulated ships' if DEMO else 'live from ' + STREAM_URL}), box {BBOX}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
