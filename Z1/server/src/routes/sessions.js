import express from 'express';
import { db, makeId } from '../db.js';
import { requireAuth } from '../auth.js';
import { stationLiveStatus } from '../lib/connectors.js';

const router = express.Router();

// Demo time acceleration: 1 real second == 1 simulated minute (60x), so a short
// click-through delivers a realistic-looking amount of energy.
const SIM_SPEED = 60;

// Energy (kWh) delivered from start up to `atMs`, based on charger power and sim speed.
function energyDelivered(session, atMs) {
  const elapsedRealMs = atMs - new Date(session.startedAt).getTime();
  const simHours = (elapsedRealMs / 1000) * SIM_SPEED / 3600;
  return Math.max(0, session.powerKw * simHours);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

// Snapshot of an active session with live energy/cost, capped to the user's balance.
function liveSnapshot(session, balance, atMs = Date.now()) {
  // OCPP sessions are driven by real MeterValues from the charger — the handler keeps
  // energyKwh/cost up to date, so return them as-is rather than recomputing from time.
  if (session.source === 'ocpp') {
    return { ...session, balanceCapped: false };
  }
  const price = session.pricePerKwh;
  const affordableKwh = price > 0 ? balance / price : Infinity;
  let energyKwh = energyDelivered(session, atMs);
  let capped = false;
  if (energyKwh >= affordableKwh) {
    energyKwh = affordableKwh;
    capped = true;
  }
  energyKwh = round2(energyKwh);
  return { ...session, energyKwh, cost: round2(energyKwh * price), balanceCapped: capped };
}

// GET /api/sessions/active — the user's in-progress session, if any
router.get('/active', requireAuth, (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  const session = db.find('sessions', (s) => s.userId === req.userId && s.status === 'active');
  if (!session) return res.json({ session: null });
  const charger = db.find('chargers', (c) => c.id === session.chargerId);
  res.json({ session: { ...liveSnapshot(session, user.walletBalance), charger } });
});

// GET /api/sessions — completed session history (most recent first)
router.get('/', requireAuth, (req, res) => {
  const sessions = db
    .filter('sessions', (s) => s.userId === req.userId && s.status === 'completed')
    .sort((a, b) => new Date(b.endedAt) - new Date(a.endedAt))
    .map((s) => {
      const charger = db.find('chargers', (c) => c.id === s.chargerId);
      return { ...s, charger };
    });
  res.json({ sessions });
});

// POST /api/sessions/start  { chargerId }
router.post('/start', requireAuth, (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const existing = db.find('sessions', (s) => s.userId === user.id && s.status === 'active');
  if (existing) return res.status(409).json({ error: 'You already have an active charging session.' });

  const charger = db.find('chargers', (c) => c.id === req.body?.chargerId);
  if (!charger) return res.status(404).json({ error: 'Charger not found.' });
  if (stationLiveStatus(charger) === 'offline') return res.status(409).json({ error: 'This charger is offline.' });

  if (user.walletBalance <= 0) {
    return res.status(402).json({ error: 'Your wallet is empty. Please top up before charging.' });
  }

  const session = {
    id: makeId('ses'),
    userId: user.id,
    chargerId: charger.id,
    connectorId: Number(req.body?.connectorId) || 1,
    status: 'active',
    powerKw: charger.powerKw,
    pricePerKwh: charger.pricePerKwh,
    energyKwh: 0,
    cost: 0,
    startedAt: new Date().toISOString(),
    endedAt: null,
  };
  db.insert('sessions', session);
  res.status(201).json({ session: { ...session, charger } });
});

// POST /api/sessions/:id/stop  — finalise, charge the wallet
router.post('/:id/stop', requireAuth, (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  const session = db.find('sessions', (s) => s.id === req.params.id && s.userId === req.userId);
  if (!session) return res.status(404).json({ error: 'Session not found.' });
  if (session.status !== 'active') return res.status(409).json({ error: 'Session already ended.' });

  const now = Date.now();
  const snap = liveSnapshot(session, user.walletBalance, now);
  const cost = snap.cost;
  const energyKwh = snap.energyKwh;

  const newBalance = round2(Math.max(0, user.walletBalance - cost));
  db.update('users', user.id, { walletBalance: newBalance });

  const updated = db.update('sessions', session.id, {
    status: 'completed',
    energyKwh,
    cost,
    endedAt: new Date(now).toISOString(),
  });

  const charger = db.find('chargers', (c) => c.id === session.chargerId);
  db.insert('transactions', {
    id: makeId('txn'),
    userId: user.id,
    type: 'charge',
    amount: -cost,
    balanceAfter: newBalance,
    description: `Charging • ${charger ? charger.name : 'Station'} • ${energyKwh} kWh`,
    sessionId: session.id,
    createdAt: new Date(now).toISOString(),
  });

  res.json({ session: { ...updated, charger }, balance: newBalance });
});

export default router;
