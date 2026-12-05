# Direct UPI QR on each gun (Razorpay QR Codes)

Each connector (gun) gets its own **static UPI QR**. You print it and stick it on the gun.
A customer scans it with **any UPI app** (GPay / PhonePe / Paytm), enters an amount, and pays.
Razorpay notifies Zerovolt, and charging starts on **that** connector automatically; any unused
amount is refunded at the end. No app install and no login required for the customer.

## How it works
1. Operator generates a QR per connector in the CMS (**Stations → QR**). This calls Razorpay's
   **QR Codes API** and stores which connector each QR belongs to (`qrCodes` collection).
2. Customer pays the printed QR with their UPI app.
3. Razorpay fires a **`qr_code.credited`** webhook to `POST /api/pay/webhook`. Zerovolt looks up
   the connector, runs the usual backend authorization, and **RemoteStarts** that gun, capping the
   session to the amount paid.
4. When charging ends (or the budget is used up), the unused balance is **refunded instantly**.
   If the gun was busy/offline, the whole amount is auto-refunded and a support ticket is raised.

## One-time Razorpay setup
1. In your **live** Razorpay account, make sure **QR Codes** is enabled (Razorpay Dashboard →
   look for "QR Codes" under Payments; request activation if you don't see it).
2. Keep the same keys you already use: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
   `RAZORPAY_WEBHOOK_SECRET`.
3. In **Settings → Webhooks**, add (or edit) your webhook pointing to
   `https://<your-host>/api/pay/webhook` and enable the **`qr_code.credited`** event (in addition
   to `payment.captured` / `order.paid` you already use). Use the same webhook secret.

## Generating and printing the QRs
- CMS → **Stations** → click **QR** on a station → for each gun click **Generate UPI QR**, then
  **Download / Print**. Stick each printout on the matching connector.
- QRs are **static and reusable** (`usage: multiple_use`, `fixed_amount: false`), so one print
  lasts — you don't regenerate per payment.

## Notes
- Until Razorpay QR Codes is live, the CMS shows a **demo** QR so you can see the flow; real SMS-of-
  money only happens once your live keys + the webhook event are in place.
- The existing **scan → pay-page** flow still works as a fallback (the "or scan-to-pay-page QR" link
  in the same modal).
- Endpoints: `POST /api/qr/generate` (Manager+), `GET /api/qr/list`, public print image at
  `GET /api/qr/:id/image.png`. Tested in `server/tools/test-qr.mjs` (13/13).
