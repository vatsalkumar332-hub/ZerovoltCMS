// Charger-side KIOSK API. A kiosk is a tablet physically fixed to a charger; it drives the
// existing UPI "scan → pay → charge" flow but bound to ONE station, so the customer needs no
// phone app or web session of their own — only a UPI scan-and-pay of an on-screen dynamic QR.
//
// Confirmation, budget capping and refunds all reuse the existing pipeline:
//   /kiosk/checkout  -> creates a Razorpay dynamic UPI QR + a `payments` record (channel:'kiosk')
//   webhook (qr_code.credited, in pay.js) -> beginCharging() -> RemoteStart
//   /pay/status/:id  -> the kiosk polls this (unchanged)
//   /pay/stop/:id    -> STOP button (unchanged)
//   OCPP StopTransaction -> settlePayment() caps to the paid amount and refunds the balance
import express from 'express';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { db, makeId } from '../db.js';
import { MODE, createUpiQr, closeUpiQr, refund } from '../payments/provider.js';
import { liveConnectors, stationLiveStatus } from '../lib/connectors.js';
import { isOnline } from '../ocpp/csms.js';
import { beginCharging } from './pay.js';

const router = express.Router();

// Capture the payer's mobile by default (customer record + receipt). Set KIOSK_REQUIRE_PHONE
// =false to let walk-ins charge without entering a number.
const REQUIRE_PHONE = process.env.KIOSK_REQUIRE_PHONE !== 'false';

function round2(n) {
  return Math.round(n * 100) / 100;
}
function baseUrl(req) {
  return process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
}

// A station becomes kiosk-enabled once an operator provisions a kioskToken (see admin.js).
// The tablet authenticates every call with ?station=<id>&token=<kioskToken>.
function stationByToken(stationId, token) {
  if (!stationId || !token) return null;
  const s = db.find('chargers', (c) => c.id === stationId);
  if (!s || !s.kioskToken || s.kioskToken !== token) return null;
  return s;
}

// Charger-bound config for the kiosk UI.
router.get('/config', (req, res) => {
  const station = stationByToken(req.query.station, req.query.token);
  if (!station) return res.status(404).json({ error: 'Kiosk not recognised.' });
  res.json({
    station: {
      id: station.id,
      name: station.name,
      address: station.address,
      pricePerKwh: station.pricePerKwh,
      powerKw: station.powerKw,
      status: stationLiveStatus(station),
    },
    chargerOnline: !!(station.ocppId && isOnline(station.ocppId)),
    connectors: liveConnectors(station),
    mode: MODE,
    requirePhone: REQUIRE_PHONE,
    suggestedAmounts: [100, 200, 300, 500],
    minAmount: 10,
  });
});

