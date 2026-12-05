import express from 'express';
import crypto from 'crypto';
import { db, makeId } from '../db.js';
import { requireAuth, requireAdmin, requireManage } from '../auth.js';
import { isOnline } from '../ocpp/csms.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

// Keep in sync with routes/sessions.js
const SIM_SPEED = 60;
function round2(n) {
  return Math.round(n * 100) / 100;
}
function liveEnergy(session, atMs = Date.now()) {
  const elapsedRealMs = atMs - new Date(session.startedAt).getTime();
  const simHours = (elapsedRealMs / 1000) * SIM_SPEED / 3600;
  return round2(Math.max(0, session.powerKw * simHours));
}
function userMap() {
  const map = {};
  for (const u of db.all('users')) map[u.id] = u;
  return map;
}
function chargerMap() {
  const map = {};
  for (const c of db.all('chargers')) map[c.id] = c;
  return map;
}
function dayKey(iso) {
  return new Date(iso).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// GET /api/admin/stats — dashboard KPIs
// ---------------------------------------------------------------------------
router.get('/stats', (_req, res) => {
  const users = db.filter('users', (u) => u.role === 'driver');
  const chargers = db.all('chargers');
  const sessions = db.all('sessions');
  const transactions = db.all('transactions');

  const activeSessions = sessions.filter((s) => s.status === 'active');
  const completed = sessions.filter((s) => s.status === 'completed');

  const revenue = transactions
    .filter((t) => t.type === 'charge' || t.type === 'upi')
    .reduce((sum, t) => sum + Math.abs(t.amount), 0);
  const topUps = transactions
    .filter((t) => t.type === 'topup')
    .reduce((sum, t) => sum + t.amount, 0);
  const energy = completed.reduce((sum, s) => sum + (s.energyKwh || 0), 0);
  const walletFloat = users.reduce((sum, u) => sum + (u.walletBalance || 0), 0);

  // Revenue for the last 7 calendar days.
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(d.toISOString().slice(0, 10));
  }
  const revByDay = Object.fromEntries(days.map((d) => [d, 0]));
  const sesByDay = Object.fromEntries(days.map((d) => [d, 0]));
  const okByDay = Object.fromEntries(days.map((d) => [d, 0]));
  const failByDay = Object.fromEntries(days.map((d) => [d, 0]));
  for (const t of transactions) {
    if (t.type !== 'charge' && t.type !== 'upi') continue;
    const k = dayKey(t.createdAt);
    if (k in revByDay) revByDay[k] += Math.abs(t.amount);
  }
  for (const s of completed) {
    const k = dayKey(s.endedAt || s.startedAt);
    if (k in sesByDay) sesByDay[k] += 1;
    if (k in okByDay) okByDay[k] += 1;
  }

  // Failed vs successful session analytics.
  const payments = db.all('payments');
  const failedPayments = payments.filter((p) => p.status === 'failed');
  for (const p of failedPayments) {
    const k = dayKey(p.createdAt);
    if (k in failByDay) failByDay[k] += 1;
  }
  const successfulSessions = completed.length;
  const failedSessions = failedPayments.length;
  const totalAttempts = successfulSessions + failedSessions;
  const successRate = totalAttempts ? round2((successfulSessions / totalAttempts) * 100) : 100;

  // Support workload.
  const openTickets = db.all('tickets').filter((t) => t.status !== 'resolved').length;
  const unreadAlerts = db.all('alerts').filter((a) => !a.read).length;

  const chargersByStatus = chargers.reduce((acc, c) => {
    acc[c.status] = (acc[c.status] || 0) + 1;
    return acc;
  }, {});

  // Live OCPP fleet health.
  const chargePoints = db.all('chargePoints');
  const cpOnline = chargePoints.filter((cp) => isOnline(cp.id)).length;
  const cpFaulted = chargePoints.filter((cp) =>
    Object.values(cp.connectors || {}).some((c) => c.status === 'Faulted' || (c.errorCode && c.errorCode !== 'NoError'))
  ).length;
  const pendingCommands = db.all('commands').filter((c) => c.status === 'pending' || c.status === 'sent').length;
  const dayAgo = Date.now() - 24 * 3600 * 1000;
  const recentFaults = db.all('faultEvents').filter((f) => new Date(f.at).getTime() > dayAgo).length;

  // Today's revenue.
  const todayKey = new Date().toISOString().slice(0, 10);
  const dailyRevenue = revByDay[todayKey] || 0;

  res.json({
    totals: {
      users: users.length,
      chargers: chargers.length,
      chargePoints: chargePoints.length,
      chargePointsOnline: cpOnline,
      chargePointsOffline: chargePoints.length - cpOnline,
      chargePointsFaulted: cpFaulted,
      activeSessions: activeSessions.length,
      completedSessions: completed.length,
      revenue: round2(revenue),
      dailyRevenue: round2(dailyRevenue),
      topUps: round2(topUps),
      energy: round2(energy),
      walletFloat: round2(walletFloat),
      pendingCommands,
      recentFaults,
      successfulSessions,
      failedSessions,
      successRate,
      openTickets,
      unreadAlerts,
    },
    chargersByStatus,
    revenueByDay: days.map((d) => ({ date: d, revenue: round2(revByDay[d]), sessions: sesByDay[d] })),
    sessionsByDay: days.map((d) => ({ date: d, successful: okByDay[d], failed: failByDay[d] })),
  });
});

