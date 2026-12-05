import express from 'express';
import { db } from '../db.js';
import { requireAuth, requireAdmin, requireManage } from '../auth.js';
import { sendCall, isOnline } from '../ocpp/csms.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

function decorate(cp) {
  const station = cp.chargerId
    ? db.find('chargers', (c) => c.id === cp.chargerId)
    : db.find('chargers', (c) => c.ocppId === cp.id);
  const activeTxn = db.find('ocppTransactions', (t) => t.cpId === cp.id && t.status === 'active');
  return {
    ...cp,
    online: isOnline(cp.id), // live socket state wins over stored flag
    stationName: station ? station.name : null,
    stationId: station ? station.id : null,
    activeTransactionId: activeTxn ? activeTxn.id : null,
  };
}

// List all charge points (known + live)
router.get('/chargepoints', (_req, res) => {
  const chargePoints = db
    .all('chargePoints')
    .map(decorate)
    .sort((a, b) => Number(b.online) - Number(a.online));
  res.json({ chargePoints });
});

// One charge point + its recent transactions
router.get('/chargepoints/:cpId', (req, res) => {
  const cp = db.find('chargePoints', (c) => c.id === req.params.cpId);
  if (!cp) return res.status(404).json({ error: 'Charge point not found.' });
  const transactions = db
    .filter('ocppTransactions', (t) => t.cpId === cp.id)
    .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
    .slice(0, 25);
  res.json({ chargePoint: decorate(cp), transactions });
});

// Telemetry time-series (most recent first)
router.get('/chargepoints/:cpId/telemetry', (req, res) => {
  const limit = Math.min(500, Number(req.query.limit) || 60);
  const rows = db
    .filter('meterValues', (m) => m.cpId === req.params.cpId)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, limit);
  res.json({ telemetry: rows });
});

// Link / unlink a charge point to a CMS station
router.post('/chargepoints/:cpId/link', requireManage, (req, res) => {
  const cp = db.find('chargePoints', (c) => c.id === req.params.cpId);
  if (!cp) return res.status(404).json({ error: 'Charge point not found.' });
  const { chargerId } = req.body || {};
  if (chargerId) {
    const station = db.find('chargers', (c) => c.id === chargerId);
    if (!station) return res.status(404).json({ error: 'Station not found.' });
    db.update('chargers', station.id, { ocppId: cp.id });
  }
  const updated = db.update('chargePoints', cp.id, { chargerId: chargerId || null });
  res.json({ chargePoint: decorate(updated) });
});

// ---- Remote control (CSMS -> charge point) --------------------------------
// Sends a command; retries once on timeout (network blip) before failing.
async function command(res, cpId, action, payload) {
  if (!isOnline(cpId)) return res.status(409).json({ error: 'Charge point is offline.' });
  try {
    const result = await sendCall(cpId, action, payload);
    return res.json({ ok: true, action, result });
  } catch (e) {
    if (/Timed out/i.test(e.message) && isOnline(cpId)) {
      try {
        const result = await sendCall(cpId, action, payload, { allowDuplicate: true });
        return res.json({ ok: true, action, result, retried: true });
      } catch (e2) {
        return res.status(502).json({ error: e2.message });
      }
    }
    return res.status(502).json({ error: e.message });
  }
}

router.post('/chargepoints/:cpId/remote-start', requireManage, (req, res) => {
  const { connectorId = 1, idTag } = req.body || {};
  if (!idTag) return res.status(400).json({ error: 'idTag is required.' });
  command(res, req.params.cpId, 'RemoteStartTransaction', { connectorId: Number(connectorId), idTag });
});

router.post('/chargepoints/:cpId/remote-stop', requireManage, (req, res) => {
  const { transactionId } = req.body || {};
  if (!transactionId) return res.status(400).json({ error: 'transactionId is required.' });
  command(res, req.params.cpId, 'RemoteStopTransaction', { transactionId: Number(transactionId) });
});

router.post('/chargepoints/:cpId/reset', requireManage, (req, res) => {
  const type = req.body?.type === 'Hard' ? 'Hard' : 'Soft';
  command(res, req.params.cpId, 'Reset', { type });
});

router.post('/chargepoints/:cpId/availability', requireManage, (req, res) => {
  const { connectorId = 0, type } = req.body || {};
  const t = type === 'Inoperative' ? 'Inoperative' : 'Operative';
  command(res, req.params.cpId, 'ChangeAvailability', { connectorId: Number(connectorId), type: t });
});

