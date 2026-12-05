# ⚡ Zerovolt — Charger Kiosk (tablet mode)

A **kiosk** is a tablet fixed to a charger that lets a customer charge **without their own
phone app or web session** — they only scan an on-screen **dynamic UPI QR** to pay. The tablet
drives everything: pick a connector and an amount, pay, watch the live session, stop, done.

It reuses the exact same backend pipeline as the QR-on-the-phone flow, just bound to one
charger: dynamic UPI QR → Razorpay webhook confirms payment → RemoteStart over OCPP → session
capped to the prepaid budget → unused balance auto-refunded.

---

## How it works

```
Tablet (/kiosk)                     Server                          Razorpay / Charger
──────────────                      ──────                          ──────────────────
Idle "Tap to charge"
  → connector + amount + phone
  → POST /api/kiosk/checkout ──────▶ create dynamic UPI QR ────────▶ Razorpay QR (image_url)
  ◀── qrImageUrl ────────────────── + payments record (created)
Show QR on screen
Customer scans with any UPI app ───────────────────────────────────▶ pays
                                    webhook: qr_code.credited ◀───── payment captured
                                      → beginCharging()
                                      → RemoteStartTransaction ─────▶ charger starts
poll GET /api/pay/status/:id ──────▶ charging / energy / cost
Live screen (kWh, ₹, budget, STOP)
  budget reached OR STOP ──────────▶ RemoteStopTransaction ────────▶ charger stops
                                    settlePayment(): cap + refund ──▶ refund to UPI
Receipt → auto-return to idle
```

No new database or parallel code path — the kiosk adds `channel:'kiosk'` payments to the
existing `payments` collection and rides the existing OCPP handlers.

---

## Enabling a kiosk for a charger

1. In the **CMS → Stations**, make sure the station has an **OCPP charger ID** set and the
   charger is **online** (the kiosk idle screen shows "Charger offline" otherwise).
2. Click **Kiosk** on that station. You get:
   - a **provisioning QR** (scan it on the tablet to open the kiosk), and
   - the **kiosk URL**: `https://<your-host>/kiosk?station=<id>&token=<token>`.
3. The `token` is a per-station secret. Treat the URL as a credential. **Rotate token**
   immediately disables the old URL (use it if a tablet is lost or the URL leaks).

## Provisioning the tablet (Android)

- Install a kiosk browser — **Fully Kiosk Browser** is the common choice — set the kiosk URL as
  the start page, enable **fullscreen / kiosk mode**, disable the address bar and gestures, and
  set it to **keep the screen on**. Lock it to this one URL.
- Or ship it as a **TWA** (the same Play Store path as the driver app — see `PLAY-STORE.md`)
  pointed at the kiosk URL, with `assetlinks.json` configured so it opens chrome-less.
- Landscape orientation looks best; the UI also works portrait.

---

## Required configuration

The kiosk's self-service promise depends on **automatic payment confirmation**, so:

| Env var | Why |
| --- | --- |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Create the dynamic UPI QR. Without keys, payments are **disabled** and the kiosk tells the customer to contact the operator. |
| `RAZORPAY_WEBHOOK_SECRET` | **Confirms** the QR payment. In the Razorpay dashboard, add your webhook (`https://<host>/api/pay/webhook`) and enable the **`qr_code.credited`** event (keep `payment.captured` on too). Without this, payment can't auto-start charging. |
| `PUBLIC_BASE_URL` | Used when generating the kiosk/provisioning URLs. |
| `KIOSK_REQUIRE_PHONE` | `true` (default) asks for the payer's mobile on an on-screen keypad (customer record + receipt). Set `false` to let walk-ins charge anonymously. |

> **Razorpay account note:** this uses the **QR Codes API** (`qrCode.create`, type `upi_qr`).
> Confirm it's enabled on your account. If your account isn't provisioned for it, the
> `/api/kiosk/checkout` call will surface the Razorpay error.

---

## Testing locally (no live Razorpay)

**Fastest way — one command** (from the `server` folder):

```bash
./tools/kiosk-demo.sh
```

It starts the API in mock-payment mode, seeds demo data into an isolated store (your real
data is untouched), attaches the bundled OCPP simulator as a charger, and prints the **kiosk
URL** to open plus the operator login. On the kiosk, tap → pick an amount → enter a phone →
**"Simulate payment (dev)"** → charging → Stop → receipt. Press Ctrl-C to stop everything.

**Manual way** — run with `ALLOW_MOCK_PAYMENTS=true` and start the OCPP simulator so a charger is "online":

```bash
# terminal 1 — app in mock-payments mode
ALLOW_MOCK_PAYMENTS=true npm --prefix server run dev
# terminal 2 — a simulated charger connecting as the station's OCPP ID
node server/tools/ocpp-simulator.js <OCPP_ID>
```

Open the kiosk URL from **CMS → Stations → Kiosk**. In mock mode the pay screen shows a
**"Simulate payment (dev)"** button instead of a real QR, which drives the same start/stop/
refund flow end to end.

---

## Endpoints (reference)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/kiosk?station=&token=` | The kiosk web app (self-contained) |
| `GET` | `/api/kiosk/config` | Charger-bound config (station, connectors, tariff) |
| `POST` | `/api/kiosk/checkout` | Create dynamic UPI QR + payment record |
| `POST` | `/api/kiosk/cancel/:id` | Release an unpaid QR |
| `POST` | `/api/kiosk/mock-pay/:id` | Dev-only: simulate payment (mock mode) |
| `GET` | `/api/kiosk/provision.png` | Provisioning QR image (operator) |
| `POST` | `/api/admin/chargers/:id/kiosk` | Issue/fetch the kiosk URL + token (Manager+) |
| `POST` | `/api/admin/chargers/:id/kiosk/rotate` | Rotate the token (Manager+) |

Status polling, the STOP button, and the receipt reuse the existing `/api/pay/status/:id`,
`/api/pay/stop/:id`, and `/api/pay/invoice/:id`.