// ---------------------------------------------------------------------------
// Chargers CRUD
// ---------------------------------------------------------------------------
const CONNECTORS = ['CCS2', 'CHAdeMO', 'Type 2 AC'];
const STATUSES = ['available', 'busy', 'offline'];

function sanitizeCharger(body, partial = false) {
  const out = {};
  const set = (key, val) => {
    if (val !== undefined) out[key] = val;
  };
  if (body.name !== undefined) set('name', String(body.name).trim());
  if (body.address !== undefined) set('address', String(body.address).trim());
  if (body.connector !== undefined) set('connector', CONNECTORS.includes(body.connector) ? body.connector : 'CCS2');
  if (body.status !== undefined) set('status', STATUSES.includes(body.status) ? body.status : 'available');
  if (body.powerKw !== undefined) set('powerKw', Math.max(1, Number(body.powerKw) || 0));
  if (body.pricePerKwh !== undefined) set('pricePerKwh', Math.max(0, Number(body.pricePerKwh) || 0));
  if (body.stalls !== undefined) set('stalls', Math.max(1, parseInt(body.stalls, 10) || 1));
  if (body.lat !== undefined) set('lat', Number(body.lat) || 0);
  if (body.lng !== undefined) set('lng', Number(body.lng) || 0);
  // OCPP charge point identity — the last path segment of the charger's connection URL.
  if (body.ocppId !== undefined) set('ocppId', String(body.ocppId).trim().replace(/\s+/g, ''));
  // Connectors (guns): [{ connectorId, type, powerKw }]
  if (Array.isArray(body.connectors)) {
    set(
      'connectors',
      body.connectors
        .map((c, i) => ({
          connectorId: parseInt(c.connectorId, 10) || i + 1,
          type: CONNECTORS.includes(c.type) ? c.type : 'CCS2',
          powerKw: Math.max(1, Number(c.powerKw) || 22),
        }))
        .slice(0, 8)
    );
  }
  return out;
}

router.post('/chargers', requireManage, (req, res) => {
  const data = sanitizeCharger(req.body || {});
  if (!data.name || !data.address) {
    return res.status(400).json({ error: 'Name and address are required.' });
  }
  const charger = {
    id: makeId('chg'),
    name: data.name,
    address: data.address,
    connector: data.connector || 'CCS2',
    powerKw: data.powerKw || 22,
    pricePerKwh: data.pricePerKwh ?? 15,
    status: data.status || 'available',
    stalls: data.stalls || 1,
    lat: data.lat || 0,
    lng: data.lng || 0,
    ocppId: data.ocppId || '',
    connectors: data.connectors || [{ connectorId: 1, type: data.connector || 'CCS2', powerKw: data.powerKw || 22 }],
  };
  db.insert('chargers', charger);
  res.status(201).json({ charger });
});

router.patch('/chargers/:id', requireManage, (req, res) => {
  const existing = db.find('chargers', (c) => c.id === req.params.id);
  if (!existing) return res.status(404).json({ error: 'Charger not found.' });
  const patch = sanitizeCharger(req.body || {}, true);
  const updated = db.update('chargers', existing.id, patch);
  res.json({ charger: updated });
});

