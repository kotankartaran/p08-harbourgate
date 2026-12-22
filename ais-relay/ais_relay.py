#!/usr/bin/env python3
"""
HarbourGate gatehouse relay: live ships, port calls, anomaly indicators,
sea conditions and the live threat feed.

Runs on the PUBLIC web server (p08-web) only. Everything that needs the
internet happens here, so the private app server (p08-app) stays zero-egress:

  * AIS, three live sources:
      - Norway (Kystverket open AIS, raw NMEA over TCP, no key)      4 ports
      - Finland/Baltic (Digitraffic open API, HTTPS, no key)          4 ports
      - Sydney + India (aisstream.io WebSocket, key; the service closes
        on 31 Dec 2026, so without a key these two show labelled demo ships)
  * Sea conditions          Open-Meteo marine + weather APIs (no key)
  * Threat feed             Nginx sends its access log to 127.0.0.1:5140 (UDP
                            syslog); blocked/probing requests are classified
  * Events                  arrivals, departures, anomaly indicators, sea
                            advisories and threats are pushed to the private
                            app (POST http://<app>:5000/events/ingest), the
                            direction the security groups already allow

HTTP on 127.0.0.1:5100 only (Nginx exposes it as /api/ais and /api/gate/*):
  GET /ais?region=sydney|india|norway|baltic   ships + ports + alerts for a region
  GET /ship?mmsi=N               one ship's track and its events
  GET /ports                     every port: coverage, sea conditions, advisory
  GET /threats                   live threat-feed statistics (IPs masked)
  GET /events?after=N            recent events (fallback when the app is down)
  GET /health

Python standard library only. Settings come from the environment:
  AISSTREAM_API_KEY   aisstream.io key (required for live ships)
  AIS_DEMO=1          clearly-labelled simulated ships for Sydney and India
  NORWAY=0 / BALTIC=0 turn a live open-data feed off
  NORWAY_HOST/PORT    Kystverket stream (default 153.44.253.27:5631)
  P08_APP_URL         private app, e.g. http://10.0.2.61:5000 (events)
  AIS_PORT            listen port (default 5100, always 127.0.0.1)
  SEA=0               turn the sea-conditions fetch off
  THREAT_UDP_PORT     syslog port for Nginx (default 5140, 127.0.0.1 only)

Extra mode, run on your own computer:
  python3 ais_relay.py --coverage-test 10   counts real ships per port for 10 min
"""

from __future__ import annotations

import base64
import collections
import getpass
import json
import math
import os
import random
import re
import socket
import ssl
import statistics
import struct
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

API_KEY = os.environ.get("AISSTREAM_API_KEY", "").strip()
DEMO = os.environ.get("AIS_DEMO") == "1" or not API_KEY
PORT = int(os.environ.get("AIS_PORT", "5100"))
STREAM_URL = os.environ.get("AIS_URL", "wss://stream.aisstream.io/v0/stream")
APP_URL = os.environ.get("P08_APP_URL", "").rstrip("/")
SEA_ON = os.environ.get("SEA", "1") != "0"
SEA_INTERVAL_S = int(os.environ.get("SEA_INTERVAL", "900"))
MARINE_URL = os.environ.get("SEA_MARINE_URL", "https://marine-api.open-meteo.com/v1/marine")
WEATHER_URL = os.environ.get("SEA_WEATHER_URL", "https://api.open-meteo.com/v1/forecast")
THREAT_PORT = int(os.environ.get("THREAT_UDP_PORT", "5140"))
NORWAY_HOST = os.environ.get("NORWAY_HOST", "153.44.253.27")
NORWAY_PORT = int(os.environ.get("NORWAY_PORT", "5631"))
DIGITRAFFIC_URL = os.environ.get("DIGITRAFFIC_URL", "https://meri.digitraffic.fi/api/ais/v1").rstrip("/")
STATE_DIR = os.environ.get("STATE_DIRECTORY", "").split(":")[0]  # set by systemd StateDirectory=

STALE_AFTER_S = 30 * 60
MAX_SHIPS = 400
TRACK_POINTS = 240
# anomaly thresholds (demo traffic uses shorter ones so you can watch them fire)
GAP_S_LIVE, GAP_S_DEMO = 15 * 60, 150
LOITER_S_LIVE, LOITER_S_DEMO = 90 * 60, 180
JUMP_KN = 60.0

# ---------------------------------------------------------------- ports and regions

def _p(pid, name, lat, lon, r_km, box, sea, country):
    return {"id": pid, "name": name, "lat": lat, "lon": lon, "r_km": r_km, "box": box, "sea": sea, "country": country}


REGIONS = {
    "sydney": {
        "label": "Sydney approaches",
        "bbox": [-34.20, 150.98, -33.68, 151.50],
        "ports": [
            _p("botany", "Port Botany", -33.972, 151.215, 3.5, [-34.20, 150.98, -33.68, 151.50], (-33.98, 151.30), "AU"),
            _p("jackson", "Sydney Harbour", -33.852, 151.225, 4.5, [-34.20, 150.98, -33.68, 151.50], (-33.84, 151.32), "AU"),
        ],
    },
    "india": {
        "label": "Indian ports",
        "bbox": [6.0, 66.0, 24.5, 92.5],
        "ports": [
            _p("jnpt", "Mumbai / JNPT", 18.94, 72.90, 9.0, [18.60, 72.50, 19.20, 73.10], (18.88, 72.70), "IN"),
            _p("mundra", "Mundra", 22.74, 69.70, 7.0, [22.35, 69.30, 22.95, 70.15], (22.62, 69.72), "IN"),
            _p("chennai", "Chennai / Ennore", 13.17, 80.31, 11.0, [12.80, 80.15, 13.50, 80.70], (13.10, 80.40), "IN"),
            _p("kochi", "Kochi", 9.97, 76.25, 6.0, [9.70, 75.90, 10.20, 76.35], (9.95, 76.12), "IN"),
            _p("vizag", "Visakhapatnam", 17.69, 83.28, 6.0, [17.45, 83.10, 17.90, 83.60], (17.62, 83.40), "IN"),
            _p("haldia", "Kolkata / Haldia", 22.03, 88.09, 8.0, [21.20, 87.75, 22.20, 88.45], (21.40, 88.10), "IN"),
        ],
    },
    "norway": {
        "label": "Norwegian ports",
        "bbox": [57.6, 3.5, 61.6, 12.6],
        "ports": [
            _p("oslo", "Oslo", 59.895, 10.73, 4.0, [59.45, 10.20, 60.00, 11.00], (59.30, 10.55), "NO"),
            _p("bergen", "Bergen", 60.40, 5.31, 4.0, [60.15, 4.60, 60.60, 5.55], (60.40, 4.85), "NO"),
            _p("stavanger", "Stavanger", 58.975, 5.73, 4.0, [58.80, 5.30, 59.15, 6.00], (58.95, 5.40), "NO"),
            _p("tromso", "Tromsø", 69.65, 18.96, 4.0, [69.45, 18.40, 69.90, 19.50], (69.80, 18.70), "NO"),
        ],
    },
    "baltic": {
        "label": "Gulf of Finland & Archipelago",
        "bbox": [58.8, 18.5, 61.6, 31.0],
        "ports": [
            _p("helsinki", "Helsinki / Vuosaari", 60.17, 25.05, 8.0, [59.95, 24.60, 60.30, 25.45], (60.05, 25.00), "FI"),
            _p("turku", "Turku / Naantali", 60.44, 22.15, 6.0, [60.20, 21.70, 60.55, 22.50], (60.25, 21.90), "FI"),
            _p("kotka", "HaminaKotka", 60.47, 26.95, 7.0, [60.30, 26.60, 60.60, 27.35], (60.35, 26.95), "FI"),
            _p("tallinn", "Tallinn", 59.45, 24.76, 5.0, [59.35, 24.40, 59.65, 25.10], (59.55, 24.75), "EE"),
        ],
    },
}
# Where each region's ships come from. Norway and Baltic are open data and always live.
SOURCE = {"sydney": "simulated" if DEMO else "aisstream", "india": "simulated" if DEMO else "aisstream",
          "norway": "kystverket", "baltic": "digitraffic"}
SOURCE_LABEL = {"simulated": "simulated demo traffic", "aisstream": "aisstream.io",
                "kystverket": "Kystverket open AIS (Norway, NLOD licence)", "digitraffic": "Digitraffic open AIS (Finland, CC BY 4.0)"}
PORT_AREA_REGIONS = ("india", "norway", "baltic")  # ships are kept only inside these regions' port areas
if os.environ.get("AIS_BBOX"):  # yesterday's setting still works for Sydney
    try:
        REGIONS["sydney"]["bbox"] = [float(v) for v in os.environ["AIS_BBOX"].split(",")][:4]
    except ValueError:
        pass
