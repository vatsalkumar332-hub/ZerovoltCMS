# 🔌 OCPP 1.6J integration — connecting real chargers

Zerovolt now runs an OCPP 1.6J **Central System (CSMS)**. Physical chargers connect to
it over WebSocket, stream telemetry, run real transactions billed to the driver wallet,
and can be controlled remotely from the CMS.

---

## The connection URL

Point your charger's OCPP backend / Central System URL at:

```
ws://<your-host>/ocpp/<chargePointId>      (local)
wss://<your-app>.onrender.com/ocpp/<chargePointId>   (production — TLS)
```

- The **last path segment is the charge point identity** (e.g. `.../ocpp/CP-STATION-01`).
  Whatever your charger calls itself, put it there — it's how the CSMS tracks it.
- The WebSocket **subprotocol must be `ocpp1.6`** (standard for OCPP-J; chargers send this
  automatically).
- On Render the same service serves HTTP and WebSocket, so `wss://` on port 443 works with
  no extra config.

## First-time setup (once per charger)

1. Power on / point the charger at the URL above. It sends `BootNotification` and appears
   in the CMS under **Live Chargers** (📡) as **online**.
2. In **Live Chargers**, select the charger and use **Mapped station** to link it to one of
   your CMS stations. **Do this before anyone charges** — the linked station supplies the
   **price per kWh**. (Unlinked chargers still stream telemetry, but transactions bill at
   ₹0 because there's no price.)
3. Each driver sets their **RFID / charge tag** in the driver app under **Profile →
   Charging card**. The tag they enter must equal the `idTag` the charger presents. That's
   how the CSMS knows which wallet to authorize and bill.

## What happens during a charge

1. Driver taps their RFID card → charger sends `Authorize` → CSMS checks the tag maps to a
   driver **with a positive wallet balance** (`Accepted` / `Blocked` / `Invalid`).
2. Charger sends `StartTransaction` → a Zerovolt session opens (visible in the driver app
   and the CMS).
3. Charger streams `MeterValues` → telemetry is stored and the session's kWh/cost update
   live.
4. Charger sends `StopTransaction` → final energy = `meterStop − meterStart`, cost =
   energy × the station's price, **deducted from the wallet** and written to the ledger.

## Telemetry captured (from `MeterValues`)

Energy (`Energy.Active.Import.Register`), power (`Power.Active.Import`), voltage
(`Voltage`), current (`Current.Import`), temperature (`Temperature`), battery state of
charge (`SoC`), and frequency — plus the raw sampled values. The CMS shows the latest
reading as tiles and a scrolling history; the last 500 readings per charger are retained
in the JSON store (move to Postgres/a time-series DB for long retention at scale).

## Remote control (from the CMS → charger)

The Live Chargers panel can send: **Request telemetry** (`TriggerMessage`), **Stop
session** (`RemoteStopTransaction`), **Take offline / Bring online**
(`ChangeAvailability`), and **Reset**. `RemoteStartTransaction` is supported by the API too.

## Supported OCPP messages

- **Charger → CSMS:** BootNotification, Heartbeat, StatusNotification, Authorize,
  StartTransaction, MeterValues, StopTransaction, DataTransfer, Firmware/Diagnostics status.
- **CSMS → Charger:** RemoteStartTransaction, RemoteStopTransaction, Reset,
  ChangeAvailability, TriggerMessage.

Status sync: a charger's `StatusNotification` (Available / Charging / Faulted / …)
automatically updates the linked station's status that drivers see.

## Test without hardware

A software charge point is included:

```bash
cd server
node tools/ocpp-simulator.js ws://localhost:4000/ocpp/CP-SIM-01 DEMO-TAG
```

It boots, authorizes, starts a transaction, streams realistic MeterValues, and responds to
remote commands. (Set the driver's RFID tag to `DEMO-TAG` and link `CP-SIM-01` to a station
first to see live billing.)

## Notes & next steps

- **Security:** this accepts any charger that connects. For production, add OCPP Security
  Profile 1 (HTTP Basic auth over TLS) or an allow-list of charge point IDs — ask and I can
  add it.
- **Scale:** telemetry lives in the JSON store (capped per charger). High-volume fleets
  should use Postgres or a time-series database; the code is structured so this is a
  contained change to the data layer.
- **Load management, fault alerts, utilization:** the telemetry stream is the raw material —
  tell me the use cases and we can build them on top.
