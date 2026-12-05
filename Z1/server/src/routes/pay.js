// Public "scan → pay → charge" flow (webpage-redirect UPI model from the OCA whitepaper).
// The station QR opens /pay?station=<id> which collects customer data and takes a UPI
// payment via Razorpay (or a mock in dev). On success we RemoteStart the linked charger
// with a one-time idTag and cap the session to the prepaid amount.
import express from 'express';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { db, makeId } from '../db.js';
import { MODE, publicKeyId, createOrder, verifyCheckoutSignature, refund } from '../payments/provider.js';
import { sendCall, isOnline } from '../ocpp/csms.js';
import { payPageHtml } from '../payments/paypage.js';
import { liveConnectors, authorizeCharging, stationLiveStatus } from '../lib/connectors.js';
import { reportFailedSession } from '../lib/support.js';

const router = express.Router();

function round2(n) {
  return Math.round(n * 100) / 100;
}
function baseUrl(req) {
  return process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
}
function stationChargePoint(station) {
  // A station is chargeable over UPI if it has a linked, online OCPP charge point.
  if (!station.ocppId) return null;
  return isOnline(station.ocppId) ? station.ocppId : null;
}

// The pay page (served to the phone that scanned the QR).
router.get('/page', (req, res) => {
  res.type('html').send(payPageHtml());
});

// Station details for the pay page.
router.get('/station/:id', (req, res) => {
  const station = db.find('chargers', (c) => c.id === req.params.id);
  if (!station) return res.status(404).json({ error: 'Station not found.' });
  res.json({
    station: {
      id: station.id,
      name: station.name,
      address: station.address,
      connector: station.connector,
      powerKw: station.powerKw,
      pricePerKwh: station.pricePerKwh,
      status: stationLiveStatus(station),
    },
    chargerOnline: !!stationChargePoint(station),
    connectors: liveConnectors(station),
    mode: MODE,
    keyId: publicKeyId,
    suggestedAmounts: [100, 200, 300, 500],
  });
});

