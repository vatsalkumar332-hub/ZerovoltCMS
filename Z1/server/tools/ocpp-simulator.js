// OCPP 1.6J charge-point simulator — a software "charger" for testing the CSMS.
//
//   node tools/ocpp-simulator.js [url] [idTag]
//
// Defaults: ws://localhost:4000/ocpp/CP-SIM-01  idTag=DEMO-TAG
//
// It boots, reports Available, authorizes, starts a transaction, streams MeterValues
// (energy, power, voltage, current, temperature, SoC) for a bit, then stops — and stays
// connected so you can exercise remote commands (RemoteStart/Stop, Reset, TriggerMessage).
import WebSocket from 'ws';

const URL = process.argv[2] || 'ws://localhost:4000/ocpp/CP-SIM-01';
const ID_TAG = process.argv[3] || 'DEMO-TAG';
const CONNECTOR = 1;
const RUN_ONCE = process.env.RUN_ONCE === '1'; // exit after one session (used by tests)
const IDLE = process.env.IDLE === '1'; // don't auto-start; wait for RemoteStartTransaction (UPI flow)
let activeIdTag = ID_TAG;

let seq = 0;
const uid = () => `sim-${Date.now().toString(36)}-${seq++}`;
const pending = new Map();

let energyWh = 1000; // cumulative meter register
let soc = 22;
let transactionId = null;
let meterTimer = null;

const ws = new WebSocket(URL, ['ocpp1.6']);

function call(action, payload) {
  const id = uid();
  ws.send(JSON.stringify([2, id, action, payload]));
  return new Promise((resolve) => pending.set(id, resolve));
}
function result(id, payload) {
  ws.send(JSON.stringify([3, id, payload]));
}

function sampledMeter() {
  const powerW = 48000 + Math.round(Math.random() * 8000);
  const voltage = 396 + Math.round(Math.random() * 8);
  const current = Math.round((powerW / voltage) * 10) / 10;
  const temperature = 32 + Math.round(Math.random() * 10);
  return {
    timestamp: new Date().toISOString(),
    sampledValue: [
      { measurand: 'Energy.Active.Import.Register', value: String(energyWh), unit: 'Wh' },
      { measurand: 'Power.Active.Import', value: String(powerW), unit: 'W' },
      { measurand: 'Voltage', value: String(voltage), unit: 'V', phase: 'L1' },
      { measurand: 'Current.Import', value: String(current), unit: 'A', phase: 'L1' },
      { measurand: 'Temperature', value: String(temperature), unit: 'Celsius' },
      { measurand: 'SoC', value: String(Math.min(100, Math.round(soc))), unit: 'Percent' },
    ],
  };
}

async function startSession() {
  await call('Authorize', { idTag: activeIdTag });
  const res = await call('StartTransaction', {
    connectorId: CONNECTOR,
    idTag: activeIdTag,
    meterStart: energyWh,
    timestamp: new Date().toISOString(),
  });
  transactionId = res.transactionId;
  console.log(`[sim] StartTransaction → txn ${transactionId}, auth ${res.idTagInfo?.status}`);
  await call('StatusNotification', { connectorId: CONNECTOR, status: 'Charging', errorCode: 'NoError' });

  let ticks = 0;
  meterTimer = setInterval(async () => {
    energyWh += 900 + Math.round(Math.random() * 300);
    soc += 3;
    await call('MeterValues', { connectorId: CONNECTOR, transactionId, meterValue: [sampledMeter()] });
    console.log(`[sim] MeterValues → ${(energyWh / 1000).toFixed(2)} kWh, SoC ${Math.min(100, Math.round(soc))}%`);
    ticks += 1;
    if (RUN_ONCE && ticks >= 4) stopSession();
  }, 2000);
}

async function stopSession() {
  if (meterTimer) clearInterval(meterTimer);
  meterTimer = null;
  if (transactionId == null) return;
  await call('StopTransaction', {
    transactionId,
    idTag: activeIdTag,
    meterStop: energyWh,
    timestamp: new Date().toISOString(),
    reason: 'Local',
  });
  console.log(`[sim] StopTransaction → txn ${transactionId} (${(energyWh / 1000).toFixed(2)} kWh total)`);
  transactionId = null;
  await call('StatusNotification', { connectorId: CONNECTOR, status: 'Available', errorCode: 'NoError' });
  if (RUN_ONCE) setTimeout(() => process.exit(0), 500);
}

ws.on('open', async () => {
  console.log(`[sim] connected to ${URL}`);
  await call('BootNotification', {
    chargePointVendor: 'Zerovolt',
    chargePointModel: 'ZV-Sim-DC60',
    firmwareVersion: '1.6.3',
    chargePointSerialNumber: 'SIM-0001',
  });
  console.log('[sim] BootNotification accepted');
  await call('StatusNotification', { connectorId: 1, status: 'Available', errorCode: 'NoError' });
  if (IDLE) {
    console.log('[sim] idle — waiting for RemoteStartTransaction (UPI flow)');
  } else {
    await startSession();
  }
});

// Handle CSMS -> charge point commands + resolve our own call results.
ws.on('message', (raw) => {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    return;
  }
  const [type, id] = msg;
  if (type === 3) {
    pending.get(id)?.(msg[2] || {});
    pending.delete(id);
    return;
  }
  if (type === 2) {
    const [, , action, payload] = msg;
    console.log(`[sim] << ${action}`, JSON.stringify(payload));
    if (action === 'RemoteStartTransaction') {
      result(id, { status: 'Accepted' });
      if (payload.idTag) activeIdTag = payload.idTag; // use the token the CSMS sent (e.g. UPI PAY-…)
      if (transactionId == null) startSession();
    } else if (action === 'RemoteStopTransaction') {
      result(id, { status: 'Accepted' });
      stopSession();
    } else if (action === 'TriggerMessage') {
      result(id, { status: 'Accepted' });
      if (payload.requestedMessage === 'MeterValues' && transactionId != null) {
        call('MeterValues', { connectorId: CONNECTOR, transactionId, meterValue: [sampledMeter()] });
      } else if (payload.requestedMessage === 'Heartbeat') {
        call('Heartbeat', {});
      }
    } else if (action === 'Reset') {
      result(id, { status: 'Accepted' });
      console.log('[sim] resetting…');
    } else if (action === 'ChangeAvailability') {
      result(id, { status: 'Accepted' });
    } else {
      ws.send(JSON.stringify([4, id, 'NotImplemented', '', {}]));
    }
  }
});

ws.on('error', (e) => console.error('[sim] error:', e.message));
ws.on('close', () => {
  if (meterTimer) clearInterval(meterTimer);
  console.log('[sim] disconnected');
});
