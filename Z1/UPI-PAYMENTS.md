# 💳 UPI charging & customer data

Zerovolt now supports **scan → pay → charge** using UPI, following the OCA "webpage-redirect
QR" model — the one that lets you collect customer data and offer refunds.

## The customer flow

1. A customer scans the **station QR** (print it from the CMS → **Stations → QR**).
2. Their phone opens `https://<your-app>/pay?station=<id>` — the Zerovolt pay page.
3. They enter **mobile number** (required), name, and vehicle number, pick an amount, and pay
   by **UPI via Razorpay**.
4. On payment, the CSMS sends **RemoteStartTransaction** to the linked charger with a
   one-time token; the charger starts.
5. The session is capped to the paid amount (₹ ÷ price = kWh budget). When it's used up, the
   CSMS **auto-stops** the charger.
6. The page shows a **receipt**; the unused balance (if any) is **refunded** to the payer.

Every payer becomes a **Customer** (keyed by mobile number) visible in the CMS under
**Customers & UPI**, with their vehicle, sessions, energy, and spend — that's your captured
customer database.

## Prerequisites in the CMS

- The station must be **linked to an online OCPP charger** (CMS → Live Chargers → select →
  Mapped station). The pay page shows **Ready** when a charger is online, **Offline** if not.
- If the charger is offline when someone pays, the payment is recorded and flagged so you can
  refund — charging won't start without a charger.

## Going live with Razorpay

The code ships with a **mock** payment driver so you can test the whole flow with no account.
To take real money, create a [Razorpay](https://razorpay.com) account and set these
environment variables (in Render → your service → **Environment**):

| Variable                  | Where to get it                                              |
| ------------------------- | ----------------------------------------------------------- |
| `RAZORPAY_KEY_ID`         | Razorpay Dashboard → Settings → API Keys                    |
| `RAZORPAY_KEY_SECRET`     | shown once when you generate the API key                    |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay Dashboard → Settings → Webhooks (you choose it)    |
| `PUBLIC_BASE_URL`         | your public URL, e.g. `https://zerovolt.onrender.com`       |

As soon as `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are present, the app switches from mock
to **real UPI** automatically (the CMS Customers page shows the active mode).

### Set up the webhook

In the Razorpay Dashboard → **Settings → Webhooks**, add:

- **URL:** `https://<your-app>/api/pay/webhook`
- **Secret:** the same value as `RAZORPAY_WEBHOOK_SECRET`
- **Active events:** `payment.captured` (and optionally `order.paid`)

The webhook is the reliable server-to-server confirmation; the browser handshake is the fast
path. Both are handled.

## Data captured per customer

Mobile number (identity), name, vehicle number, every payment (amount, station, energy,
charged, refund, status), and running totals (sessions, energy, spend). Use it for receipts,
loyalty, re-marketing, or analytics.

## Notes

- **Overshoot:** OCPP 1.6 has no native cost limit, so the CSMS stops the charger when meter
  values show the budget is reached. Because meter values arrive at intervals, a charger can
  deliver slightly past the budget — the customer is **never billed above what they paid**
  (the extra is absorbed), exactly as the OCA whitepaper describes. OCPP 2.1's `transactionLimit`
  removes this; a firmware upgrade path can be added later.
- **Mock mode** simulates a successful payment instantly — great for demos, never for real money.
- **Refunds** are automatic for the unused balance in real mode (via Razorpay), and recorded in
  mock mode.