router.post('/chargepoints/:cpId/trigger', requireManage, (req, res) => {
  const { requestedMessage = 'MeterValues', connectorId } = req.body || {};
  const payload = { requestedMessage };
  if (connectorId != null) payload.connectorId = Number(connectorId);
  command(res, req.params.cpId, 'TriggerMessage', payload);
});

router.post('/chargepoints/:cpId/unlock', requireManage, (req, res) => {
  command(res, req.params.cpId, 'UnlockConnector', { connectorId: Number(req.body?.connectorId) || 1 });
});

router.post('/chargepoints/:cpId/get-configuration', requireManage, (req, res) => {
  const payload = {};
  if (Array.isArray(req.body?.key) && req.body.key.length) payload.key = req.body.key;
  command(res, req.params.cpId, 'GetConfiguration', payload);
});

router.post('/chargepoints/:cpId/change-configuration', requireManage, (req, res) => {
  const { key, value } = req.body || {};
  if (!key) return res.status(400).json({ error: 'key is required.' });
  command(res, req.params.cpId, 'ChangeConfiguration', { key: String(key), value: String(value ?? '') });
});

router.post('/chargepoints/:cpId/clear-charging-profile', requireManage, (req, res) => {
  command(res, req.params.cpId, 'ClearChargingProfile', req.body?.id ? { id: Number(req.body.id) } : {});
});

router.post('/chargepoints/:cpId/get-diagnostics', requireManage, (req, res) => {
  const { location } = req.body || {};
  if (!location) return res.status(400).json({ error: 'An upload location (URL) is required.' });
  command(res, req.params.cpId, 'GetDiagnostics', { location: String(location) });
});

router.post('/chargepoints/:cpId/update-firmware', requireManage, (req, res) => {
  const { location, retrieveDate } = req.body || {};
  if (!location) return res.status(400).json({ error: 'A firmware location (URL) is required.' });
  command(res, req.params.cpId, 'UpdateFirmware', {
    location: String(location),
    retrieveDate: retrieveDate || new Date().toISOString(),
  });
});

// ---- Advanced charger profile ---------------------------------------------
function round2(n) {
  return Math.round(n * 100) / 100;
}
function whoLabel(txn) {
  if (txn.paymentId) {
    const pay = db.find('payments', (p) => p.id === txn.paymentId);
    return pay ? `UPI · ${pay.phone}` : 'UPI guest';
  }
  if (txn.userId) {
    const u = db.find('users', (x) => x.id === txn.userId);
    return u ? u.name : 'Driver';
  }
  return txn.idTag || '—';
}
function buildProfile(cp) {
  const sessions = db
    .filter('ocppTransactions', (t) => t.cpId === cp.id)
    .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt))
    .map((t) => ({
      id: t.id,
      who: whoLabel(t),
      status: t.status,
      energyKwh: t.energyKwh || 0,
      startedAt: t.startedAt,
      stoppedAt: t.stoppedAt,
      stopReason: t.stopReason || null,
    }));
  const faults = db
    .filter('faultEvents', (f) => f.cpId === cp.id)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 100);
  const completed = sessions.filter((s) => s.status === 'completed');
  const stats = {
    totalSessions: completed.length,
    totalEnergyKwh: round2(completed.reduce((s, x) => s + (x.energyKwh || 0), 0)),
    faultCount: db.filter('faultEvents', (f) => f.cpId === cp.id).length,
    firstSeenAt: cp.firstSeenAt || cp.createdAt,
    lastBootAt: cp.lastBootAt,
    lastHeartbeatAt: cp.lastHeartbeatAt,
  };
  return { chargePoint: decorate(cp), stats, sessions: sessions.slice(0, 40), faults, firmware: cp.firmwareHistory || [] };
}

router.get('/chargepoints/:cpId/profile', (req, res) => {
  const cp = db.find('chargePoints', (c) => c.id === req.params.cpId);
  if (!cp) return res.status(404).json({ error: 'Charge point not found.' });
  res.json(buildProfile(cp));
});

router.get('/chargepoints/:cpId/logs', (req, res) => {
  const limit = Math.min(300, Number(req.query.limit) || 100);
  const logs = db
    .filter('ocppLogs', (l) => l.cpId === req.params.cpId)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, limit);
  res.json({ logs });
});

// Remote command queue + history for a charger.
router.get('/chargepoints/:cpId/commands', (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 50);
  const commands = db
    .filter('commands', (c) => c.cpId === req.params.cpId)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, limit);
  res.json({ commands });
});

