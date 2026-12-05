// Payment provider. Production uses Razorpay (real UPI/cards/netbanking/wallets).
// A "mock" driver exists ONLY for local development and is DISABLED unless you explicitly
// set ALLOW_MOCK_PAYMENTS=true — so a production deploy never accepts fake payments.
import crypto from 'crypto';

const KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';
const ALLOW_MOCK = process.env.ALLOW_MOCK_PAYMENTS === 'true';

// MODE: 'razorpay' when keys are set; 'mock' only if explicitly allowed; else 'disabled'.
export const MODE = KEY_ID && KEY_SECRET ? 'razorpay' : ALLOW_MOCK ? 'mock' : 'disabled';
export const publicKeyId = KEY_ID; // safe to expose to the checkout page

let razorpayClient = null;
async function client() {
  if (razorpayClient) return razorpayClient;
  const { default: Razorpay } = await import('razorpay');
  razorpayClient = new Razorpay({ key_id: KEY_ID, key_secret: KEY_SECRET });
  return razorpayClient;
}

export function paymentsConfigured() {
  return MODE !== 'disabled';
}

// Create an order for `amountInr`. Returns { id, amountPaise, mode }.
export async function createOrder(amountInr, notes = {}) {
  const amountPaise = Math.round(amountInr * 100);
  if (MODE === 'disabled') {
    const err = new Error('Online payments are not configured. Set Razorpay keys to enable payments.');
    err.code = 'PAYMENTS_DISABLED';
    throw err;
  }
  if (MODE === 'mock') {
    return { id: `order_mock_${crypto.randomBytes(6).toString('hex')}`, amountPaise, mode: 'mock' };
  }
  const order = await (await client()).orders.create({
    amount: amountPaise,
    currency: 'INR',
    notes,
    payment_capture: 1,
  });
  return { id: order.id, amountPaise, mode: 'razorpay' };
}

// Create a static, reusable UPI QR for a connector via Razorpay's QR Codes API.
// The physical QR is printed and pasted on the gun; when a customer pays with any UPI
// app, Razorpay fires a `qr_code.credited` webhook to us (carrying the notes below),
// so we know which connector was paid and how much. Returns { id, imageUrl, shortUrl, mode }.
export async function createQrCode({ chargerId, connectorId, name, description }) {
  if (MODE === 'disabled') {
    const err = new Error('Online payments are not configured. Set Razorpay keys to enable QR payments.');
    err.code = 'PAYMENTS_DISABLED';
    throw err;
  }
  if (MODE === 'mock') {
    return { id: `qr_mock_${crypto.randomBytes(6).toString('hex')}`, imageUrl: null, shortUrl: null, mode: 'mock' };
  }
  const auth = Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/payments/qr_codes', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'upi_qr',
      name: String(name || 'Zerovolt').slice(0, 50),
      usage: 'multiple_use', // static — many customers can pay it over and over
      fixed_amount: false, // customer enters the amount in their UPI app
      description: String(description || '').slice(0, 2040),
      notes: { chargerId: String(chargerId), connectorId: String(connectorId) },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Razorpay QR create failed: ${data?.error?.description || `HTTP ${res.status}`}`);
    err.code = 'RZP_QR';
    throw err;
  }
  return { id: data.id, imageUrl: data.image_url, shortUrl: data.short_url, mode: 'razorpay' };
}

// Verify the signature Razorpay Checkout returns to the browser (handshake).
// DYNAMIC UPI QR for the charger kiosk: single-use, fixed amount (one QR per transaction,
// for the exact amount the customer chose on the tablet). Distinct from createQrCode above,
// which is a static reusable per-gun QR. Confirmed via the same qr_code.credited webhook.
export async function createUpiQr(amountInr, { description = 'Zerovolt charging', notes = {} } = {}) {
  const amountPaise = Math.round(amountInr * 100);
  if (MODE === 'disabled') {
    const err = new Error('Online payments are not configured. Set Razorpay keys to enable payments.');
    err.code = 'PAYMENTS_DISABLED';
    throw err;
  }
  if (MODE === 'mock') {
    return { id: `qr_mock_${crypto.randomBytes(6).toString('hex')}`, imageUrl: null, mock: true, amountPaise };
  }
  const auth = Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/payments/qr_codes', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'upi_qr',
      name: 'Zerovolt Charging',
      usage: 'single_use', // one payment, this exact amount
      fixed_amount: true,
      payment_amount: amountPaise,
      description: String(description || '').slice(0, 2040),
      notes,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Razorpay QR create failed: ${data?.error?.description || `HTTP ${res.status}`}`);
    err.code = 'RZP_QR';
    throw err;
  }
  return { id: data.id, imageUrl: data.image_url, mock: false, amountPaise };
}

// Best-effort close of an unpaid kiosk QR (customer cancelled). Never throws.
export async function closeUpiQr(qrId) {
  try {
    if (!qrId || MODE !== 'razorpay') return;
    const auth = Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64');
    await fetch(`https://api.razorpay.com/v1/payments/qr_codes/${qrId}/close`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}` },
    });
  } catch {
    /* ignore — single-use QR expires on its own */
  }
}

export function verifyCheckoutSignature({ orderId, paymentId, signature }) {
  if (MODE === 'mock') return true;
  const expected = crypto
    .createHmac('sha256', KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return expected === signature;
}

// Verify a Razorpay webhook body signature.
export function verifyWebhookSignature(rawBody, signature) {
  if (MODE === 'mock') return true;
  if (!WEBHOOK_SECRET) return false;
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
  return expected === signature;
}

// Refund `amountInr` of a payment (unused prepaid balance).
export async function refund(paymentId, amountInr) {
  const amountPaise = Math.round(amountInr * 100);
  if (amountPaise <= 0) return { status: 'skipped' };
  if (MODE === 'mock') {
    return { id: `rfnd_mock_${crypto.randomBytes(5).toString('hex')}`, amountPaise, status: 'processed' };
  }
  const r = await (await client()).payments.refund(paymentId, { amount: amountPaise });
  return { id: r.id, amountPaise, status: r.status };
}