router.delete('/chargers/:id', requireManage, (req, res) => {
  const chargers = db.all('chargers');
  const idx = chargers.findIndex((c) => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Charger not found.' });
  const active = db.find('sessions', (s) => s.chargerId === req.params.id && s.status === 'active');
  if (active) return res.status(409).json({ error: 'Cannot delete a charger with an active session.' });
  chargers.splice(idx, 1);
  db.replaceCollection('chargers', chargers);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Kiosk provisioning — the tablet fixed to a charger authenticates with a per-station
// token. Provisioning issues (or reuses) the token and returns the kiosk URL + a
// scannable provisioning QR to open it on the tablet.
// ---------------------------------------------------------------------------
function kioskBaseUrl(req) {
  return process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
}
function kioskPayload(req, station) {
  const url = `${kioskBaseUrl(req)}/kiosk?station=${station.id}&token=${station.kioskToken}`;
  return {
    url,
    token: station.kioskToken,
    provisionQr: `/api/kiosk/provision.png?station=${station.id}&token=${station.kioskToken}`,
    station: { id: station.id, name: station.name },
  };
}

router.post('/chargers/:id/kiosk', requireManage, (req, res) => {
  const station = db.find('chargers', (c) => c.id === req.params.id);
  if (!station) return res.status(404).json({ error: 'Charger not found.' });
  if (!station.kioskToken) {
    const token = crypto.randomBytes(16).toString('hex');
    db.update('chargers', station.id, { kioskToken: token });
    station.kioskToken = token;
  }
  res.json(kioskPayload(req, station));
});

router.post('/chargers/:id/kiosk/rotate', requireManage, (req, res) => {
  const station = db.find('chargers', (c) => c.id === req.params.id);
  if (!station) return res.status(404).json({ error: 'Charger not found.' });
  const token = crypto.randomBytes(16).toString('hex');
  db.update('chargers', station.id, { kioskToken: token });
  station.kioskToken = token;
  res.json(kioskPayload(req, station));
});

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
router.get('/users', (_req, res) => {
  const sessions = db.all('sessions');
  const txns = db.all('transactions');
  const users = db
    .filter('users', (u) => u.role === 'driver')
    .map((u) => {
      const userSessions = sessions.filter((s) => s.userId === u.id && s.status === 'completed');
      const spent = txns
        .filter((t) => t.userId === u.id && t.type === 'charge')
        .reduce((sum, t) => sum + Math.abs(t.amount), 0);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        walletBalance: u.walletBalance,
        vehicle: u.vehicle,
        sessions: userSessions.length,
        totalSpent: round2(spent),
        createdAt: u.createdAt,
      };
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ users });
});

// Credit or debit a user's wallet (operator adjustment / refund)
router.post('/users/:id/adjust', requireManage, (req, res) => {
  const user = db.find('users', (u) => u.id === req.params.id && u.role === 'driver');
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount === 0) {
    return res.status(400).json({ error: 'Enter a non-zero amount.' });
  }
  const newBalance = round2(Math.max(0, user.walletBalance + amount));
  db.update('users', user.id, { walletBalance: newBalance });
  const txn = {
    id: makeId('txn'),
    userId: user.id,
    type: 'adjustment',
    amount: round2(amount),
    balanceAfter: newBalance,
    description: req.body?.note?.trim() || (amount > 0 ? 'Operator credit' : 'Operator debit'),
    createdAt: new Date().toISOString(),
  };
  db.insert('transactions', txn);
  res.json({ balance: newBalance, transaction: txn });
});

// ---------------------------------------------------------------------------
// Sessions monitor (active + recent completed)
// ---------------------------------------------------------------------------
router.get('/sessions', (_req, res) => {
  const users = userMap();
  const chargers = chargerMap();
  const all = db.all('sessions');

  const active = all
    .filter((s) => s.status === 'active')
    .map((s) => {
      // OCPP/UPI sessions carry real metered energy; only simulated ones recompute from time.
      const metered = s.source === 'ocpp' || s.source === 'upi';
      const energyKwh = metered ? s.energyKwh || 0 : liveEnergy(s);
      return {
        ...s,
        energyKwh,
        cost: metered ? s.cost || 0 : round2(energyKwh * s.pricePerKwh),
        userName: users[s.userId]?.name || (s.source === 'upi' ? 'UPI guest' : '—'),
        chargerName: chargers[s.chargerId]?.name || '—',
      };
    });

  const completed = all
    .filter((s) => s.status === 'completed')
    .sort((a, b) => new Date(b.endedAt) - new Date(a.endedAt))
    .slice(0, 50)
    .map((s) => ({
      ...s,
      userName: users[s.userId]?.name || '—',
      chargerName: chargers[s.chargerId]?.name || '—',
    }));

  res.json({ active, completed });
});

// ---------------------------------------------------------------------------
// Transactions (platform-wide ledger)
// ---------------------------------------------------------------------------
router.get('/transactions', (req, res) => {
  const users = userMap();
  let txns = db.all('transactions');
  if (req.query.type) txns = txns.filter((t) => t.type === req.query.type);
  txns = txns
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 200)
    .map((t) => ({ ...t, userName: users[t.userId]?.name || '—', userEmail: users[t.userId]?.email || '' }));
  res.json({ transactions: txns });
});