_default_regions = "sydney,india" + ("" if os.environ.get("NORWAY") == "0" else ",norway") + ("" if os.environ.get("BALTIC") == "0" else ",baltic")
ENABLED = [r.strip() for r in os.environ.get("AIS_REGIONS", _default_regions).split(",") if r.strip() in REGIONS] or ["sydney"]
PORTS = {p["id"]: dict(p, region=rid) for rid in ENABLED for p in REGIONS[rid]["ports"]}


def subscription_boxes() -> list:
    boxes = [REGIONS["sydney"]["bbox"]] if "sydney" in ENABLED else []
    if "india" in ENABLED:
        boxes += [p["box"] for p in REGIONS["india"]["ports"]]
    return [[[b[0], b[1]], [b[2], b[3]]] for b in boxes]


def in_box(lat, lon, b) -> bool:
    return b[0] <= lat <= b[2] and b[1] <= lon <= b[3]


def locate(lat, lon, only: str | None = None):
    """(region, port-area id) for a position, or (None, None) when outside every area."""
    for rid in PORT_AREA_REGIONS:
        if rid in ENABLED and (only is None or only == rid):
            for p in REGIONS[rid]["ports"]:
                if in_box(lat, lon, p["box"]):
                    return rid, p["id"]
    if only not in (None, "sydney"):
        return None, None
    if "sydney" in ENABLED and in_box(lat, lon, REGIONS["sydney"]["bbox"]):
        return "sydney", "sydney"
    return None, None


def km(a_lat, a_lon, b_lat, b_lon) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a_lat, a_lon, b_lat, b_lon))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371.0 * 2 * math.asin(min(1.0, math.sqrt(h)))


def bearing(a_lat, a_lon, b_lat, b_lon) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a_lat, a_lon, b_lat, b_lon))
    y = math.sin(lo2 - lo1) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(lo2 - lo1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def edge_km(lat, lon, b) -> float:
    """Distance from a point to the nearest edge of a box (rough, in km)."""
    kx = math.cos(math.radians(lat)) * 111.32
    return min((lat - b[0]) * 111.32, (b[2] - lat) * 111.32, (lon - b[1]) * kx, (b[3] - lon) * kx)


# ---------------------------------------------------------------- shared state

lock = threading.Lock()
ships: dict[int, dict] = {}
state = {"connected": False, "last_message": None, "messages": 0, "error": None, "since": None}  # aisstream / demo
feeds = {k: {"connected": False, "last_message": None, "messages": 0, "error": None, "since": None} for k in ("kystverket", "digitraffic")}


def src_state(rid: str) -> dict:
    src = SOURCE.get(rid, "simulated")
    return feeds[src] if src in feeds else state


LIVE_GRACE_S = 180  # an open feed counts as live if it delivered a message in the last 3 minutes


def live_ok(rid: str) -> bool:
    st = feeds.get(SOURCE.get(rid, ""))
    return bool(st and st["last_message"] and time.time() - st["last_message"] < LIVE_GRACE_S)


def simulated(rid: str | None) -> bool:
    """Sydney/India: demo when there is no aisstream key. Norway/Finland: demo only while their open feed is unreachable."""
    if rid in ("norway", "baltic"):
        return os.environ.get(rid.upper()) == "demo" or not live_ok(rid)
    return SOURCE.get(rid or "", "") == "simulated"
area_msgs: dict[str, collections.deque] = collections.defaultdict(lambda: collections.deque(maxlen=5000))
sea: dict[str, dict] = {}
recent_events: collections.deque = collections.deque(maxlen=600)
outbox: collections.deque = collections.deque(maxlen=1000)
push_state = {"ok": None, "last_ok": None, "error": None, "sent": 0}
_event_seq = [0]


def log(*a):
    print(datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), *a, flush=True)


def emit(kind, severity, title, detail="", region=None, port=None, mmsi=None, data=None):
    """Record an event locally and queue it for the private app. Call with `lock` held or not."""
    _event_seq[0] += 1
    ev = {
        "uid": uuid.uuid4().hex[:16],
        "seq": _event_seq[0],
        "ts": round(time.time(), 1),
        "kind": kind,
        "severity": severity,
        "region": region,
        "port": port,
        "mmsi": mmsi,
        "title": title[:140],
        "detail": detail[:300],
        "data": data or {},
        "demo": simulated(region) and kind in ("arrival", "departure", "anomaly", "resume"),
    }
    recent_events.append(ev)
    outbox.append(ev)
    return ev


def ship_label(s) -> str:
    return s.get("name") or f"MMSI {s['mmsi']}"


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


# ---------------------------------------------------------------- ingest (live and demo share this path)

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


def valid_ship_mmsi(m: int) -> bool:
    """Ship stations have 9-digit MMSIs starting with a Maritime ID digit 2-7."""
    return 200_000_000 <= m <= 799_999_999


def _new_ship(mmsi, now):
    return {
        "mmsi": mmsi, "first": now, "track": collections.deque(maxlen=TRACK_POINTS),
        "intervals": collections.deque(maxlen=20), "flags": {}, "inport": None, "outside": False,
        "slow_since": None, "names": collections.Counter(), "types": collections.Counter(),
    }


def ingest_position(mmsi: int, lat: float, lon: float, sog, cog, hdg, status, cls: str, meta_name: str, now: float, only: str | None = None):
    if abs(lat) > 90 or abs(lon) > 180:
        return
    region, area = locate(lat, lon, only)
    if region is None:
        return
    s = ships.get(mmsi)
    if s is None:
        s = ships[mmsi] = _new_ship(mmsi, now)
    if meta_name and not s.get("name"):
        s["name"] = meta_name
    prev = (s.get("lat"), s.get("lon"), s.get("seen"))

    # ---- position-jump indicator (impossible speed between two reports)
    if prev[0] is not None and prev[2] is not None:
        dt = now - prev[2]
        dist = km(prev[0], prev[1], lat, lon)
        if dt >= 1 and dist > 3:
            implied = dist / 1.852 / (dt / 3600)
            if implied > JUMP_KN and _cool(s, "jump", 600, now):
                emit("anomaly", "medium", f"Position jump: {ship_label(s)}",
                     f"Reported {dist:.1f} km away {int(dt)} s after the last report (implied {implied:.0f} kn). "
                     "Possible spoofing or a receiver error. Indicator, not proof.",
                     region, area, mmsi, {"rule": "position_jump", "km": round(dist, 1), "seconds": int(dt), "implied_kn": round(implied)})
        if dt > 0:
            s["intervals"].append(dt)
        # ---- dark period ended
        gap = s["flags"].pop("gap", None)
        if gap:
            moved = km(gap["lat"], gap["lon"], lat, lon)
            emit("resume", "low", f"AIS resumed: {ship_label(s)}",
                 f"Silent for {int((now - gap['since']) / 60)} min, moved {moved:.1f} km while dark.",
                 region, area, mmsi, {"rule": "ais_gap", "minutes": int((now - gap['since']) / 60), "km": round(moved, 1)})

    s.update(lat=round(lat, 5), lon=round(lon, 5), seen=now, region=region, area=area, cls=cls)
    s["sog"] = round(float(sog), 1) if sog is not None and sog < 102.3 else None
    s["cog"] = round(float(cog), 1) if cog is not None and cog < 360 else None
    s["heading"] = int(hdg) if hdg is not None and hdg < 360 else None
    if status is not None:
        s["status"] = int(status)
    tr = s["track"]
    if not tr or now - tr[-1][2] > 120 or km(tr[-1][0], tr[-1][1], lat, lon) > 0.1:
        tr.append((s["lat"], s["lon"], round(now)))
    area_msgs[area].append((now, mmsi))

    # ---- invalid identity (once per ship, live data only)
    if not simulated(region) and not valid_ship_mmsi(mmsi) and "badmmsi" not in s["flags"]:
        s["flags"]["badmmsi"] = {"since": now}
        emit("anomaly", "low", f"Unusual MMSI {mmsi}",
             "A ship position report with an MMSI outside the ship range (9 digits, first digit 2-7). "
             "Could be a misconfigured transponder. Indicator, not proof.",
             region, area, mmsi, {"rule": "invalid_mmsi"})

    # ---- port calls (geofences with a little hysteresis)
    for p in REGIONS[region]["ports"]:
        d = km(lat, lon, p["lat"], p["lon"])
        if s["inport"] == p["id"]:
            if d > p["r_km"] * 1.15:
                s["inport"] = None
                s["outside"] = True
                emit("departure", "info", f"{ship_label(s)} departed {p['name']}", _voyage(s), region, p["id"], mmsi, _ship_brief(s))
        elif d <= p["r_km"] and s["inport"] is None:
            s["inport"] = p["id"]
            if s["outside"]:  # seen outside first, so this is a real arrival, not a ship already in port at start-up
                emit("arrival", "info", f"{ship_label(s)} arrived at {p['name']}", _voyage(s), region, p["id"], mmsi, _ship_brief(s))
    if s["inport"] is None:
        s["outside"] = True

    # ---- loitering bookkeeping (evaluated by the scanner)
    if (s["sog"] or 0) < 1.5:
        s["slow_since"] = s["slow_since"] or now
    else:
        s["slow_since"] = None
        s["flags"].pop("loiter", None)


