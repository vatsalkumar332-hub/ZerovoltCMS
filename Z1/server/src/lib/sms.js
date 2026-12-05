// SMS OTP provider. Supports MSG91 (primary) and Twilio Verify; falls back to a safe
// dev "mock" that logs the code so the flow works end-to-end without sending real SMS.
//
// Provider is auto-selected from whatever env vars are present:
//   MSG91  → MSG91_AUTH_KEY + MSG91_TEMPLATE_ID           (recommended for India / DLT)
//   Twilio → TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_VERIFY_SERVICE_SID
//   mock   → none of the above (code is returned/logged for local testing)
// Optional: OTP_COUNTRY_CODE (default +91) is prepended to bare 10-digit numbers.
//
// Both providers generate, send, expire, and verify the code themselves — Zerovolt just
// asks them to "start" and "check". We call their REST APIs directly with fetch (Node 18+),
// so there's no extra npm dependency.
import crypto from 'crypto';

// ---- MSG91 -----------------------------------------------------------------
const MSG91_KEY = process.env.MSG91_AUTH_KEY;
const MSG91_TEMPLATE = process.env.MSG91_TEMPLATE_ID;
const MSG91_SENDER = process.env.MSG91_SENDER_ID || '';
const MSG91_OTP_LENGTH = Number(process.env.MSG91_OTP_LENGTH) || 6;
const MSG91_OTP_EXPIRY = Number(process.env.MSG91_OTP_EXPIRY) || 10; // minutes

// ---- Twilio Verify ---------------------------------------------------------
const TW_SID = process.env.TWILIO_ACCOUNT_SID;
const TW_TOKEN = process.env.TWILIO_AUTH_TOKEN;
const TW_VERIFY_SID = process.env.TWILIO_VERIFY_SERVICE_SID;

export const OTP_MODE =
  MSG91_KEY && MSG91_TEMPLATE ? 'msg91' : TW_SID && TW_TOKEN && TW_VERIFY_SID ? 'twilio' : 'mock';
export const DEFAULT_CC = process.env.OTP_COUNTRY_CODE || '+91';

// Normalise any user input to E.164 (e.g. +919876543210).
export function toE164(phone) {
  const raw = String(phone || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (raw.startsWith('+')) return '+' + digits;
  if (digits.length === 10) return DEFAULT_CC + digits; // bare local number
  if (digits.length > 10) return '+' + digits; // already includes a country code
  return null;
}

// MSG91 wants the number with country code but no '+', e.g. 919876543210.
export function msg91Mobile(phone) {
  const e = toE164(phone);
  return e ? e.replace(/^\+/, '') : null;
}

// The last-10-digit key we use to link a driver, their wallet, and UPI history by phone.
export function phoneKey(phone) {
  const e = toE164(phone);
  return e ? e.replace(/^\+/, '').slice(-10) : null;
}

// ---- Dev fallback store (in-memory; never used when a provider is configured) ----
const mockCodes = new Map(); // e164 -> { code, expires, attempts }

// Send an OTP to the number. Returns { sent, mode, devCode? } (devCode only in mock).
export async function startOtp(phone) {
  const to = toE164(phone);
  if (!to) throw Object.assign(new Error('Invalid phone number.'), { code: 'BAD_PHONE' });

  if (OTP_MODE === 'msg91') {
    const mobile = msg91Mobile(phone);
    const url = 'https://control.msg91.com/api/v5/otp';
    const body = {
      template_id: MSG91_TEMPLATE,
      mobile,
      otp_length: MSG91_OTP_LENGTH,
      otp_expiry: MSG91_OTP_EXPIRY,
    };
    if (MSG91_SENDER) body.sender = MSG91_SENDER;
    const res = await fetch(url, {
      method: 'POST',
      headers: { authkey: MSG91_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.type === 'error') {
      throw Object.assign(new Error('MSG91 OTP send failed'), { code: 'MSG91', detail: data.message || `HTTP ${res.status}` });
    }
    return { sent: true, mode: 'msg91' };
  }

  if (OTP_MODE === 'twilio') {
    const url = `https://verify.twilio.com/v2/Services/${TW_VERIFY_SID}/Verifications`;
    const res = await fetch(url, {
      method: 'POST',
      headers: twilioHeaders(),
      body: new URLSearchParams({ To: to, Channel: 'sms' }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw Object.assign(new Error(`Twilio Verify start failed (${res.status})`), { code: 'TWILIO', detail: text });
    }
    return { sent: true, mode: 'twilio' };
  }

  // Mock: generate + log a code, valid 5 minutes.
  const code = String(crypto.randomInt(100000, 1000000));
  mockCodes.set(to, { code, expires: Date.now() + 5 * 60 * 1000, attempts: 0 });
  console.log(`[otp:mock] ${to} → ${code} (no SMS provider configured)`);
  return { sent: true, mode: 'mock', devCode: code };
}

// Verify a code. Returns { approved, reason? }.
export async function checkOtp(phone, code) {
  const to = toE164(phone);
  if (!to) return { approved: false, reason: 'Invalid phone number.' };
  const clean = String(code || '').replace(/\D/g, '');
  if (clean.length < 4) return { approved: false, reason: 'Enter the code we sent you.' };

  if (OTP_MODE === 'msg91') {
    const mobile = msg91Mobile(phone);
    const url = `https://control.msg91.com/api/v5/otp/verify?otp=${encodeURIComponent(clean)}&mobile=${encodeURIComponent(mobile)}`;
    const res = await fetch(url, { method: 'GET', headers: { authkey: MSG91_KEY, accept: 'application/json' } });
    const data = await res.json().catch(() => ({}));
    if (data.type === 'success') return { approved: true };
    // MSG91 returns type:error with messages like "OTP not match" / "OTP expired".
    return { approved: false, reason: friendlyMsg91(data.message) };
  }

  if (OTP_MODE === 'twilio') {
    const url = `https://verify.twilio.com/v2/Services/${TW_VERIFY_SID}/VerificationCheck`;
    const res = await fetch(url, {
      method: 'POST',
      headers: twilioHeaders(),
      body: new URLSearchParams({ To: to, Code: clean }),
    });
    if (!res.ok) return { approved: false, reason: 'Code is incorrect or has expired.' };
    const data = await res.json().catch(() => ({}));
    return data.status === 'approved' ? { approved: true } : { approved: false, reason: 'Code is incorrect or has expired.' };
  }

  // Mock verification.
  const rec = mockCodes.get(to);
  if (!rec) return { approved: false, reason: 'Please request a new code.' };
  if (Date.now() > rec.expires) {
    mockCodes.delete(to);
    return { approved: false, reason: 'Code expired. Request a new one.' };
  }
  rec.attempts += 1;
  if (rec.attempts > 5) {
    mockCodes.delete(to);
    return { approved: false, reason: 'Too many attempts. Request a new code.' };
  }
  if (rec.code !== clean) return { approved: false, reason: 'Incorrect code.' };
  mockCodes.delete(to);
  return { approved: true };
}

function twilioHeaders() {
  const basic = Buffer.from(`${TW_SID}:${TW_TOKEN}`).toString('base64');
  return { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' };
}

function friendlyMsg91(message) {
  const m = String(message || '').toLowerCase();
  if (m.includes('expire')) return 'Code expired. Request a new one.';
  if (m.includes('mismatch') || m.includes('not match') || m.includes('invalid')) return 'Incorrect code.';
  if (m.includes('already')) return 'This code was already used. Request a new one.';
  return 'Code is incorrect or has expired.';
}
