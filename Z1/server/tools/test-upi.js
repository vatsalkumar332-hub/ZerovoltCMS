// Self-contained integration test for the UPI → OCPP charging flow.
// Runs the server in-process plus an embedded OCPP charge point, so the whole
// scan→pay→auto-start→budget-stop→settle loop is exercised in one Node process.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = '/tmp/zv-upitest';
fs.rmSync(DATA, { recursive: true, force: true });
process.env.DATA_DIR = DATA;
process.env.PORT = '4055';

const BASE = 'http://localhost:4055';
const CPID = 'CP-UPI-TEST';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(pathname, opts = {}) {
  const res = await fetch(BASE + pathname, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return res.json();
}

// ---- embedded OCPP charge point (idle, obeys RemoteStart/Stop) --------------
function startCharger() {
  const ws = new WebSocket(`ws://localhost:4055/ocpp/${CPID}`, ['ocpp1.6']);
  const pending = new Map();
  let seq = 0, energyWh = 500, txn = null, tag = null, timer = null;
  const uid = () => `c-${seq++}`;
  const call = (action, payload) => new Promise((res) => { const id = uid(); pending.set(id, res); ws.send(JSON.stringify([2, id, action, payload])); });
  const reply = (id, p) => ws.send(JSON.stringify([3, id, p]));

  async function start() {
    await call('Authorize', { idTag: tag });
    const r = await call('StartTransaction', { connectorId: 1, idTag: tag, meterStart: energyWh, timestamp: new Date().toISOString() });
    txn = r.transactionId;
    await call('StatusNotification', { connectorId: 1, status: 'Charging', errorCode: 'NoError' });
    timer = setInterval(async () => {
      energyWh += 1000;
      await call('MeterValues', { connectorId: 1, transactionId: txn, meterValue: [{ timestamp: new Date().toISOString(), sampledValue: [
        { measurand: 'Energy.Active.Import.Register', value: String(energyWh), unit: 'Wh' },
        { measurand: 'Power.Active.Import', value: '50000', unit: 'W' },
        { measurand: 'Voltage', value: '400', unit: 'V' },
        { measurand: 'SoC', value: '40', unit: 'Percent' },
      ] }] });
    }, 1000);
  }
  async function stop() {
    if (timer) clearInterval(timer); timer = null;
    if (txn == null) return;
    await call('StopTransaction', { transactionId: txn, idTag: tag, meterStop: energyWh, timestamp: new Date().toISOString(), reason: 'Local' });
    txn = null;
  }
  ws.on('open', async () => {
    await call('BootNotification', { chargePointVendor: 'Zerovolt', chargePointModel: 'ZV-Test', firmwareVersion: '1.6' });
    await call('StatusNotification', { connectorId: 1, status: 'Available', errorCode: 'NoError' });
  });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m[0] === 3) { pending.get(m[1])?.(m[2] || {}); pending.delete(m[1]); return; }
    if (m[0] === 2) {
      const [, id, action, payload] = m;
      reply(id, { status: 'Accepted' });
      if (action === 'RemoteStartTransaction') { tag = payload.idTag; if (txn == null) start(); }
      if (action === 'RemoteStopTransaction') stop();
    }
  });
  return ws;
}

async function main() {
  await import('../src/index.js'); // starts server + seeds
  await sleep(800);

  const login = await api('/api/auth/login', { method: 'POST', body: { email: 'admin@zerovolt.com', password: 'admin123' } });
  const token = login.token;
  const { chargers } = await api('/api/chargers');
  const station = chargers[0];
  console.log(`station: ${station.name} @ ₹${station.pricePerKwh}/kWh`);

  startCharger();
  await sleep(1500);
  await api(`/api/admin/ocpp/chargepoints/${CPID}/link`, { method: 'POST', token, body: { chargerId: station.id } });

  const info = await api(`/api/pay/station/${station.id}`);
  console.log(`pay page: mode=${info.mode} chargerOnline=${info.chargerOnline}`);

  const co = await api('/api/pay/checkout', { method: 'POST', body: { stationId: station.id, phone: '9876543210', name: 'Arjun', vehicle: 'KA01AB1234', amountInr: 100 } });
  console.log(`checkout: paymentId=${co.paymentId} budget=${co.energyBudgetKwh} kWh`);
  const conf = await api('/api/pay/confirm', { method: 'POST', body: { paymentId: co.paymentId } });
  console.log(`confirm: started=${conf.started}`);

  let status;
  for (let i = 0; i < 20; i++) {
    status = await api(`/api/pay/status/${co.paymentId}`);
    console.log(`  poll[${i}] status=${status.status} energy=${status.energyKwh} cost=${status.cost}`);
    if (status.status === 'completed') break;
    await sleep(1000);
  }

  const inv = await api(`/api/pay/invoice/${co.paymentId}`);
  console.log('INVOICE:', JSON.stringify(inv));
  const cust = await api('/api/admin/customers', { token });
  console.log('CUSTOMER:', JSON.stringify(cust.customers.map((c) => ({ name: c.name, phone: c.phone, sessions: c.sessions, paid: c.totalPaid, kWh: c.totalEnergyKwh }))));
  const pays = await api('/api/admin/payments', { token });
  console.log('PAYMENTS:', pays.paymentMode, 'collected=', pays.totalCollected, pays.payments.map((p) => ({ st: p.status, paid: p.amountInr, cost: p.actualCost, refund: p.refundInr })));

  const ok = status.status === 'completed' && inv.charged > 0 && inv.charged <= 100;
  console.log(ok ? '\n✅ UPI FLOW PASSED' : '\n❌ UPI FLOW FAILED');
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error('TEST ERROR:', e); process.exit(1); });