def ingest_static(mmsi: int, name: str, typ, dest: str, length, callsign: str, now: float):
    s = ships.get(mmsi)
    if s is None:
        s = ships[mmsi] = _new_ship(mmsi, now)
    if name:
        known = s["names"].most_common(1)[0] if s["names"] else None
        s["names"][name] += 1
        if known and known[0] != name and known[1] >= 2 and s.get("region") and _cool(s, "ident", 1800, now):
            emit("anomaly", "medium", f"Identity change on MMSI {mmsi}",
                 f'Name changed from "{known[0]}" to "{name}". Ships rarely rename; could be a shared or spoofed MMSI. Indicator, not proof.',
                 s.get("region"), s.get("area"), mmsi, {"rule": "identity_change", "from": known[0], "to": name})
        s["name"] = name
    if typ:
        t = int(typ)
        known_t = s["types"].most_common(1)[0] if s["types"] else None
        s["types"][t] += 1
        if known_t and known_t[0] != t and known_t[1] >= 2 and s.get("region") and _cool(s, "identt", 1800, now):
            emit("anomaly", "low", f"Ship type changed: {ship_label(s)}", f"AIS type changed from {known_t[0]} to {t}. Indicator, not proof.",
                 s.get("region"), s.get("area"), mmsi, {"rule": "identity_change", "from_type": known_t[0], "to_type": t})
        s["type"] = t
    if dest:
        s["dest"] = dest
    if length:
        s["length"] = int(length)
    if callsign:
        s["callsign"] = callsign


def _cool(s, key, seconds, now) -> bool:
    """Rate-limit one kind of event per ship."""
    last = s.setdefault("cool", {}).get(key, 0)
    if now - last < seconds:
        return False
    s["cool"][key] = now
    return True


def _voyage(s) -> str:
    bits = []
    if s.get("dest"):
        bits.append(f"destination {s['dest']}")
    if s.get("sog") is not None:
        bits.append(f"{s['sog']:.1f} kn")
    if s.get("length"):
        bits.append(f"{s['length']} m")
    return ", ".join(bits)


def _ship_brief(s) -> dict:
    return {k: s.get(k) for k in ("name", "type", "dest", "sog", "length", "lat", "lon")}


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
        state["messages"] += 1
        state["last_message"] = now
        name = _clean_name(_get(meta, "ShipName"))
        if mtype in ("PositionReport", "StandardClassBPositionReport", "ExtendedClassBPositionReport"):
            lat = _get(body, "Latitude", default=_get(meta, "latitude"))
            lon = _get(body, "Longitude", default=_get(meta, "longitude"))
            if lat is None or lon is None:
                return
            lat, lon = float(lat), float(lon)
            only = "india" if any(in_box(lat, lon, p["box"]) for p in REGIONS["india"]["ports"]) else "sydney"
            ingest_position(mmsi, lat, lon, _get(body, "Sog"), _get(body, "Cog"), _get(body, "TrueHeading"),
                            _get(body, "NavigationalStatus"), "B" if "ClassB" in mtype else "A", name, now, only)
        elif mtype in ("ShipStaticData", "StaticDataReport"):
            rb = _get(body, "ReportB", default={}) or {}
            ra = _get(body, "ReportA", default={}) or {}
            dim = _get(body, "Dimension") or _get(rb, "Dimension") or {}
            a, b = _get(dim, "A", default=0) or 0, _get(dim, "B", default=0) or 0
            ingest_static(
                mmsi,
                _clean_name(_get(body, "Name") or _get(ra, "Name")) or name,
                _get(body, "Type") or _get(rb, "ShipType"),
                _clean_name(_get(body, "Destination")),
                a + b,
                _clean_name(_get(body, "CallSign") or _get(rb, "CallSign")),
                now,
            )
        if len(ships) > MAX_SHIPS * 2:
            prune(now)


def prune(now: float):
    for k in [k for k, v in ships.items() if now - v.get("seen", v.get("first", now)) > STALE_AFTER_S]:
        del ships[k]


