#!/usr/bin/env bash
# Project 08 - outside-in tests, run from a laptop on the internet (macOS or Linux).
#
#   bash tests/run-tests.sh <web-public-ip> [port]
#
# Prints a PASS/FAIL table and writes tests/results/outside-in.json.
# Copy that file to web/public/evidence/outside-in.json before building the site
# so the Evidence page shows your real results.
set -u

HOST="${1:?usage: run-tests.sh <web-public-ip> [port]}"
PORT="${2:-80}"
BASE="http://${HOST}:${PORT}"
DIR="$(cd "$(dirname "$0")" && pwd)"
OUT_DIR="${DIR}/results"
mkdir -p "$OUT_DIR"
OUT="${OUT_DIR}/outside-in.json"

PASS=0
FAIL=0
ROWS=""

record() { # name expected observed status
  local name="$1" expected="$2" observed="$3" status="$4"
  if [ "$status" = "PASS" ]; then PASS=$((PASS + 1)); mark="\033[32mPASS\033[0m"; else FAIL=$((FAIL + 1)); mark="\033[31mFAIL\033[0m"; fi
  printf "  %b  %-42s expected: %-26s observed: %s\n" "$mark" "$name" "$expected" "$observed"
  observed="${observed//\"/\'}"
  ROWS="${ROWS}${ROWS:+,}
    {\"name\": \"${name}\", \"expected\": \"${expected}\", \"observed\": \"${observed}\", \"status\": \"${status}\"}"
}

# TCP probe that tells "dropped" (timeout) from "refused" and "open"
tcp_probe() { # port -> echoes open|timeout|refused
  local p="$1" start end rc
  start=$(date +%s)
  if [ "$(uname)" = "Darwin" ]; then
    nc -z -G 5 -w 5 "$HOST" "$p" >/dev/null 2>&1; rc=$?
  else
    timeout 7 nc -z -w 5 "$HOST" "$p" >/dev/null 2>&1; rc=$?
  fi
  end=$(date +%s)
  if [ $rc -eq 0 ]; then echo open
  elif [ $((end - start)) -ge 4 ]; then echo timeout
  else echo refused
  fi
}

http_code() { curl -s -o /dev/null -m 10 -w "%{http_code}" "$@"; }

echo "Project 08 outside-in tests against ${BASE}"
echo

# 1. Website reachable
code=$(http_code "${BASE}/")
[ "$code" = "200" ] && s=PASS || s=FAIL
record "Website on port ${PORT}" "HTTP 200" "HTTP ${code}" "$s"

# 2-4. Ports that must be closed
for p in 22 5000 3306; do
  r=$(tcp_probe "$p")
  case "$r" in
    open) s=FAIL; obs="OPEN: something answered" ;;
    timeout) s=PASS; obs="timed out (dropped by security group)" ;;
    *) s=PASS; obs="refused / unreachable" ;;
  esac
  case "$p" in 22) n="SSH (22) from the internet";; 5000) n="App port 5000 on the public IP";; *) n="Database port 3306 on the public IP";; esac
  record "$n" "Timed out" "$obs" "$s"
done

# 5. API through Nginx
code=$(http_code "${BASE}/api/health")
[ "$code" = "200" ] && s=PASS || s=FAIL
record "API through Nginx (/api/health)" "HTTP 200" "HTTP ${code}" "$s"

# 6. Disallowed method
code=$(http_code -X DELETE "${BASE}/api/status")
case "$code" in 403|405) s=PASS;; *) s=FAIL;; esac
record "Disallowed method (DELETE /api/status)" "HTTP 403 or 405" "HTTP ${code}" "$s"

# 7. Rate limit on Run checks (2 per minute)
got429=no; codes=""
for _ in 1 2 3 4; do
  c=$(http_code -X POST "${BASE}/api/checks/run" -m 60)
  codes="${codes}${codes:+ }${c}"
  [ "$c" = "429" ] && got429=yes
done
[ "$got429" = "yes" ] && s=PASS || s=FAIL
record "Rate limit on /api/checks/run" "HTTP 429 on rapid calls" "codes: ${codes}" "$s"

# 8. Security headers
headers=$(curl -s -I -m 10 "${BASE}/" | tr 'A-Z' 'a-z')
n=0
for h in content-security-policy x-frame-options x-content-type-options referrer-policy permissions-policy; do
  echo "$headers" | grep -q "^${h}:" && n=$((n + 1))
done
[ "$n" -eq 5 ] && s=PASS || s=FAIL
record "Security headers present" "5 of 5" "${n} of 5" "$s"

# 9. Server version hidden
server=$(echo "$headers" | grep '^server:' | cut -d' ' -f2- | tr -d '\r')
echo "$server" | grep -q '[0-9]' && s=FAIL || s=PASS
record "Server version hidden" "No version in Server header" "${server:-not sent}" "$s"

# 10. Event ingest cannot be reached from the internet (only the gatehouse, inside the VPC)
code=$(http_code -X POST -H "Content-Type: application/json" -H "X-P08-Source: gatehouse" -d '{"events":[]}' "${BASE}/api/events/ingest")
case "$code" in 403|405) s=PASS;; *) s=FAIL;; esac
record "Event ingest blocked from internet" "HTTP 403 or 405" "HTTP ${code}" "$s"

# 11. Live event stream is served (Server-Sent Events through Nginx)
ctype=$(curl -s -o /dev/null -m 5 -w "%{content_type}" "${BASE}/api/events/stream" 2>/dev/null)
echo "$ctype" | grep -q "text/event-stream" && s=PASS || s=FAIL
record "Live event stream (/api/events/stream)" "text/event-stream" "${ctype:-no answer}" "$s"

# 12. Gatehouse relay answers (ships, ports, threat feed)
code=$(http_code "${BASE}/api/gate/ports")
[ "$code" = "200" ] && s=PASS || s=FAIL
record "Gatehouse relay (/api/gate/ports)" "HTTP 200" "HTTP ${code}" "$s"

cat > "$OUT" <<JSON
{
  "generated_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "target": "${HOST}:${PORT}",
  "sample": false,
  "results": [${ROWS}
  ]
}
JSON

echo
echo "  ${PASS} passed, ${FAIL} failed. Results written to ${OUT}"
[ "$FAIL" -eq 0 ]
