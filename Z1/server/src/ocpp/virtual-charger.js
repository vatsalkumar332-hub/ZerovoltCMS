// In-process "virtual charger" — the same behaviour as tools/ocpp-simulator.js, but startable
// and stoppable from the CMS (Stations → Test charger) so testing needs NO terminal/simulator.
// It opens an OCPP 1.6J WebSocket to this same server, reports Available, and responds to
// RemoteStart/RemoteStop by running a metered session. It supports MULTIPLE CONNECTORS at once
// (one session per gun), so you can test two cars charging on one charger. One WebSocket per
// charger (by ocppId).
import WebSocket from 'ws';

// Enabled for demos/testing only — never attach a fake charger in a real deployment with real
// hardware. On by default in mock-payment mode; otherwise set ENABLE_TEST_CHARGER=true.
export function testChargerEnabled() {
  return process.env.ENABLE_TEST_CHARGER === 'true' || process.env.ALLOW_MOCK_PAYMENTS === 'true';
}

const registry = new Map(); // ocppId -> instance

function serverWsUrl(ocppId) {
  const port = process.env.PORT || 4000;
  return `ws://127.0.0.1:${port}/ocpp/${encodeURIComponent(ocppId)}`;
}

export function isVirtualRunning(ocppId) {
  return registry.has(ocppId);
}
export function listVirtual() {
  return [...registry.keys()];
}

export function startVirtualCharger(ocppId) {
  if (!ocppId) throw new Error('This station has no OCPP ID.');
  if (registry.has(ocppId)) return { running: true, already: true };

  const inst = {
    ocppId,
    ws: null,
    seq: 0,
    pending: new Map(),
    sessions: new Map(), // connectorId -> { transactionId, meterTimer, energyWh }
  };
  const uid = () => `vc-${Date.now().toString(36)}-${inst.seq++}`;

  function call(action, payload) {
    return new Promise((resolve) => {
      if (!inst.ws || inst.ws.readyState !== WebSocket.OPEN) return resolve({});
      const id = uid();
      inst.pending.set(id, resolve);
      inst.ws.send(JSON.stringify([2, id, action, payload]));
    });
  }
  function reply(id, payload) {
    if (inst.ws && inst.ws.readyState === WebSocket.OPEN) inst.ws.send(JSON.stringify([3, id, payload]));
  }
  function sampledMeter(s) {
    const powerW = 48000 + Math.round(Math.random() * 8000);
    const voltage = 396 + Math.round(Math.random() * 8);
    const current = Math.round((powerW / voltage) * 10) / 10;
    return {
      timestamp: new Date().toISOString(),
      sampledValue: [
        { measurand: 'Energy.Active.Import.Register', value: String(s.energyWh), unit: 'Wh' },
        { measurand: 'Power.Active.Import', value: String(powerW), unit: 'W' },
        { measurand: 'Voltage', value: String(voltage), unit: 'V', phase: 'L1' },
        { measurand: 'Current.Import', value: String(current), unit: 'A', phase: 'L1' },
        { measurand: 'Temperature', value: String(32 + Math.round(Math.random() * 10)), unit: 'Celsius' },
      ],
    };
  }
  async function startSession(connectorId, idTag) {
    const cid = Number(connectorId) || 1;
    if (inst.sessions.has(cid)) return;
    const s = { transactionId: null, meterTimer: null, energyWh: 1000 };
    inst.sessions.set(cid, s);
    await call('Authorize', { idTag });
    const res = await call('StartTransaction', {
      connectorId: cid,
      idTag,
      meterStart: s.energyWh,
      timestamp: new Date().toISOString(),
    });
    s.transactionId = res.transactionId ?? Math.floor(Math.random() * 1e6);
    await call('StatusNotification', { connectorId: cid, status: 'Charging', errorCode: 'NoError' });
    s.meterTimer = setInterval(async () => {
      s.energyWh += 900 + Math.round(Math.random() * 300);
      await call('MeterValues', { connectorId: cid, transactionId: s.transactionId, meterValue: [sampledMeter(s)] });
    }, 2000);
  }
  async function stopSession(cid) {
    const s = inst.sessions.get(cid);
    if (!s) return;
    if (s.meterTimer) clearInterval(s.meterTimer);
    inst.sessions.delete(cid);
    if (s.transactionId != null) {
      await call('StopTransaction', {
        transactionId: s.transactionId,
        idTag: 'TEST',
        meterStop: s.energyWh,
        timestamp: new Date().toISOString(),
        reason: 'Remote',
      });
    }
    await call('StatusNotification', { connectorId: cid, status: 'Available', errorCode: 'NoError' });
  }
  function stopByTxn(txnId) {
    for (const [cid, s] of inst.sessions) {
      if (String(s.transactionId) === String(txnId)) return stopSession(cid);
    }
    // No txn match (or none given) — stop the only running session if there is exactly one.
    if (inst.sessions.size === 1) return stopSession([...inst.sessions.keys()][0]);
  }

  const ws = new WebSocket(serverWsUrl(ocppId), ['ocpp1.6']);
  inst.ws = ws;

  ws.on('open', async () => {
    await call('BootNotification', {
      chargePointVendor: 'Zerovolt',
      chargePointModel: 'ZV-TestCharger',
      firmwareVersion: '1.6.3',
      chargePointSerialNumber: `TEST-${ocppId}`,
    });
    await call('StatusNotification', { connectorId: 1, status: 'Available', errorCode: 'NoError' });
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const [type, id] = msg;
    if (type === 3) {
      inst.pending.get(id)?.(msg[2] || {});
      inst.pending.delete(id);
      return;
    }
    if (type === 2) {
      const [, , action, payload] = msg;
      if (action === 'RemoteStartTransaction') {
        reply(id, { status: 'Accepted' });
        startSession(payload.connectorId || 1, payload.idTag || 'TEST');
      } else if (action === 'RemoteStopTransaction') {
        reply(id, { status: 'Accepted' });
        stopByTxn(payload.transactionId);
      } else if (action === 'TriggerMessage') {
        reply(id, { status: 'Accepted' });
      } else if (action === 'Reset' || action === 'ChangeAvailability') {
        reply(id, { status: 'Accepted' });
      } else if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify([4, id, 'NotImplemented', '', {}]));
      }
    }
  });

  ws.on('error', () => {});
  ws.on('close', () => {
    for (const s of inst.sessions.values()) if (s.meterTimer) clearInterval(s.meterTimer);
    inst.sessions.clear();
    registry.delete(ocppId);
  });

  registry.set(ocppId, inst);
  return { running: true };
}

export function stopVirtualCharger(ocppId) {
  const inst = registry.get(ocppId);
  if (!inst) return { running: false };
  try {
    for (const s of inst.sessions.values()) if (s.meterTimer) clearInterval(s.meterTimer);
    inst.ws?.close();
  } catch {
    /* ignore */
  }
  registry.delete(ocppId);
  return { running: false };
}