// Downloadable HTML report (printable / save-as-PDF from the browser).
router.get('/chargepoints/:cpId/report', (req, res) => {
  const cp = db.find('chargePoints', (c) => c.id === req.params.cpId);
  if (!cp) return res.status(404).json({ error: 'Charge point not found.' });
  const p = buildProfile(cp);
  const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const dt = (s) => (s ? new Date(s).toLocaleString('en-IN') : '—');
  const rows = (arr, cols) => arr.map((r) => `<tr>${cols.map((c) => `<td>${esc(c(r))}</td>`).join('')}</tr>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Charger report ${esc(cp.id)}</title>
<style>body{font-family:system-ui,Arial,sans-serif;color:#0f172a;max-width:860px;margin:24px auto;padding:0 16px}
h1{margin:0 0 2px}h2{margin:26px 0 8px;font-size:16px;border-bottom:2px solid #16a34a;padding-bottom:4px}
.muted{color:#64748b}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:12px}
.tile{background:#f8fafc;border:1px solid #e5e9f0;border-radius:10px;padding:12px}.tile b{font-size:20px}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:6px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid #eef2f7}
th{color:#64748b;font-size:11px;text-transform:uppercase}.tag{background:#eef2f7;border-radius:5px;padding:1px 6px;font-size:12px}</style></head>
<body>
<h1>⚡ Zerovolt — Charger Report</h1>
<div class="muted">${esc(cp.id)} · generated ${dt(req.query.now || undefined) === '—' ? new Date().toLocaleString('en-IN') : new Date().toLocaleString('en-IN')}</div>
<h2>Overview</h2>
<table>
<tr><th>Charge point</th><td>${esc(cp.id)}</td><th>Station</th><td>${esc(p.chargePoint.stationName || '—')}</td></tr>
<tr><th>Vendor / Model</th><td>${esc(cp.vendor)} ${esc(cp.model)}</td><th>Firmware</th><td>${esc(cp.firmwareVersion || '—')}</td></tr>
<tr><th>Serial</th><td>${esc(cp.serialNumber || '—')}</td><th>Connection</th><td>${p.chargePoint.online ? 'Online' : 'Offline'}</td></tr>
<tr><th>First seen</th><td>${dt(p.stats.firstSeenAt)}</td><th>Last seen</th><td>${dt(p.stats.lastHeartbeatAt)}</td></tr>
</table>
<div class="grid">
<div class="tile"><div class="muted">Total sessions</div><b>${p.stats.totalSessions}</b></div>
<div class="tile"><div class="muted">Energy delivered</div><b>${p.stats.totalEnergyKwh} kWh</b></div>
<div class="tile"><div class="muted">Faults recorded</div><b>${p.stats.faultCount}</b></div>
</div>
<h2>Session history (${p.sessions.length})</h2>
<table><thead><tr><th>Txn</th><th>Who</th><th>Energy</th><th>Started</th><th>Ended</th><th>Status</th></tr></thead>
<tbody>${rows(p.sessions, [s=>s.id, s=>s.who, s=>s.energyKwh+' kWh', s=>dt(s.startedAt), s=>dt(s.stoppedAt), s=>s.status]) || '<tr><td colspan=6 class=muted>No sessions</td></tr>'}</tbody></table>
<h2>Fault history (${p.faults.length})</h2>
<table><thead><tr><th>When</th><th>Connector</th><th>Status</th><th>Error</th><th>Info</th></tr></thead>
<tbody>${rows(p.faults, [f=>dt(f.at), f=>f.connectorId, f=>f.status, f=>f.errorCode, f=>f.info]) || '<tr><td colspan=5 class=muted>No faults recorded</td></tr>'}</tbody></table>
<h2>Firmware history (${p.firmware.length})</h2>
<table><thead><tr><th>Version</th><th>Reported</th></tr></thead>
<tbody>${rows(p.firmware, [f=>f.version, f=>dt(f.at)]) || '<tr><td colspan=2 class=muted>No firmware changes recorded</td></tr>'}</tbody></table>
<p class="muted" style="margin-top:30px">Generated by Zerovolt CMS. Tip: use your browser's Print → Save as PDF.</p>
</body></html>`;
  res
    .type('html')
    .set('Content-Disposition', `attachment; filename="zerovolt-charger-report-${cp.id}.html"`)
    .send(html);
});

export default router;