def stream_forever():
    backoff = 2
    sub = json.dumps(
        {
            "APIKey": API_KEY,
            "BoundingBoxes": subscription_boxes(),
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
            log("subscribed:", ", ".join(ENABLED), f"({len(subscription_boxes())} boxes)")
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
                if isinstance(msg, dict):
                    handle(msg)
        except Exception as e:  # noqa: BLE001 - log and reconnect on anything
            state.update(connected=False, error=str(e)[:200])
            log("stream error:", e, f"- retrying in {backoff}s")
        finally:
            if ws:
                ws.close()
        time.sleep(backoff + random.random())
        backoff = min(backoff * 2, 120)


# ---------------------------------------------------------------- anomaly scanner (time-based rules)

def receiver_alive(area: str, now: float, exclude: int) -> bool:
    """Other ships in the same area were heard in the last 2 minutes, so silence is the ship, not the receiver."""
    for t, m in reversed(area_msgs.get(area, ())):
        if now - t > 120:
            return False
        if m != exclude:
            return True
    return False


def scan_forever():
    while True:
        time.sleep(15)
        now = time.time()
        with lock:
            prune(now)
            for s in list(ships.values()):
                if "lat" not in s:
                    continue
                region, area = s.get("region"), s.get("area")
                box = PORTS[area]["box"] if area in PORTS else REGIONS.get(region, {}).get("bbox")
                if box is None:
                    continue
                silent = now - s["seen"]
                sim = simulated(region)
                GAP_S = GAP_S_DEMO if sim else GAP_S_LIVE
                LOITER_S = LOITER_S_DEMO if sim else LOITER_S_LIVE
                # ---- dark period: a regular reporter goes quiet inside coverage while others are still heard
                if "gap" not in s["flags"] and silent > GAP_S and len(s["intervals"]) >= 8:
                    regular = statistics.median(s["intervals"]) <= 60
                    deep_inside = box is not None and edge_km(s["lat"], s["lon"], box) > 4
                    if regular and deep_inside and receiver_alive(area, now, s["mmsi"]):
                        s["flags"]["gap"] = {"since": s["seen"], "lat": s["lat"], "lon": s["lon"]}
                        emit("anomaly", "medium", f"AIS gap: {ship_label(s)}",
                             f"No position for {int(silent / 60)} min, while other ships nearby are still heard. "
                             "Vessels sometimes switch AIS off; it can also be equipment or coverage. Indicator, not proof.",
                             region, area, s["mmsi"], {"rule": "ais_gap", "minutes": int(silent / 60)})
                # ---- loitering: slow for a long time, outside every port, not anchored or moored
                ss = s.get("slow_since")
                if (ss and now - ss > LOITER_S and silent < 600 and s["inport"] is None
                        and s.get("status") not in (1, 5, 6) and "loiter" not in s["flags"]):
                    s["flags"]["loiter"] = {"since": ss}
                    emit("anomaly", "low", f"Loitering: {ship_label(s)}",
                         f"Below 1.5 kn for {int((now - ss) / 60)} min outside the port areas, not reporting at anchor or moored. "
                         "Often just waiting for a berth. Indicator, not proof.",
                         region, area, s["mmsi"], {"rule": "loitering", "minutes": int((now - ss) / 60)})


# ---------------------------------------------------------------- sea conditions (Open-Meteo, no key)

def _http_json(url: str, timeout: float = 15):
    req = urllib.request.Request(url, headers={"User-Agent": "harbourgate-gatehouse/1.0 (college project)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _as_list(data):
    """Open-Meteo returns one object for one location and a list for several."""
    return data if isinstance(data, list) else [data]


def advisory(cond: dict) -> dict:
    """Simple berthing advisory from wind, waves and visibility. Demo thresholds, not port rules."""
    reasons, level = [], 0
    gust, wave, vis = cond.get("gust_kn"), cond.get("wave_m"), cond.get("visibility_m")
    checks = [
        (gust, gust is not None and gust >= 34, gust is not None and gust >= 22, f"gusts {gust:.0f} kn" if gust is not None else ""),
        (wave, wave is not None and wave >= 2.5, wave is not None and wave >= 1.5, f"waves {wave:.1f} m" if wave is not None else ""),
        (vis, vis is not None and vis < 1000, vis is not None and vis < 3000, f"visibility {vis / 1000:.1f} km" if vis is not None else ""),
    ]
    for _, red, amber, why in checks:
        if red or amber:
            level = max(level, 2 if red else 1)
            reasons.append(why)
    lv = ["green", "amber", "red"][level]
    text = {"green": "Normal operations", "amber": "Caution: pilotage and berthing may slow", "red": "Restricted: berthing likely suspended"}[lv]
    return {"level": lv, "text": text, "reasons": reasons}


def fetch_sea_once():
    ports = list(PORTS.values())
    lats = ",".join(f"{p['sea'][0]:.3f}" for p in ports)
    lons = ",".join(f"{p['sea'][1]:.3f}" for p in ports)
    marine = _as_list(_http_json(
        f"{MARINE_URL}?latitude={lats}&longitude={lons}&current=wave_height,wave_direction,wave_period,swell_wave_height,sea_surface_temperature&timezone=GMT"
    ))
    weather = _as_list(_http_json(
        f"{WEATHER_URL}?latitude={lats}&longitude={lons}&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility,weather_code&wind_speed_unit=kn&timezone=GMT"
    ))
    now = time.time()
    with lock:
        for i, p in enumerate(ports):
            m = (marine[i] if i < len(marine) else {}).get("current", {}) or {}
            w = (weather[i] if i < len(weather) else {}).get("current", {}) or {}
            cond = {
                "wave_m": m.get("wave_height"), "wave_dir": m.get("wave_direction"), "wave_period_s": m.get("wave_period"),
                "swell_m": m.get("swell_wave_height"), "sea_temp_c": m.get("sea_surface_temperature"),
                "wind_kn": w.get("wind_speed_10m"), "wind_dir": w.get("wind_direction_10m"), "gust_kn": w.get("wind_gusts_10m"),
                "visibility_m": w.get("visibility"), "air_temp_c": w.get("temperature_2m"), "weather_code": w.get("weather_code"),
                "observed": w.get("time") or m.get("time"), "fetched": int(now),
            }
            adv = advisory(cond)
            old = sea.get(p["id"], {}).get("advisory", {}).get("level")
            sea[p["id"]] = {"conditions": cond, "advisory": adv, "error": None}
            if old and old != adv["level"]:
                sev = {"green": "info", "amber": "low", "red": "medium"}[adv["level"]]
                emit("sea", sev, f"{p['name']}: berthing advisory {old} → {adv['level']}",
                     f"{adv['text']}" + (f" ({', '.join(adv['reasons'])})" if adv["reasons"] else ""), p["region"], p["id"], data={"level": adv["level"]})


def sea_forever():
    while True:
        try:
            fetch_sea_once()
            log("sea conditions updated for", len(PORTS), "ports")
            wait = SEA_INTERVAL_S
        except Exception as e:  # noqa: BLE001
            with lock:
                for pid in PORTS:
                    sea.setdefault(pid, {"conditions": None, "advisory": None})["error"] = str(e)[:120]
            log("sea conditions error:", e)
            wait = 120
        time.sleep(wait)


# ---------------------------------------------------------------- threat feed (Nginx access log over UDP syslog)

PROBE = re.compile(
    r"(\.env|\.git|\.svn|\.aws|\.ssh|\.htaccess|\.ds_store|wp-|wordpress|xmlrpc|phpmyadmin|pma|adminer|\.php|cgi-bin|"
    r"/admin|/administrator|/login|/manager|/actuator|/console/|/solr|/jenkins|/hudson|/boaform|/hnap|/setup|/shell|"
    r"/vendor/|/owa|/autodiscover|/ecp|/remote|/telescope|/debug|/server-status|/config\.|/backup|\.sql|\.bak|"
    r"/etc/passwd|\.\./|%2e%2e|/bin/sh|eval\(|union.+select|<script|/sdk|/geoserver|/druid|/cf_scripts|/HNAP1|/goform)",
    re.IGNORECASE,
)
SCANNER_UA = re.compile(r"(zgrab|masscan|nmap|sqlmap|nikto|nuclei|censys|shodan|internet-measurement|expanse|"
                        r"l9explore|l9tcpid|httpx|go-http-client|python-requests|libredtail|fuzz|dirbuster|gobuster|wpscan)", re.IGNORECASE)
CATEGORY = {
    "probe": "Probing for secrets or admin pages",
    "rate_limited": "Rate limit hit (HTTP 429)",
    "method_denied": "Method blocked (HTTP 403)",
    "malformed": "Malformed request",
    "scanner": "Known scanner",
}

threat = {
    "day": None, "counts": collections.Counter(), "legit": 0, "total": 0,
    "buckets": collections.deque(maxlen=72),  # 5-minute buckets, 6 h
    "paths": collections.Counter(), "ips": set(), "recent": collections.deque(maxlen=60),
    "last_event": {}, "minute": [0, 0], "listening": False, "started": time.time(),
}


def mask_ip(ip: str) -> str:
    if ":" in ip:
        parts = ip.split(":")
        return ":".join(parts[:2]) + ":xxxx::"
    p = ip.split(".")
    return f"{p[0]}.{p[1]}.xx.xx" if len(p) == 4 else "masked"


def classify(rec: dict) -> str | None:
    status, method = rec.get("s", 0), rec.get("m", "")
    path, ua = rec.get("u", ""), rec.get("ua", "")
    if status == 429:
        return "rate_limited"
    if status == 403 and method not in ("GET", "HEAD"):
        return "method_denied"
    if PROBE.search(path):
        return "probe"
    if status in (400, 408, 414, 444, 494) or (method and not method.isalpha()):
        return "malformed"
    if SCANNER_UA.search(ua):
        return "scanner"
    if status == 403:
        return "method_denied"
    return None


def _bucket(now):
    key = int(now // 300) * 300
    b = threat["buckets"]
    if not b or b[-1]["t"] != key:
        b.append({"t": key, "blocked": 0, "legit": 0})
    return b[-1]


def threat_record(rec: dict, now: float | None = None):
    now = now or time.time()
    ip = str(rec.get("ip", ""))
    if ip.startswith("127.") or ip == "::1":
        return
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with lock:
        if threat["day"] != day:
            threat.update(day=day, counts=collections.Counter(), legit=0, total=0, paths=collections.Counter(), ips=set())
        threat["total"] += 1
        cat = classify(rec)
        bucket = _bucket(now)
        if cat is None:
            threat["legit"] += 1
            bucket["legit"] += 1
            return
        bucket["blocked"] += 1
        threat["counts"][cat] += 1
        path = "".join(ch for ch in str(rec.get("u", "")).split("?", 1)[0] if 32 <= ord(ch) < 127)[:60] or "/"
        threat["paths"][path] += 1
        threat["ips"].add(ip)
        item = {"ts": round(now), "ip": mask_ip(ip), "category": cat, "label": CATEGORY[cat], "method": str(rec.get("m", ""))[:8],
                "path": path, "status": rec.get("s"), "agent": "".join(ch for ch in str(rec.get("ua", "")) if 32 <= ord(ch) < 127)[:60]}
        threat["recent"].append(item)
        # events to the app: at most one per IP+category per minute and 20 per minute overall
        m = int(now // 60)
        if threat["minute"][0] != m:
            threat["minute"] = [m, 0]
        k = (ip, cat)
        if now - threat["last_event"].get(k, 0) > 60 and threat["minute"][1] < 20:
            threat["last_event"][k] = now
            threat["minute"][1] += 1
            if len(threat["last_event"]) > 5000:
                threat["last_event"].clear()
            st = rec.get("s") or 0
            verb = "Blocked" if st in (400, 403, 408, 414, 429, 444, 494) else ("Probe found nothing" if st == 404 else "Detected")
            emit("threat", "medium" if cat in ("probe", "scanner") else "low", f"{verb}: {CATEGORY[cat]}",
                 f"{item['ip']} {item['method']} {path} → HTTP {item['status']}", data={k2: item[k2] for k2 in ("ip", "category", "path", "status", "method")})


def threat_listener():
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.bind(("127.0.0.1", THREAT_PORT))
    except OSError as e:
        log("threat feed: cannot listen on udp", THREAT_PORT, e)
        return
    threat["listening"] = True
    log(f"threat feed listening on udp 127.0.0.1:{THREAT_PORT}")
    while True:
        try:
            data, _ = sock.recvfrom(8192)
            text = data.decode("utf-8", "replace")
            i = text.find("{")
            if i < 0:
                continue
            rec = json.loads(text[i:])
            if isinstance(rec, dict):
                threat_record(rec)
        except (ValueError, OSError):
            continue


def threats_view() -> dict:
    with lock:
        now = time.time()
        _bucket(now)
        series = list(threat["buckets"])[-36:]
        blocked = sum(threat["counts"].values())
        return {
            "listening": threat["listening"],
            "day": threat["day"] or datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "total": threat["total"], "legit": threat["legit"], "blocked": blocked,
            "unique_sources": len(threat["ips"]),
            "by_category": [{"category": c, "label": CATEGORY[c], "count": n} for c, n in threat["counts"].most_common()],
            "top_paths": [{"path": p, "count": n} for p, n in threat["paths"].most_common(8)],
            "series": series,
            "recent": list(reversed(threat["recent"]))[:40],
            "note": "Only requests that reached Nginx on port 80. Connections to other ports are dropped by the security group before any software sees them.",
        }


# ---------------------------------------------------------------- push events to the private app

def push_forever():
    if not APP_URL:
        log("P08_APP_URL not set: events stay on the gatehouse (/events)")
        return
    url = APP_URL + "/events/ingest"
    backoff = 3
    while True:
        time.sleep(backoff)
        with lock:
            batch = [outbox[i] for i in range(min(len(outbox), 100))]
        if not batch:
            backoff = 3
            continue
        body = json.dumps({"source": "gatehouse", "events": batch}).encode()
        req = urllib.request.Request(url, data=body, method="POST", headers={"Content-Type": "application/json", "X-P08-Source": "gatehouse"})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                r.read()
            with lock:
                for _ in batch:
                    if outbox:
                        outbox.popleft()
                push_state.update(ok=True, last_ok=int(time.time()), error=None, sent=push_state["sent"] + len(batch))
            backoff = 1 if len(outbox) else 3
        except (urllib.error.URLError, OSError, ValueError) as e:
            push_state.update(ok=False, error=str(e)[:120])
            backoff = min(backoff * 2, 60)


# ---------------------------------------------------------------- Norway: Kystverket open AIS (raw NMEA over TCP)

_SIX = "@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_ !\"#$%&'()*+,-./0123456789:;<=>?"


def _bits(payload: str, fill: int = 0) -> str:
    out = []
    for ch in payload:
        v = ord(ch) - 48
        if v > 40:
            v -= 8
        if not 0 <= v < 64:
            raise ValueError("bad payload character")
        out.append(format(v, "06b"))
    b = "".join(out)
    return b[: len(b) - fill] if fill else b


def _u(b: str, start: int, n: int) -> int:
    seg = b[start:start + n]
    return int(seg, 2) if len(seg) == n else -1


def _s(b: str, start: int, n: int) -> int | None:
    v = _u(b, start, n)
    if v < 0:
        return None
    return v - (1 << n) if v >= 1 << (n - 1) else v


def _txt(b: str, start: int, chars: int) -> str:
    out = []
    for i in range(chars):
        v = _u(b, start + 6 * i, 6)
        if v < 0:
            break
        out.append(_SIX[v])
    return " ".join("".join(out).replace("@", " ").split())


def decode_ais(b: str) -> dict | None:
    """Decode the AIS message types we use (1-3, 5, 18, 19, 24). Returns None for others."""
    t = _u(b, 0, 6)
    if t < 0:
        return None
    mmsi = _u(b, 8, 30)
    if t in (1, 2, 3, 18, 19):
        a = t in (1, 2, 3)
        sog = _u(b, 50 if a else 46, 10)
        lon = _s(b, 61 if a else 57, 28)
        lat = _s(b, 89 if a else 85, 27)
        cog = _u(b, 116 if a else 112, 12)
        hdg = _u(b, 128 if a else 124, 9)
        if lon is None or lat is None:
            return None
        lon, lat = lon / 600000.0, lat / 600000.0
        if abs(lat) > 90 or abs(lon) > 180:  # 91 / 181 mean "not available"
            return None
        out = {"type": t, "mmsi": mmsi, "lat": lat, "lon": lon,
               "sog": sog / 10.0 if 0 <= sog < 1023 else None, "cog": cog / 10.0 if 0 <= cog < 3600 else None,
               "heading": hdg if 0 <= hdg < 360 else None, "status": _u(b, 38, 4) if a else None, "cls": "A" if a else "B"}
        if t == 19:
            out["name"] = _txt(b, 143, 20)
            out["ship_type"] = _u(b, 263, 8)
            out["length"] = max(0, _u(b, 271, 9)) + max(0, _u(b, 280, 9))
        return out
    if t == 5:
        return {"type": 5, "mmsi": mmsi, "callsign": _txt(b, 70, 7), "name": _txt(b, 112, 20), "ship_type": _u(b, 232, 8),
                "length": max(0, _u(b, 240, 9)) + max(0, _u(b, 249, 9)), "dest": _txt(b, 302, 20)}
    if t == 24:
        part = _u(b, 38, 2)
        if part == 0:
            return {"type": 24, "mmsi": mmsi, "name": _txt(b, 40, 20)}
        if part == 1:
            return {"type": 24, "mmsi": mmsi, "ship_type": _u(b, 40, 8), "callsign": _txt(b, 90, 7),
                    "length": max(0, _u(b, 132, 9)) + max(0, _u(b, 141, 9))}
    return None


class NmeaAssembler:
    """Joins multi-sentence AIS messages (type 5 is usually two sentences)."""

    def __init__(self):
        self.parts: dict = {}

    def feed(self, line: str) -> str | None:
        line = line.strip()
        if line.startswith("\\"):  # optional tag block: \s:...,c:...*hh\!AIVDM,...
            end = line.find("\\", 1)
            line = line[end + 1:] if end > 0 else line
        if not line.startswith("!") or "VDM," not in line[:8]:
            return None
        body = line[1:].split("*", 1)[0]
        f = body.split(",")
        if len(f) < 7:
            return None
        try:
            total, num = int(f[1]), int(f[2])
            fill = int(f[6] or 0)
        except ValueError:
            return None
        payload = f[5]
        if total == 1:
            return _bits(payload, fill)
        key = (f[3], f[4], total)
        now = time.time()
        if num == 1:
            self.parts[key] = {"t": now, "payloads": [payload]}
        elif key in self.parts and len(self.parts[key]["payloads"]) == num - 1:
            self.parts[key]["payloads"].append(payload)
        else:
            return None
        if num == total:
            data = self.parts.pop(key)
            return _bits("".join(data["payloads"]), fill)
        if len(self.parts) > 200:  # drop stale halves
            for k in [k for k, v in self.parts.items() if now - v["t"] > 30]:
                self.parts.pop(k, None)
        return None


def handle_decoded(m: dict, region: str, st: dict, now: float):
    """Feed one decoded AIS message from an open-data feed into the shared ship table."""
    with lock:
        st["messages"] += 1
        st["last_message"] = now
        mmsi = m["mmsi"]
        if "lat" in m:
            ingest_position(mmsi, m["lat"], m["lon"], m.get("sog"), m.get("cog"), m.get("heading"), m.get("status"),
                            m.get("cls", "A"), m.get("name", ""), now, region)
            if m.get("name") or m.get("ship_type"):
                ingest_static(mmsi, m.get("name", ""), m.get("ship_type") or None, "", m.get("length") or None, "", now)
        elif mmsi in ships:  # static data: keep only for ships we are already following in a port area
            ingest_static(mmsi, m.get("name", ""), m.get("ship_type") or None, m.get("dest", ""), m.get("length") or None,
                          m.get("callsign", ""), now)
        if len(ships) > MAX_SHIPS * 2:
            prune(now)


def norway_forever():
    st = feeds["kystverket"]
    backoff = 2
    while True:
        sock = None
        try:
            log(f"norway: connecting to Kystverket {NORWAY_HOST}:{NORWAY_PORT}")
            sock = socket.create_connection((NORWAY_HOST, NORWAY_PORT), timeout=20)
            sock.settimeout(120)
            st.update(connected=True, error=None, since=time.time())
            backoff = 2
            asm = NmeaAssembler()
            buf = b""
            while True:
                chunk = sock.recv(65536)
                if not chunk:
                    raise ConnectionError("stream closed")
                buf += chunk
                if len(buf) > 1_000_000:
                    buf = buf[-100_000:]
                *lines, buf = buf.split(b"\n")
                now = time.time()
                for raw in lines:
                    try:
                        bits = asm.feed(raw.decode("ascii", "replace"))
                        m = decode_ais(bits) if bits else None
                    except ValueError:
                        continue
                    if m:
                        handle_decoded(m, "norway", st, now)
        except Exception as e:  # noqa: BLE001
            st.update(connected=False, error=str(e)[:160])
            log("norway feed error:", e, f"- retrying in {backoff}s")
        finally:
            if sock:
                try:
                    sock.close()
                except OSError:
                    pass
        time.sleep(backoff + random.random())
        backoff = min(backoff * 2, 120)


# ---------------------------------------------------------------- Finland: Digitraffic open AIS (HTTPS, gzip required)

def _digitraffic(path: str):
    import gzip
    req = urllib.request.Request(DIGITRAFFIC_URL + path, headers={
        "Accept-Encoding": "gzip", "Digitraffic-User": "HarbourGate/college-project", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        data = r.read()
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return json.loads(data.decode("utf-8"))


def baltic_forever():
    st = feeds["digitraffic"]
    ports = REGIONS["baltic"]["ports"]
    last_meta = 0.0
    since = int((time.time() - 15 * 60) * 1000)  # first poll: the last 15 minutes
    seen_ts: dict[int, int] = {}
    while True:
        try:
            now = time.time()
            if now - last_meta > 300:  # names, types, destinations every 5 minutes
                meta = _digitraffic("/vessels" + (f"?from={int((last_meta - 60) * 1000)}" if last_meta else ""))
                with lock:
                    for v in meta if isinstance(meta, list) else []:
                        mmsi = v.get("mmsi")
                        if not mmsi or mmsi not in ships:
                            st.setdefault("meta", {})[mmsi] = v
                            continue
                        _baltic_static(v, now)
                    if len(st.get("meta", {})) > 20000:
                        st["meta"] = {}
                last_meta = now
            newest = since
            count = 0
            for p in ports:
                b = p["box"]
                clat, clon = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
                radius = int(max(km(clat, clon, b[0], b[1]), km(clat, clon, b[2], b[3]))) + 1
                data = _digitraffic(f"/locations?latitude={clat:.3f}&longitude={clon:.3f}&radius={radius}&from={since}")
                for feat in (data.get("features") or []) if isinstance(data, dict) else []:
                    props = feat.get("properties") or {}
                    coords = (feat.get("geometry") or {}).get("coordinates") or [None, None]
                    mmsi = feat.get("mmsi") or props.get("mmsi")
                    ts = int(props.get("timestampExternal") or 0)
                    if not mmsi or coords[0] is None or seen_ts.get(mmsi) == ts:
                        continue
                    seen_ts[mmsi] = ts
                    newest = max(newest, ts)
                    hdg = props.get("heading")
                    m = {"mmsi": int(mmsi), "lon": float(coords[0]), "lat": float(coords[1]), "sog": props.get("sog"),
                         "cog": props.get("cog"), "heading": hdg if hdg is not None and hdg < 360 else None,
                         "status": props.get("navStat"), "cls": "A"}
                    handle_decoded(m, "baltic", st, time.time())
                    count += 1
                    with lock:
                        v = st.get("meta", {}).pop(int(mmsi), None)
                        if v and int(mmsi) in ships:
                            _baltic_static(v, time.time())
            if len(seen_ts) > 20000:
                seen_ts.clear()
            since = max(since, newest - 60_000)  # overlap a minute so nothing is missed
            st.update(connected=True, error=None, since=st["since"] or time.time())
            if count == 0:
                st["last_poll"] = time.time()
            time.sleep(20)
        except Exception as e:  # noqa: BLE001
            st.update(connected=False, error=str(e)[:160])
            log("baltic feed error:", e)
            time.sleep(60)


def _baltic_static(v: dict, now: float):
    a, b = v.get("referencePointA") or 0, v.get("referencePointB") or 0
    ingest_static(int(v["mmsi"]), _clean_name(v.get("name")), v.get("shipType") or None, _clean_name(v.get("destination")),
                  (a + b) or None, _clean_name(v.get("callSign")), now)


# ---------------------------------------------------------------- demo traffic (clearly labelled)

DEMO_ROUTES = [
    # (name, mmsi, type, length, waypoints [(lat, lon)], knots, behaviour)
    ("DEMO CONTAINER A", 999000000, 71, 300, [(-34.12, 151.42), (-34.02, 151.28), (-34.005, 151.235), (-33.975, 151.215)], 11, None),
    ("DEMO CONTAINER B", 999000001, 70, 260, [(-33.975, 151.215), (-34.003, 151.24), (-34.06, 151.33), (-34.18, 151.45)], 12, None),
    ("DEMO TANKER", 999000002, 80, 180, [(-33.70, 151.48), (-33.86, 151.38), (-34.00, 151.30), (-34.02, 151.26)], 9, None),
    ("DEMO CRUISE", 999000003, 60, 290, [(-33.90, 151.48), (-33.85, 151.33), (-33.838, 151.29), (-33.852, 151.225)], 10, None),
    ("DEMO PILOT", 999000004, 50, 20, [(-34.00, 151.25), (-34.04, 151.32), (-34.00, 151.25)], 18, None),
    ("DEMO TUG 1", 999000005, 52, 32, [(-33.99, 151.215), (-34.002, 151.236), (-33.99, 151.215)], 7, None),
    ("DEMO FERRY", 999000006, 69, 70, [(-33.80, 151.287), (-33.84, 151.27), (-33.861, 151.212)], 15, None),
    ("DEMO FISHING", 999000007, 30, 25, [(-33.95, 151.36), (-33.92, 151.40), (-33.97, 151.42), (-33.95, 151.36)], 5, None),
    ("DEMO YACHT", 999000008, 36, 14, [(-33.82, 151.27), (-33.78, 151.33), (-33.83, 151.36), (-33.82, 151.27)], 6, None),
    ("DEMO BULK", 999000009, 70, 230, [(-34.15, 151.30), (-33.90, 151.42), (-33.72, 151.45)], 10, None),
    ("DEMO DARK", 999000010, 70, 190, [(-33.93, 151.36), (-34.06, 151.36), (-33.93, 151.36)], 9, "dark"),
    ("DEMO LOITER", 999000011, 80, 150, [(-33.90, 151.43), (-33.903, 151.432), (-33.90, 151.43)], 0.6, "loiter"),
    ("DEMO SPOOF", 999000012, 70, 210, [(-34.08, 151.40), (-33.98, 151.44), (-34.08, 151.40)], 10, "jump"),
    ("DEMO ALIAS", 999000013, 70, 170, [(-33.76, 151.40), (-33.80, 151.46), (-33.76, 151.40)], 8, "alias"),
    # India
    ("DEMO NHAVA SHEVA EXPRESS", 999000020, 71, 330, [(18.75, 72.62), (18.88, 72.80), (18.94, 72.90), (18.95, 72.95)], 12, None),
    ("DEMO ARABIAN TANKER", 999000021, 80, 240, [(18.95, 72.93), (18.86, 72.74), (18.70, 72.56)], 11, None),
    ("DEMO MUMBAI TUG", 999000022, 52, 30, [(18.93, 72.86), (18.95, 72.93), (18.93, 72.86)], 6, None),
    ("DEMO KUTCH BULKER", 999000023, 70, 230, [(22.50, 69.45), (22.65, 69.62), (22.74, 69.70)], 10, None),
    ("DEMO MUNDRA FEEDER", 999000024, 71, 180, [(22.74, 69.70), (22.62, 69.85), (22.45, 70.05)], 11, None),
    ("DEMO COROMANDEL BOX", 999000025, 71, 290, [(12.95, 80.55), (13.10, 80.40), (13.17, 80.31)], 12, None),
    ("DEMO ENNORE COLLIER", 999000026, 70, 220, [(13.40, 80.60), (13.30, 80.42), (13.25, 80.34)], 9, None),
    ("DEMO CHENNAI LOITER", 999000027, 80, 160, [(13.02, 80.48), (13.023, 80.483), (13.02, 80.48)], 0.5, "loiter"),
    ("DEMO MALABAR FEEDER", 999000028, 71, 170, [(9.80, 76.00), (9.92, 76.18), (9.97, 76.25)], 10, None),
    ("DEMO VIZAG ORE", 999000029, 70, 250, [(17.50, 83.50), (17.62, 83.38), (17.69, 83.28)], 9, None),
    ("DEMO HOOGHLY PILOT", 999000030, 50, 22, [(21.50, 88.10), (21.80, 88.07), (22.03, 88.09)], 14, None),
    ("DEMO HALDIA DARK", 999000031, 80, 180, [(21.55, 88.15), (21.85, 88.12), (21.55, 88.15)], 9, "dark"),
    # Norway (used only while the Kystverket stream is unreachable)
    ("DEMO HURTIGRUTEN", 999000040, 60, 136, [(60.55, 4.90), (60.47, 5.10), (60.41, 5.29)], 15, None),
    ("DEMO BERGEN FERRY", 999000041, 60, 110, [(60.40, 5.30), (60.35, 5.12), (60.30, 4.95)], 14, None),
    ("DEMO NORDIC LOITER", 999000042, 80, 180, [(60.25, 4.92), (60.252, 4.924), (60.25, 4.92)], 0.5, "loiter"),
    ("DEMO COLOR LINE", 999000043, 60, 224, [(59.50, 10.58), (59.72, 10.57), (59.89, 10.73)], 18, None),
    ("DEMO OSLO TUG", 999000044, 52, 30, [(59.90, 10.73), (59.87, 10.68), (59.90, 10.73)], 7, None),
    ("DEMO STAVANGER SUPPLY", 999000045, 70, 90, [(58.88, 5.40), (58.94, 5.58), (58.975, 5.72)], 11, None),
    ("DEMO ARCTIC TRAWLER", 999000046, 30, 60, [(69.52, 18.70), (69.60, 18.86), (69.65, 18.95)], 9, None),
    ("DEMO FJORD DARK", 999000047, 80, 150, [(59.60, 10.55), (59.80, 10.60), (59.60, 10.55)], 9, "dark"),
    # Finland / Gulf of Finland (used only while Digitraffic is unreachable)
    ("DEMO SILJA FERRY", 999000050, 60, 203, [(60.00, 24.95), (60.10, 24.96), (60.16, 24.955)], 18, None),
    ("DEMO VUOSAARI BOX", 999000051, 71, 210, [(60.02, 25.35), (60.12, 25.24), (60.20, 25.19)], 12, None),
    ("DEMO TALLINK SHUTTLE", 999000052, 60, 212, [(59.60, 24.70), (59.52, 24.74), (59.45, 24.76)], 20, None),
    ("DEMO TURKU FEEDER", 999000053, 71, 140, [(60.26, 21.80), (60.38, 22.02), (60.44, 22.20)], 10, None),
    ("DEMO KOTKA BULKER", 999000054, 70, 190, [(60.33, 26.80), (60.41, 26.90), (60.46, 26.95)], 9, None),
    ("DEMO BALTIC ALIAS", 999000055, 80, 160, [(60.05, 25.10), (60.08, 25.30), (60.05, 25.10)], 8, "alias"),
]


def _route_pos(wps, kn, t, phase, speedup=40):
    if wps[0] != wps[-1]:  # sail there and back, so demo ships never teleport (that would look like a position jump)
        wps = list(wps) + list(reversed(wps[:-1]))
    legs = list(zip(wps, wps[1:]))
    lens = [math.dist((a[0], a[1] * 0.83), (b[0], b[1] * 0.83)) * 60 for a, b in legs]  # nm
    total = sum(lens) or 1
    d = ((t / 3600) * max(kn, 0.5) * speedup + phase) % total  # sped up 40x so movement is visible
    for (a, b), ln in zip(legs, lens):
        if d <= ln:
            f = d / ln if ln else 0
            return a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, bearing(a[0], a[1], b[0], b[1])
        d -= ln
    a = wps[-1]
    return a[0], a[1], 0.0


DEMO_MMSIS = {r[1] for r in DEMO_ROUTES}


def demo_forever():  # noqa: C901
    """Clearly-labelled simulated ships for every region that has no live data right now."""
    t0 = time.time()
    jumped = {}
    if DEMO:
        state.update(connected=True, since=t0)
    while True:
        now = time.time()
        t = now - t0
        with lock:
            for i, (name, mmsi, typ, length, wps, kn, beh) in enumerate(DEMO_ROUTES):
                if beh == "dark" and (t + i * 40) % 600 > 380:  # silent ~3.5 of every 10 minutes
                    continue
                # the "dark" ship sails at true speed, so its silent spell never looks like a jump
                lat, lon, crs = _route_pos(wps, kn, t, i * 1.7, 1 if beh == "dark" else 40)
                period = int(t // 420)
                if beh == "jump" and t > 60 and jumped.get(mmsi) != period:  # one impossible report every 7 minutes
                    jumped[mmsi] = period
                    lat, lon = lat + 0.18, lon - 0.05
                region, _ = locate(lat, lon)
                if region is None:
                    continue
                if not simulated(region):  # this region is live: drop its demo ships
                    if mmsi in ships:
                        del ships[mmsi]
                    continue
                dest = "IN NSA" if region == "india" and "NHAVA" in name else ("AU BTB" if "CONTAINER" in name else ("IN" if region == "india" else "AU SYD"))
                if mmsi not in ships or int(t) % 60 < 3:
                    nm = name + ("-II" if beh == "alias" and (t // 270) % 2 else "")
                    ingest_static(mmsi, nm, typ, dest, length, f"DEMO{i:02d}", now)
                ingest_position(mmsi, lat, lon, float(kn), crs, int(crs), 0, "A", name, now, region)
            state.update(last_message=now, messages=state["messages"] + 1)
        time.sleep(2)


# ---------------------------------------------------------------- views

NAV_DONE = {1, 5, 6}


def eta_for(s) -> dict | None:
    if s.get("inport") or (s.get("sog") or 0) < 3 or s.get("cog") is None or s.get("region") not in REGIONS:
        return None
    best = None
    for p in REGIONS[s["region"]]["ports"]:
        d = km(s["lat"], s["lon"], p["lat"], p["lon"]) - p["r_km"]
        if d < 0.5 or d > 400:
            continue
        diff = abs((bearing(s["lat"], s["lon"], p["lat"], p["lon"]) - s["cog"] + 540) % 360 - 180)
        if diff > 25:
            continue
        minutes = d / (s["sog"] * 1.852) * 60
        if best is None or minutes < best["minutes"]:
            best = {"port": p["id"], "port_name": p["name"], "minutes": int(minutes), "km": round(d, 1)}
    return best


def coverage(pid: str, now: float) -> dict:
    key = "sydney" if PORTS.get(pid, {}).get("region") == "sydney" else pid  # Sydney is one shared area
    msgs = area_msgs.get(key, ())
    last = msgs[-1][0] if msgs else None
    ships15 = {m for t, m in msgs if now - t < 900}
    ships60 = {m for t, m in msgs if now - t < 3600}
    msgs10 = sum(1 for t, _ in msgs if now - t < 600)
    if len(ships15) >= 3 and last and now - last < 300:
        level = "live"
    elif ships60:
        level = "sparse"
    else:
        level = "none"
    return {"level": level, "ships_15m": len(ships15), "ships_60m": len(ships60), "msgs_10m": msgs10, "last": int(last) if last else None}


def port_view(p: dict, now: float) -> dict:
    sv = sea.get(p["id"], {})
    in_port = [s for s in ships.values() if s.get("inport") == p["id"] and now - s.get("seen", 0) < STALE_AFTER_S]
    return {
        "id": p["id"], "name": p["name"], "region": p["region"], "country": p["country"], "lat": p["lat"], "lon": p["lon"],
        "r_km": p["r_km"], "box": p["box"], "coverage": coverage(p["id"], now), "in_port": len(in_port),
        "sea": sv.get("conditions"), "advisory": sv.get("advisory"), "sea_error": sv.get("error"),
    }


def ship_item(s, now) -> dict:
    item = {k: s.get(k) for k in ("mmsi", "name", "lat", "lon", "sog", "cog", "heading", "status", "type", "dest", "length", "callsign", "inport", "area")}
    item = {k: v for k, v in item.items() if v is not None}
    item["class"] = s.get("cls", "A")
    item["age"] = int(now - s["seen"])
    item["alerts"] = sorted(k for k in s["flags"] if k != "badmmsi") + (["invalid_mmsi"] if "badmmsi" in s["flags"] else [])
    eta = eta_for(s)
    if eta:
        item["eta"] = eta
    tail = list(s["track"])[-12:]
    if len(tail) >= 2:
        item["tail"] = [[a, b] for a, b, _ in tail]
    return item


def region_view(rid: str) -> dict:
    now = time.time()
    reg = REGIONS[rid]
    with lock:
        prune(now)
        out = [ship_item(s, now) for s in ships.values() if s.get("region") == rid and "lat" in s]
        out.sort(key=lambda s: s["age"])
        ports = [port_view(dict(p, region=rid), now) for p in reg["ports"]]
        evs = [e for e in reversed(recent_events) if e["region"] == rid]
        alerts = [e for e in evs if e["kind"] in ("anomaly", "resume")][:30]
        calls = [e for e in evs if e["kind"] in ("arrival", "departure")][:30]
    sim = simulated(rid)
    st = state if sim else src_state(rid)
    return {
        "region": rid, "label": reg["label"], "bbox": reg["bbox"],
        "source": "simulated" if sim else SOURCE[rid], "source_label": SOURCE_LABEL[SOURCE[rid]], "demo": sim,
        "live_source": SOURCE[rid], "live_error": src_state(rid)["error"] if rid in ("norway", "baltic") else None,
        "connected": st["connected"], "error": None if sim else st["error"],
        "updated": int(st["last_message"]) if st["last_message"] else None, "messages": st["messages"],
        "ships": out[:MAX_SHIPS], "ports": ports, "alerts": alerts, "calls": calls,
        "thresholds": {"gap_min": (GAP_S_DEMO if sim else GAP_S_LIVE) / 60, "loiter_min": (LOITER_S_DEMO if sim else LOITER_S_LIVE) / 60, "jump_kn": JUMP_KN},
    }


def ship_view(mmsi: int) -> tuple[int, dict]:
    now = time.time()
    with lock:
        s = ships.get(mmsi)
        if not s or "lat" not in s:
            return 404, {"error": "ship not in view"}
        item = ship_item(s, now)
        item["track"] = [[a, b, t] for a, b, t in s["track"]]
        item["first_seen"] = int(s["first"])
        item["names"] = [n for n, _ in s["names"].most_common(5)]
        item["events"] = [e for e in reversed(recent_events) if e.get("mmsi") == mmsi][:20]
    return 200, item


# ---------------------------------------------------------------- persistence (port calls, threat counters)

def _state_file():
    return os.path.join(STATE_DIR, "gatehouse.json") if STATE_DIR else None


def save_state_forever():
    path = _state_file()
    if not path:
        return
    while True:
        time.sleep(60)
        with lock:
            data = {"events": list(recent_events)[-300:], "seq": _event_seq[0],
                    "threat": {"day": threat["day"], "counts": dict(threat["counts"]), "legit": threat["legit"], "total": threat["total"],
                               "paths": dict(threat["paths"].most_common(50)), "recent": list(threat["recent"]), "buckets": list(threat["buckets"])}}
        try:
            tmp = path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f)
            os.replace(tmp, path)
        except OSError as e:
            log("state save failed:", e)


def load_state():
    path = _state_file()
    if not path or not os.path.exists(path):
        return
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        recent_events.extend(data.get("events", []))
        _event_seq[0] = int(data.get("seq", 0))
        t = data.get("threat", {})
        if t.get("day") == datetime.now(timezone.utc).strftime("%Y-%m-%d"):
            threat.update(day=t["day"], counts=collections.Counter(t.get("counts", {})), legit=t.get("legit", 0), total=t.get("total", 0),
                          paths=collections.Counter(t.get("paths", {})))
            threat["recent"].extend(t.get("recent", []))
            threat["buckets"].extend(t.get("buckets", []))
        log("restored", len(recent_events), "events from", path)
    except (OSError, ValueError) as e:
        log("state load failed:", e)


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "harbourgate-gatehouse"
    sys_version = ""

    def log_message(self, *_):
        pass

    def _json(self, code: int, body: dict):
        data = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urlparse(self.path)
        path = u.path.rstrip("/")
        q = parse_qs(u.query)
        if path in ("", "/health"):
            srcs = {rid: {"source": SOURCE[rid], "showing": "demo" if simulated(rid) else "live", "connected": src_state(rid)["connected"],
                          "messages": src_state(rid)["messages"], "error": src_state(rid)["error"]} for rid in ENABLED}
            return self._json(200, {"ok": True, "demo": DEMO, "regions": ENABLED, "sources": srcs, "push": push_state,
                                    "threat_listening": threat["listening"]})
        if path == "/ais":
            rid = (q.get("region") or ["sydney"])[0]
            if rid not in ENABLED:
                return self._json(404, {"error": f"region not enabled: {rid[:20]}"})
            return self._json(200, region_view(rid))
        if path == "/ship":
            try:
                mmsi = int((q.get("mmsi") or ["0"])[0])
            except ValueError:
                return self._json(400, {"error": "mmsi must be a number"})
            return self._json(*ship_view(mmsi))
        if path == "/ports":
            now = time.time()
            with lock:
                ports = [port_view(p, now) for p in PORTS.values()]
            return self._json(200, {"demo": DEMO, "regions": ENABLED, "ports": ports, "sea_source": "Open-Meteo (open-meteo.com, CC BY 4.0)", "sea_on": SEA_ON})
        if path == "/threats":
            return self._json(200, threats_view())
        if path == "/events":
            try:
                after = int((q.get("after") or ["0"])[0])
            except ValueError:
                after = 0
            with lock:
                evs = [e for e in recent_events if e["seq"] > after][-100:]
            return self._json(200, {"events": evs, "source": "gatehouse"})
        return self._json(404, {"error": "not found"})

    def do_POST(self):
        self._json(405, {"error": "method not allowed"})

    do_PUT = do_DELETE = do_PATCH = do_POST


# ---------------------------------------------------------------- coverage test (run on your own computer)

def coverage_test(minutes: float):
    global API_KEY
    key = API_KEY or getpass.getpass("aisstream.io API key (hidden): ").strip()
    if not key:
        sys.exit("No key given.")
    API_KEY = key
    boxes = {p["id"]: p for p in PORTS.values() if p["region"] == "india"}
    if "sydney" in ENABLED:
        boxes["sydney"] = {"name": "Sydney (reference)", "box": REGIONS["sydney"]["bbox"]}
    seen = {k: set() for k in boxes}
    count = collections.Counter()
    sub = json.dumps({"APIKey": key, "BoundingBoxes": [[[b["box"][0], b["box"][1]], [b["box"][2], b["box"][3]]] for b in boxes.values()],
                      "FilterMessageTypes": ["PositionReport", "StandardClassBPositionReport"]}).encode()
    end = time.time() + minutes * 60
    print(f"Listening for {minutes:g} min to {len(boxes)} port areas. Press Ctrl+C to stop early.\n")
    ws = WebSocket(STREAM_URL)
    ws.sock.settimeout(30)
    ws.send(sub)
    last_print = 0.0
    try:
        while time.time() < end:
            try:
                raw = ws.recv()
            except socket.timeout:
                raw = b"{}"
            if raw is None:
                print("Server closed the stream (check the key).")
                break
            try:
                msg = json.loads(raw.decode())
            except ValueError:
                continue
            if isinstance(msg, dict) and _get(msg, "error"):
                print("aisstream error:", _get(msg, "error"))
                break
            meta = _get(msg, "MetaData", default={}) or {}
            lat, lon, mmsi = _get(meta, "latitude"), _get(meta, "longitude"), _get(meta, "MMSI")
            if lat is not None and mmsi:
                for k, b in boxes.items():
                    if in_box(lat, lon, b["box"]):
                        seen[k].add(mmsi)
                        count[k] += 1
            if time.time() - last_print > 30:
                last_print = time.time()
                left = int((end - time.time()) / 60)
                print(f"  ... {left} min left: " + ", ".join(f"{boxes[k]['name']} {len(seen[k])}" for k in boxes))
    except KeyboardInterrupt:
        pass
    finally:
        ws.close()
    print("\nPort area              Ships  Messages  Verdict")
    for k, b in boxes.items():
        n = len(seen[k])
        verdict = "LIVE - good for the demo" if n >= 5 else ("SPARSE - some ships" if n else "NO RECEIVER - nothing heard")
        print(f"{b['name'][:22]:22} {n:5}  {count[k]:8}  {verdict}")


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--coverage-test":
        return coverage_test(float(sys.argv[2]) if len(sys.argv) > 2 else 10)
    load_state()
    threading.Thread(target=demo_forever, daemon=True).start()  # fills in for any region without live data
    if not DEMO and ("sydney" in ENABLED or "india" in ENABLED):
        threading.Thread(target=stream_forever, daemon=True).start()
    if "norway" in ENABLED:
        threading.Thread(target=norway_forever, daemon=True).start()
    if "baltic" in ENABLED:
        threading.Thread(target=baltic_forever, daemon=True).start()
    threading.Thread(target=scan_forever, daemon=True).start()
    threading.Thread(target=threat_listener, daemon=True).start()
    threading.Thread(target=push_forever, daemon=True).start()
    threading.Thread(target=save_state_forever, daemon=True).start()
    if SEA_ON:
        threading.Thread(target=sea_forever, daemon=True).start()
    log(f"gatehouse relay on 127.0.0.1:{PORT}, regions {ENABLED} (sources: {', '.join(f'{r}={SOURCE[r]}' for r in ENABLED)}), "
        f"events -> {APP_URL or 'local only'}")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