// Step 1 — collect customer + amount, create a payment order.
router.post('/checkout', async (req, res) => {
  try {
    const { stationId, phone, name, vehicle, amountInr, connectorId } = req.body || {};
    const station = db.find('chargers', (c) => c.id === stationId);
    if (!station) return res.status(404).json({ error: 'Station not found.' });
    const connectors = liveConnectors(station);
    const chosen = connectors.find((c) => String(c.connectorId) === String(connectorId)) || connectors[0];
    if (!chosen) return res.status(400).json({ error: 'This station has no connector configured.' });
    if (!phone || String(phone).replace(/\D/g, '').length < 10) {
      return res.status(400).json({ error: 'A valid mobile number is required.' });
    }
    const amount = Number(amountInr);
    if (!Number.isFinite(amount) || amount < 10) {
      return res.status(400).json({ error: 'Minimum amount is ₹10.' });
    }

    // Capture / update the guest customer (keyed by phone).
    const cleanPhone = String(phone).replace(/\D/g, '').slice(-10);
    let customer = db.find('customers', (c) => c.phone === cleanPhone);
    if (!customer) {
      customer = {
        id: makeId('cus'),
        phone: cleanPhone,
        name: name || '',
        vehicle: vehicle || '',
        totalPaid: 0,
        totalEnergyKwh: 0,
        sessions: 0,
        createdAt: new Date().toISOString(),
      };
      db.insert('customers', customer);
    } else {
      db.update('customers', customer.id, {
        name: name || customer.name,
        vehicle: vehicle || customer.vehicle,
      });
    }

    let order;
    try {
      order = await createOrder(amount, { stationId, phone: cleanPhone });
    } catch (err) {
      if (err.code === 'PAYMENTS_DISABLED') {
        return res.status(503).json({ error: 'Online payments are not configured yet. Please contact the operator.' });
      }
      throw err;
    }
    const payment = {
      id: makeId('pay'),
      orderId: order.id,
      customerId: customer.id,
      phone: cleanPhone,
      name: name || customer.name,
      vehicle: vehicle || customer.vehicle,
      stationId: station.id,
      stationName: station.name,
      connectorId: chosen.connectorId,
      pricePerKwh: station.pricePerKwh,
      amountInr: amount,
      energyBudgetKwh: round2(amount / station.pricePerKwh),
      idTag: `PAY-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      status: 'created', // created → paid → charging → completed
      sessionId: null,
      ocppTransactionId: null,
      energyKwh: 0,
      actualCost: 0,
      refundInr: 0,
      createdAt: new Date().toISOString(),
    };
    db.insert('payments', payment);

    res.json({
      paymentId: payment.id,
      orderId: order.id,
      amountPaise: order.amountPaise,
      mode: MODE,
      keyId: publicKeyId,
      energyBudgetKwh: payment.energyBudgetKwh,
      name: payment.name,
      phone: cleanPhone,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Kick off charging once a payment is confirmed paid — with full backend authorization.
async function beginCharging(payment) {
  const station = db.find('chargers', (c) => c.id === payment.stationId);
  db.update('payments', payment.id, { status: 'paid' });

  // Backend authorization: every check must pass before we RemoteStart.
  const auth = authorizeCharging({
    station,
    connectorId: payment.connectorId,
    paid: true,
    actor: `pay:${payment.phone}`,
  });
  if (!auth.ok) {
    db.update('payments', payment.id, { status: 'failed', note: `Authorization failed: ${auth.reason}` });
    reportFailedSession({ station, connectorId: payment.connectorId, customer: { phone: payment.phone, name: payment.name }, reason: auth.reason, cpId: station ? station.ocppId : null });
    return { started: false, reason: auth.reason };
  }

  try {
    await sendCall(station.ocppId, 'RemoteStartTransaction', {
      connectorId: Number(payment.connectorId) || 1,
      idTag: payment.idTag,
    });
    // The charger now Authorize + StartTransaction with this idTag; the OCPP handlers
    // attach the session and enforce the prepaid budget.
    return { started: true };
  } catch (e) {
    db.update('payments', payment.id, { status: 'failed', note: `RemoteStart failed: ${e.message}` });
    reportFailedSession({ station, connectorId: payment.connectorId, customer: { phone: payment.phone, name: payment.name }, reason: e.message, cpId: station ? station.ocppId : null });
    return { started: false, reason: e.message };
  }
}

// Direct UPI QR: a customer paid a connector's static QR with their UPI app. Razorpay
// sends `qr_code.credited` with the payment amount and the QR's notes (chargerId/connectorId).
// We record the payment, start that connector, and refund in full if we can't start.
async function chargeFromQrCredit(event) {
  const qrEntity = event.payload?.qr_code?.entity;
  const payEntity = event.payload?.payment?.entity;
  const rzpQrId = qrEntity?.id;
  const payId = payEntity?.id;
  const amountInr = round2((payEntity?.amount || 0) / 100);
  if (!rzpQrId || !payId || amountInr <= 0) return;

  // Idempotency — Razorpay may retry the webhook.
  if (db.find('payments', (p) => p.razorpayPaymentId === payId)) return;

  // Charger kiosk (single-use, fixed-amount QR): a payment record already exists, created at
  // kiosk checkout and keyed by qrCodeId. Confirm & start it — don't treat it as a per-gun QR.
  const kioskPay = db.find('payments', (p) => p.qrCodeId === rzpQrId && p.status === 'created');
  if (kioskPay) {
    db.update('payments', kioskPay.id, { razorpayPaymentId: payId });
    const result = await beginCharging(db.find('payments', (p) => p.id === kioskPay.id));
    if (!result.started) {
      // Paid but nothing delivered (connector busy/offline) → refund the whole amount.
      try {
        const r = await refund(payId, kioskPay.amountInr);
        db.update('payments', kioskPay.id, { status: 'refunded', refundInr: kioskPay.amountInr, refundId: r.id, refundStatus: r.status });
      } catch (e) {
        db.update('payments', kioskPay.id, { note: `auto-refund failed: ${e.message}` });
      }
    }
    return;
  }

  const qr = db.find('qrCodes', (q) => q.razorpayQrId === rzpQrId);
  const chargerId = qr?.chargerId || qrEntity?.notes?.chargerId;
  const connectorId = Number(qr?.connectorId || qrEntity?.notes?.connectorId) || 1;
  const station = chargerId ? db.find('chargers', (c) => c.id === chargerId) : null;
  if (!station) return;

  const phone = String(payEntity?.contact || '').replace(/\D/g, '').slice(-10) || '';
  let customer = phone ? db.find('customers', (c) => c.phone === phone) : null;
  if (phone && !customer) {
    customer = { id: makeId('cus'), phone, name: '', vehicle: '', totalPaid: 0, totalEnergyKwh: 0, sessions: 0, createdAt: new Date().toISOString() };
    db.insert('customers', customer);
  }

  const payment = {
    id: makeId('pay'),
    orderId: null,
    customerId: customer ? customer.id : null,
    phone,
    name: customer ? customer.name : '',
    vehicle: '',
    stationId: station.id,
    stationName: station.name,
    connectorId,
    pricePerKwh: station.pricePerKwh,
    amountInr,
    energyBudgetKwh: round2(amountInr / station.pricePerKwh),
    idTag: `QR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    status: 'paid',
    source: 'qr',
    razorpayPaymentId: payId,
    razorpayQrId: rzpQrId,
    sessionId: null,
    ocppTransactionId: null,
    energyKwh: 0,
    actualCost: 0,
    refundInr: 0,
    createdAt: new Date().toISOString(),
  };
  db.insert('payments', payment);

  const result = await beginCharging(payment);
  if (!result.started) {
    // Paid but nothing delivered (connector busy/offline) → refund the whole amount.
    try {
      const r = await refund(payId, amountInr);
      db.update('payments', payment.id, { status: 'refunded', refundInr: amountInr, refundId: r.id, refundStatus: r.status });
    } catch (e) {
      db.update('payments', payment.id, { note: `auto-refund failed: ${e.message}` });
    }
  }
}

// Step 2 — confirm payment (browser handshake for Razorpay; auto-ok for mock).
router.post('/confirm', async (req, res) => {
  const { paymentId, razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body || {};
  const payment = db.find('payments', (p) => p.id === paymentId);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  if (payment.status !== 'created') return res.json({ ok: true, status: payment.status });

  const ok = verifyCheckoutSignature({
    orderId: razorpay_order_id || payment.orderId,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
  });
  if (!ok) return res.status(400).json({ error: 'Payment verification failed.' });

  db.update('payments', payment.id, { razorpayPaymentId: razorpay_payment_id || `mock_${payment.id}` });
  const result = await beginCharging(db.find('payments', (p) => p.id === paymentId));
  res.json({ ok: true, ...result });
});

// Razorpay webhook (server-to-server confirmation for production reliability).
router.post('/webhook', async (req, res) => {
  // index.js mounts express.raw for this path so req.body is a Buffer.
  const signature = req.headers['x-razorpay-signature'];
  const { verifyWebhookSignature } = await import('../payments/provider.js');
  if (!verifyWebhookSignature(req.body, signature)) return res.status(400).send('bad signature');
  let event;
  try {
    event = JSON.parse(req.body.toString());
  } catch {
    return res.status(400).send('bad body');
  }
  if (event.event === 'qr_code.credited') {
    // Direct UPI-QR payment on a connector.
    await chargeFromQrCredit(event);
  } else if (event.event === 'payment.captured' || event.event === 'order.paid') {
    const orderId = event.payload?.payment?.entity?.order_id || event.payload?.order?.entity?.id;
    const payId = event.payload?.payment?.entity?.id;
    const payment = db.find('payments', (p) => p.orderId === orderId);
    if (payment && payment.status === 'created') {
      db.update('payments', payment.id, { razorpayPaymentId: payId });
      await beginCharging(db.find('payments', (p) => p.id === payment.id));
    }
  }
  res.json({ ok: true });
});

// Step 2b — customer-initiated Stop Charging (EV driver taps "Stop" on the pay page).
router.post('/stop/:id', async (req, res) => {
  const payment = db.find('payments', (p) => p.id === req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  if (payment.status !== 'charging') {
    return res.json({ ok: true, status: payment.status, note: 'Session is not active.' });
  }
  const station = db.find('chargers', (c) => c.id === payment.stationId);
  const txnId = payment.ocppTransactionId;
  if (!station || !station.ocppId || !txnId) {
    return res.status(409).json({ error: 'Unable to stop — no active charger transaction.' });
  }
  try {
    db.update('payments', payment.id, { stopRequested: true, stoppedBy: 'customer' });
    await sendCall(station.ocppId, 'RemoteStopTransaction', { transactionId: Number(txnId) });
    // The charger's StopTransaction will finalise the session and trigger the instant refund.
    res.json({ ok: true, stopping: true });
  } catch (e) {
    res.status(502).json({ error: `Could not reach the charger: ${e.message}` });
  }
});

// Live status for the pay page to poll.
router.get('/status/:id', (req, res) => {
  const payment = db.find('payments', (p) => p.id === req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  const session = payment.sessionId ? db.find('sessions', (s) => s.id === payment.sessionId) : null;
  res.json({
    status: payment.status,
    amountInr: payment.amountInr,
    energyBudgetKwh: payment.energyBudgetKwh,
    energyKwh: session ? session.energyKwh : payment.energyKwh,
    cost: session ? session.cost : payment.actualCost,
    refundInr: payment.refundInr,
    note: payment.note || null,
  });
});

// Invoice. JSON by default; ?format=html serves a printable/downloadable receipt.
router.get('/invoice/:id', (req, res) => {
  const p = db.find('payments', (x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'Payment not found.' });
  const data = {
    invoiceNo: `ZV-${p.id.replace(/^pay_/, '').toUpperCase()}`,
    date: p.completedAt || p.createdAt,
    customer: { name: p.name || '—', phone: p.phone, vehicle: p.vehicle || '—' },
    station: p.stationName,
    pricePerKwh: p.pricePerKwh,
    amountPaid: p.amountInr,
    energyKwh: p.energyKwh,
    charged: p.actualCost,
    refund: p.refundInr,
    status: p.status,
  };
  if (req.query.format === 'html') {
    res.type('html').set('Content-Disposition', `inline; filename="zerovolt-invoice-${data.invoiceNo}.html"`).send(invoiceHtml(data));
    return;
  }
  res.json(data);
});

function invoiceHtml(d) {
  const money = (n) => '₹' + Number(n || 0).toFixed(2);
  const dt = new Date(d.date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  const row = (k, v) => `<tr><td style="padding:8px 0;color:#64748b">${k}</td><td style="padding:8px 0;text-align:right;font-weight:600">${v}</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Invoice ${d.invoiceNo}</title></head>
<body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f8fb;margin:0;padding:20px;color:#0f172a">
<div style="max-width:460px;margin:0 auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 6px 20px rgba(15,23,42,.06)">
  <div style="display:flex;align-items:center;gap:8px;font-weight:800;font-size:20px;letter-spacing:-.03em">⚡ Zerovolt</div>
  <div style="color:#64748b;font-size:13px;margin-top:2px">Charging receipt</div>
  <hr style="border:none;border-top:1px dashed #e5e9f0;margin:16px 0"/>
  <table style="width:100%;font-size:14px;border-collapse:collapse">
    ${row('Invoice no.', d.invoiceNo)}
    ${row('Date', dt)}
    ${row('Customer', d.customer.name)}
    ${row('Mobile', d.customer.phone)}
    ${row('Vehicle', d.customer.vehicle)}
    ${row('Station', d.station)}
    ${row('Tariff', money(d.pricePerKwh) + '/kWh')}
  </table>
  <hr style="border:none;border-top:1px dashed #e5e9f0;margin:16px 0"/>
  <table style="width:100%;font-size:14px;border-collapse:collapse">
    ${row('Energy delivered', Number(d.energyKwh || 0).toFixed(2) + ' kWh')}
    ${row('Amount paid', money(d.amountPaid))}
    ${row('Charged', money(d.charged))}
    ${row('Refund (unused)', money(d.refund))}
  </table>
  <hr style="border:none;border-top:1px dashed #e5e9f0;margin:16px 0"/>
  <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:800">
    <span>Net paid</span><span>${money((d.charged || 0))}</span>
  </div>
  <div style="text-align:center;margin-top:20px">
    <button onclick="window.print()" style="padding:12px 20px;border:none;border-radius:10px;background:#16a34a;color:#fff;font-weight:700;font-size:14px;cursor:pointer">Print / Save as PDF</button>
  </div>
  <p style="text-align:center;color:#94a3b8;font-size:12px;margin-top:16px">Thank you for charging with Zerovolt.</p>
</div>
</body></html>`;
}

// QR code (PNG) encoding the pay page URL for a station — for the CMS "Download QR".
router.get('/qr/:stationId', async (req, res) => {
  const station = db.find('chargers', (c) => c.id === req.params.stationId);
  if (!station) return res.status(404).json({ error: 'Station not found.' });
  const conn = req.query.connector ? `&connector=${encodeURIComponent(req.query.connector)}` : '';
  const url = `${baseUrl(req)}/pay?station=${station.id}${conn}`;
  try {
    const png = await QRCode.toBuffer(url, { width: 600, margin: 2, color: { dark: '#0f172a', light: '#ffffff' } });
    res.type('png').set('Content-Disposition', `inline; filename="zerovolt-qr-${station.id}.png"`).send(png);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// The pay URL for a station (used by the CMS to show/copy).
router.get('/link/:stationId', (req, res) => {
  const station = db.find('chargers', (c) => c.id === req.params.stationId);
  if (!station) return res.status(404).json({ error: 'Station not found.' });
  res.json({ url: `${baseUrl(req)}/pay?station=${station.id}` });
});

export { router, refund, beginCharging };
export default router;
