#!/usr/bin/env bash
#
# One-command LOCAL kiosk demo — no real charger, no real Razorpay, no real money.
#
#   ./tools/kiosk-demo.sh
#
# It starts the API in mock-payment mode, seeds demo data into an ISOLATED data dir
# (so your real data is untouched), points a station at the bundled OCPP simulator,
# prints the kiosk URL to open, and launches the simulator. Press Ctrl-C to stop
# everything.
#
# Requirements: Node 18+, run from the `server` folder (or anywhere — it cd's itself).
set -euo pipefail

cd "$(dirname "$0")/.."                    # -> server/
PORT="${PORT:-4000}"
OCPP_ID="${OCPP_ID:-CP-SIM-01}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-admin123}"
DATA_DIR="$PWD/.kiosk-demo-data"           # isolated demo store
export DATA_DIR ADMIN_PASSWORD
export ALLOW_MOCK_PAYMENTS=true
export JWT_SECRET="${JWT_SECRET:-kiosk-demo-secret}"

command -v node >/dev/null || { echo "Node.js is required (18+)."; exit 1; }
[ -d node_modules ] || { echo "→ Installing server deps (first run)…"; npm install --no-audit --no-fund; }

mkdir -p "$DATA_DIR"
# Seed operator + 3 demo stations once.
if [ ! -f "$DATA_DIR/db.sqlite" ] && [ ! -f "$DATA_DIR/db.json" ]; then
  echo "→ Seeding demo data…"
  node src/seed.js --demo >/dev/null 2>&1 || true
fi

echo "→ Starting API on http://localhost:$PORT (mock payments)…"
PORT="$PORT" node src/index.js >/tmp/kiosk-demo-api.log 2>&1 &
API_PID=$!

SIM_PID=""
cleanup() { echo; echo "→ Stopping…"; [ -n "$SIM_PID" ] && kill "$SIM_PID" 2>/dev/null || true; kill "$API_PID" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

# Wait for the API to answer.
for i in $(seq 1 30); do
  curl -sf "http://localhost:$PORT/api/health" >/dev/null 2>&1 && break
  sleep 0.5
  [ "$i" = "30" ] && { echo "API didn't start — see /tmp/kiosk-demo-api.log"; exit 1; }
done

jn() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(eval(process.argv[1]))}catch(e){console.log('')}})" "$1"; }

TOKEN=$(curl -s -X POST "http://localhost:$PORT/api/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"admin@zerovolt.com\",\"password\":\"$ADMIN_PASSWORD\"}" | jn "JSON.parse(s).token")
[ -n "$TOKEN" ] || { echo "Login failed — see /tmp/kiosk-demo-api.log"; exit 1; }

STATION=$(curl -s "http://localhost:$PORT/api/chargers" | jn "JSON.parse(s).chargers[0].id")
# Point the station at the simulator's charger id, then provision the kiosk.
curl -s -X PATCH "http://localhost:$PORT/api/admin/chargers/$STATION" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d "{\"ocppId\":\"$OCPP_ID\"}" >/dev/null
KURL=$(curl -s -X POST "http://localhost:$PORT/api/admin/chargers/$STATION/kiosk" -H "Authorization: Bearer $TOKEN" | jn "JSON.parse(s).url")

cat <<INFO

──────────────────────────────────────────────────────────────
  ✅ Kiosk demo ready

  Operator CMS : http://localhost:$PORT/cms   (admin@zerovolt.com / $ADMIN_PASSWORD)
  KIOSK URL    : $KURL

  Open the KIOSK URL in a browser. Tap → pick an amount → enter a
  phone → hit "Simulate payment (dev)". Charging starts, then Stop
  → receipt with refund.

  The simulator is attached below (Ctrl-C to stop everything).
──────────────────────────────────────────────────────────────

INFO

echo "→ Attaching simulator as charger '$OCPP_ID' (IDLE — waits for the kiosk to start it)…"
IDLE=1 node tools/ocpp-simulator.js "ws://localhost:$PORT/ocpp/$OCPP_ID" &
SIM_PID=$!
wait "$SIM_PID"