// ---------------------------------------------------------------------------
// UPI customers + payments
// ---------------------------------------------------------------------------
router.get('/customers', (_req, res) => {
  const customers = db
    .all('customers')
    .slice()
    .sort((a, b) => new Date(b.lastChargeAt || b.createdAt) - new Date(a.lastChargeAt || a.createdAt));
  res.json({ customers });
});

router.get('/payments', (_req, res) => {
  const payments = db
    .all('payments')
    .slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 200);
  const totalCollected = payments
    .filter((p) => p.status === 'completed')
    .reduce((s, p) => s + (p.actualCost || 0), 0);
  res.json({ payments, totalCollected: round2(totalCollected), paymentMode: process.env.RAZORPAY_KEY_ID ? 'razorpay' : 'mock' });
});

// Backend authorization audit log (every charging attempt).
router.get('/authlogs', (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 100);
  const logs = db
    .all('authLogs')
    .slice()
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, limit);
  res.json({ logs });
});

// ---------------------------------------------------------------------------
// Customer Support — auto-generated tickets (faults / failed sessions) + manual
// ---------------------------------------------------------------------------
router.get('/tickets', (req, res) => {
  let tickets = db.all('tickets').slice().sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  if (req.query.status) tickets = tickets.filter((t) => t.status === req.query.status);
  const counts = db.all('tickets').reduce(
    (acc, t) => {
      acc.total += 1;
      acc[t.status] = (acc[t.status] || 0) + 1;
      return acc;
    },
    { total: 0, open: 0, in_progress: 0, resolved: 0 }
  );
  res.json({ tickets: tickets.slice(0, 200), counts });
});

// Open a ticket manually (operator-created support case).
router.post('/tickets', requireManage, (req, res) => {
  const { title, detail, customer, priority } = req.body || {};
  if (!title || !String(title).trim()) return res.status(400).json({ error: 'A title is required.' });
  const ticket = {
    id: makeId('tkt'),
    ref: `ZV-${makeId('').slice(-6).toUpperCase()}`,
    type: 'manual',
    status: 'open',
    priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
    title: String(title).trim(),
    detail: detail ? String(detail).trim() : '',
    stationId: null,
    stationName: null,
    cpId: null,
    connectorId: null,
    customer: customer || null,
    assignee: null,
    notes: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  db.insert('tickets', ticket);
  res.status(201).json({ ticket });
});

// Update a ticket — status, assignee, or append a note.
router.patch('/tickets/:id', requireManage, (req, res) => {
  const ticket = db.find('tickets', (t) => t.id === req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  const patch = { updatedAt: new Date().toISOString() };
  const { status, assignee, note } = req.body || {};
  if (status && ['open', 'in_progress', 'resolved'].includes(status)) patch.status = status;
  if (assignee !== undefined) patch.assignee = assignee ? String(assignee).trim() : null;
  if (note && String(note).trim()) {
    patch.notes = [...(ticket.notes || []), { by: req.user?.name || 'operator', text: String(note).trim(), at: new Date().toISOString() }];
  }
  const updated = db.update('tickets', ticket.id, patch);
  res.json({ ticket: updated });
});

// ---------------------------------------------------------------------------
// Operator alerts feed (faults, failed sessions, abnormal activity)
// ---------------------------------------------------------------------------
router.get('/alerts', (req, res) => {
  const alerts = db.all('alerts').slice().sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 200);
  const unread = db.all('alerts').filter((a) => !a.read).length;
  res.json({ alerts, unread });
});

// Mark alerts read (all, or a single id).
router.post('/alerts/read', requireManage, (req, res) => {
  const { id } = req.body || {};
  const alerts = db.all('alerts');
  if (id) {
    db.update('alerts', id, { read: true });
  } else {
    for (const a of alerts) if (!a.read) db.update('alerts', a.id, { read: true });
  }
  res.json({ ok: true });
});

export default router;