// Create a dynamic UPI QR for the chosen amount and a payment record to track it.
router.post('/checkout', async (req, res) => {
  try {
    const { station: stationId, token, connectorId, amountInr, phone, name, vehicle } = req.body || {};
    const station = stationByToken(stationId, token);
    if (!station) return res.status(404).json({ error: 'Kiosk not recognised.' });

    const connectors = liveConnectors(station);
    const chosen =
      connectors.find((c) => String(c.connectorId) === String(connectorId)) || connectors[0];
    if (!chosen) return res.status(400).json({ error: 'This charger has no connector configured.' });

    const amount = Number(amountInr);
    if (!Number.isFinite(amount) || amount < 10) return res.status(400).json({ error: 'Minimum amount is ₹10.' });

    // Never take money for a charger that can't deliver — the UI blocks this too, but guard
    // the API in case the charger drops between the idle check and checkout.
    if (!(station.ocppId && isOnline(station.ocppId))) {
      return res.status(409).json({ error: 'This charger is offline right now. Please try another charger.' });
    }

    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    if (REQUIRE_PHONE && cleanPhone.length < 10) {
      return res.status(400).json({ error: 'A valid 10-digit mobile number is required.' });
    }

    // Capture / update the customer (keyed by phone when we have one; else an anonymous guest).
    let customer;
    if (cleanPhone.length === 10) {
      customer = db.find('customers', (c) => c.phone === cleanPhone);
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
      } else if (name || vehicle) {
        db.update('customers', customer.id, { name: name || customer.name, vehicle: vehicle || customer.vehicle });
      }
    } else {
      customer = {
        id: makeId('cus'),
        phone: '',
        name: name || 'Walk-in',
        vehicle: vehicle || '',
        totalPaid: 0,
        totalEnergyKwh: 0,
        sessions: 0,
        walkIn: true,
        createdAt: new Date().toISOString(),
      };
      db.insert('customers', customer);
    }

    let qr;
    try {
      qr = await createUpiQr(amount, {
        description: `Zerovolt · ${station.name}`,
        notes: { stationId: station.id, channel: 'kiosk' },
      });
    } catch (err) {
      if (err.code === 'PAYMENTS_DISABLED') {
        return res.status(503).json({ error: 'Online payments are not configured. Please contact the operator.' });
      }
      throw err;
    }

    const payment = {
      id: makeId('pay'),
      orderId: null,
      qrCodeId: qr.id,
      channel: 'kiosk',
      customerId: customer.id,
      phone: cleanPhone,
      name: customer.name,
      vehicle: customer.vehicle,
      stationId: station.id,
      stationName: station.name,
      connectorId: chosen.connectorId,
      pricePerKwh: station.pricePerKwh,
      amountInr: amount,
      energyBudgetKwh: round2(amount / station.pricePerKwh),
      idTag: `KSK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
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
      qrImageUrl: qr.imageUrl,
      mock: !!qr.mock,
      amountInr: amount,
      energyBudgetKwh: payment.energyBudgetKwh,
      pricePerKwh: station.pricePerKwh,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Customer tapped "Cancel" before paying — release the unpaid QR.
router.post('/cancel/:id', async (req, res) => {
  const payment = db.find('payments', (p) => p.id === req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  if (payment.status === 'created') {
    await closeUpiQr(payment.qrCodeId);
    db.update('payments', payment.id, { status: 'cancelled' });
  }
  res.json({ ok: true, status: 'cancelled' });
});

// Dev only: simulate a paid QR when payments run in mock mode, so the whole flow is
// testable without live Razorpay keys. Disabled in production.
router.post('/mock-pay/:id', async (req, res) => {
  if (MODE !== 'mock') return res.status(403).json({ error: 'Mock payments are disabled.' });
  const payment = db.find('payments', (p) => p.id === req.params.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found.' });
  if (payment.status !== 'created') return res.json({ ok: true, status: payment.status });
  db.update('payments', payment.id, { razorpayPaymentId: `mock_${payment.id}` });
  const result = await beginCharging(db.find('payments', (p) => p.id === payment.id));
  if (!result.started) {
    // Paid but the charger couldn't start — refund the whole amount (same as the live path).
    try {
      const r = await refund(`mock_${payment.id}`, payment.amountInr);
      db.update('payments', payment.id, { status: 'refunded', refundInr: payment.amountInr, refundId: r.id, refundStatus: r.status });
    } catch (e) {
      db.update('payments', payment.id, { note: `auto-refund failed: ${e.message}` });
    }
  }
  res.json({ ok: true, ...result });
});

// Provisioning QR (operator-side): a PNG of the kiosk URL to scan onto the tablet.
router.get('/provision.png', async (req, res) => {
  const station = stationByToken(req.query.station, req.query.token);
  if (!station) return res.status(404).json({ error: 'Kiosk not recognised.' });
  const url = `${baseUrl(req)}/kiosk?station=${station.id}&token=${station.kioskToken}`;
  try {
    const png = await QRCode.toBuffer(url, { width: 600, margin: 2, color: { dark: '#0f172a', light: '#ffffff' } });
    res.type('png').set('Content-Disposition', `inline; filename="zerovolt-kiosk-${station.id}.png"`).send(png);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

export default router;
