// Per-connector Razorpay UPI QR codes. An operator generates one static QR per gun;
// it's printed and stuck on the connector. Customers pay it with any UPI app, and the
// `qr_code.credited` webhook (handled in routes/pay.js) starts charging on that connector.
import express from 'express';
import QRCode from 'qrcode';
import { db, makeId } from '../db.js';
import { requireAuth, requireAdmin, requireManage } from '../auth.js';
import { createQrCode } from '../payments/provider.js';

const router = express.Router();

// Generate (or reuse) a UPI QR for a connector.
router.post('/generate', requireAuth, requireManage, async (req, res) => {
  const { chargerId, connectorId, force } = req.body || {};
  const station = db.find('chargers', (c) => c.id === chargerId);
  if (!station) return res.status(404).json({ error: 'Station not found.' });
  const cid = Number(connectorId) || 1;

  const existing = db.find('qrCodes', (q) => q.chargerId === chargerId && q.connectorId === cid && q.status === 'active');
  if (existing && !force) return res.json({ qr: existing, reused: true });
  // `force` replaces the current QR — used when switching Razorpay test → live keys,
  // since a QR created with test keys won't collect real money.
  if (existing && force) db.update('qrCodes', existing.id, { status: 'inactive' });

  try {
    const created = await createQrCode({
      chargerId,
      connectorId: cid,
      name: `${station.name} · Gun ${cid}`,
      description: `Zerovolt — ${station.name}, connector ${cid}`,
    });
    const rec = db.insert('qrCodes', {
      id: makeId('zqr'),
      razorpayQrId: created.id,
      chargerId,
      connectorId: cid,
      stationName: station.name,
      imageUrl: created.imageUrl || null,
      shortUrl: created.shortUrl || null,
      mode: created.mode,
      status: 'active',
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ qr: rec });
  } catch (e) {
    if (e.code === 'PAYMENTS_DISABLED') {
      return res.status(503).json({ error: 'Enable Razorpay (with QR Codes) to generate UPI QRs.' });
    }
    res.status(502).json({ error: e.message });
  }
});

// List QRs (optionally for one station).
router.get('/list', requireAuth, requireAdmin, (req, res) => {
  let qrCodes = db.all('qrCodes').filter((q) => q.status === 'active');
  if (req.query.chargerId) qrCodes = qrCodes.filter((q) => q.chargerId === req.query.chargerId);
  res.json({ qrCodes });
});

// Deactivate a QR (e.g. a connector was removed).
router.post('/:id/deactivate', requireAuth, requireManage, (req, res) => {
  const rec = db.find('qrCodes', (q) => q.id === req.params.id);
  if (!rec) return res.status(404).json({ error: 'QR not found.' });
  db.update('qrCodes', rec.id, { status: 'inactive' });
  res.json({ ok: true });
});

// Public printable image. Live QRs use Razorpay's hosted image; in mock/dev we render a
// placeholder so the flow is visible end-to-end. (Public, like the pay-page QR — no secrets.)
router.get('/:id/image.png', async (req, res) => {
  const rec = db.find('qrCodes', (q) => q.id === req.params.id);
  if (!rec) return res.status(404).send('not found');
  if (rec.imageUrl) return res.redirect(rec.imageUrl);
  try {
    const demo = `upi://pay?pa=zerovolt@demo&tn=${encodeURIComponent(`${rec.stationName} gun ${rec.connectorId}`)}`;
    const png = await QRCode.toBuffer(demo, { width: 600, margin: 2, color: { dark: '#0f172a', light: '#ffffff' } });
    res.type('png').set('Content-Disposition', `inline; filename="zerovolt-upi-${rec.id}.png"`).send(png);
  } catch (e) {
    res.status(500).send('error');
  }
});

export default router;
