# SMS OTP login — setup (MSG91)

The driver web app logs in by **mobile number + SMS code** (no password). The wallet is
linked to the phone number, and any earlier UPI charging under the same number is linked
into the account automatically on first login.

It works out of the box in **dev "mock" mode** (the code is shown on screen). To send real
SMS, add your **MSG91** credentials. The app auto-detects the provider — no code change.

## Get your MSG91 values

1. **Auth Key** — MSG91 panel → top-right profile → **API / Auth Key**. This is
   `MSG91_AUTH_KEY`.
2. **OTP Template ID** — MSG91 → **OTP** section → create/select an **OTP template**
   (this is a DLT-approved template with an `##OTP##` variable). Copy its **template id** →
   `MSG91_TEMPLATE_ID`.
3. **Sender ID** *(optional)* — your 6-character DLT header (e.g. `ZEROVL`). Only needed if
   it isn't already baked into the template → `MSG91_SENDER_ID`.

> MSG91 needs **DLT registration** (entity + header + template) to send OTP SMS in India.
> If you haven't done that yet, register the entity and get the OTP template approved first —
> the `MSG91_TEMPLATE_ID` above is that approved template.

## Set them on Render

In your Render web service → **Environment**, add:

| Key | Value |
|-----|-------|
| `MSG91_AUTH_KEY` | your MSG91 auth key |
| `MSG91_TEMPLATE_ID` | your DLT-approved OTP template id |
| `MSG91_SENDER_ID` | your 6-char sender id *(optional)* |
| `MSG91_OTP_EXPIRY` | `10` (minutes; optional) |
| `OTP_COUNTRY_CODE` | `+91` (prepended to bare 10-digit numbers) |

Save — Render redeploys. As soon as `MSG91_AUTH_KEY` + `MSG91_TEMPLATE_ID` are present, the
app switches from mock to live SMS automatically. Remove them and it falls back to mock.

## How it works under the hood
- **Send:** `POST https://control.msg91.com/api/v5/otp` with your `authkey` header and
  `{ template_id, mobile, otp_length, otp_expiry }`. MSG91 generates the code and sends the SMS.
- **Verify:** `GET https://control.msg91.com/api/v5/otp/verify?otp=…&mobile=…` with the
  `authkey` header. MSG91 confirms the match/expiry — Zerovolt never stores the code.
- Numbers are normalised to MSG91's format (country code, no `+`, e.g. `919876543210`).

## Behaviour
- **Mock mode** (no provider): `POST /api/auth/otp/start` returns a `devCode` and the login
  screen shows "Demo mode — your code is 123456". No SMS is sent.
- **Live mode** (MSG91 set): the code is sent by SMS; nothing sensitive is returned to the
  browser.

## Notes / limits
- Rate limits are enforced server-side: max 5 code requests/min and 10 verify attempts/min
  per IP, on top of MSG91's own limits.
- Operators still log into the **CMS** with email + password — OTP is for drivers only.
- Twilio Verify is also supported as a fallback provider (set the `TWILIO_*` vars instead);
  leave those unset while using MSG91.
