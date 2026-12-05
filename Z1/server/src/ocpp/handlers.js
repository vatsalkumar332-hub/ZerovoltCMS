// Inbound OCPP 1.6J message handlers: telemetry capture, RFID/idTag authorization,
// real transactions billed to the driver wallet, and live status sync to stations.
import { db, makeId } from '../db.js';
import { refund as providerRefund, MODE as PAY_MODE } from '../payments/provider.js';
import { reportFault } from '../lib/support.js';

const MAX_METER_ROWS = 500; // cap telemetry rows per charge point (JSON store)

function round2(n) {
  return Math.round(n * 100) / 100;
}
function nowIso() {
  return new Date().toISOString();
}

// ---- charge point registry (DB side) --------------------------------------
function getOrCreateChargePoint(cpId) {
  let cp = db.find('chargePoints', (c) => c.id === cpId);
  if (!cp) {
    cp = {
      id: cpId,
      vendor: '',
      model: '',
      firmwareVersion: '',
      serialNumber: '',
      connection: 'online',
      lastBootAt: null,
      lastHeartbeatAt: null,
      connectors: {}, // connectorId -> { status, errorCode, updatedAt }
      chargerId: null, // linked station (chargers collection) if mapped
      latest: {}, // latest normalized measurands
      createdAt: nowIso(),
    };
    db.insert('chargePoints', cp);
  }
  return cp;
}

function linkedStation(cp) {
  if (cp.chargerId) return db.find('chargers', (c) => c.id === cp.chargerId);
  // Auto-link by convention: a station can carry an `ocppId` equal to the cp id.
  return db.find('chargers', (c) => c.ocppId === cp.id);
}

// Map an OCPP connector status to our station status.
function stationStatusFor(ocppStatus) {
  switch (ocppStatus) {
    case 'Available':
      return 'available';
    case 'Charging':
    case 'Preparing':
    case 'Finishing':
    case 'SuspendedEV':
    case 'SuspendedEVSE':
    case 'Reserved':
      return 'busy';
    case 'Unavailable':
    case 'Faulted':
      return 'offline';
    default:
      return null;
  }
}

function nextTransactionId() {
  const ids = db.all('ocppTransactions').map((t) => Number(t.id) || 0);
  return (ids.length ? Math.max(...ids) : 1000) + 1;
}

function userByIdTag(idTag) {
  if (!idTag) return null;
  return db.find('users', (u) => u.rfidTag && u.rfidTag.toLowerCase() === String(idTag).toLowerCase());
}

// A one-time UPI payment idTag that has been paid but not yet consumed.
function paymentByIdTag(idTag) {
  if (!idTag) return null;
  return db.find('payments', (p) => p.idTag === idTag && (p.status === 'paid' || p.status === 'charging'));
}

// Accept/Blocked/Invalid decision for an idTag (driver RFID or UPI payment token).
function authorizeIdTag(idTag) {
  const payment = paymentByIdTag(idTag);
  if (payment) return { status: 'Accepted', user: null, payment };
  const user = userByIdTag(idTag);
  if (!user) return { status: 'Invalid', user: null };
  if ((user.walletBalance || 0) <= 0) return { status: 'Blocked', user };
  return { status: 'Accepted', user };
}

// ---- MeterValues parsing ---------------------------------------------------
// Normalize sampledValues into a flat measurand object with sane units.
function parseMeterValue(meterValue) {
  const out = { timestamp: meterValue.timestamp || nowIso(), samples: [] };
  for (const sv of meterValue.sampledValue || []) {
    const measurand = sv.measurand || 'Energy.Active.Import.Register';
    const value = Number(sv.value);
    const unit = sv.unit;
    out.samples.push({ measurand, value: sv.value, unit, phase: sv.phase });
    if (Number.isNaN(value)) continue;
    switch (measurand) {
      case 'Energy.Active.Import.Register':
        out.energyWh = unit === 'kWh' ? value * 1000 : value;
        break;
      case 'Power.Active.Import':
        out.powerW = unit === 'kW' ? value * 1000 : value;
        break;
      case 'Voltage':
        out.voltageV = value;
        break;
      case 'Current.Import':
        out.currentA = value;
        break;
      case 'Temperature':
        out.temperatureC = value;
        break;
      case 'SoC':
        out.soc = value;
        break;
      case 'Frequency':
        out.frequencyHz = value;
        break;
      default:
        break;
    }
  }
  return out;
}

function trimMeterValues(cpId) {
  const rows = db.all('meterValues');
  const mine = rows.filter((r) => r.cpId === cpId);
  if (mine.length <= MAX_METER_ROWS) return;
  const excess = mine
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
    .slice(0, mine.length - MAX_METER_ROWS);
  const drop = new Set(excess.map((r) => r.id));
  db.replaceCollection('meterValues', rows.filter((r) => !drop.has(r.id)));
}

// ---- OCPP communication log (ring buffer per charge point) -----------------
const MAX_LOG_ROWS = 300;
export function recordLog(cpId, direction, messageType, action, payload) {
  let body = '';
  try {
    body = typeof payload === 'string' ? payload : JSON.stringify(payload ?? {});
  } catch {
    body = '';
  }
  if (body.length > 1500) body = body.slice(0, 1500) + '…';
  db.insert('ocppLogs', {
    id: makeId('log'),
    cpId,
    direction, // 'in' (charger→CSMS) | 'out' (CSMS→charger)
    messageType, // CALL | CALLRESULT | CALLERROR
    action: action || null,
    body,
    at: nowIso(),
  });
  const rows = db.all('ocppLogs');
  const mine = rows.filter((r) => r.cpId === cpId);
  if (mine.length > MAX_LOG_ROWS) {
    const excess = mine
      .sort((a, b) => new Date(a.at) - new Date(b.at))
      .slice(0, mine.length - MAX_LOG_ROWS);
    const drop = new Set(excess.map((r) => r.id));
    db.replaceCollection('ocppLogs', rows.filter((r) => !drop.has(r.id)));
  }
}

// ---- billing helpers -------------------------------------------------------
function billWallet(user, energyKwh, pricePerKwh, chargerName) {
  const cost = round2(energyKwh * pricePerKwh);
  const newBalance = round2(Math.max(0, (user.walletBalance || 0) - cost));
  db.update('users', user.id, { walletBalance: newBalance });
  db.insert('transactions', {
    id: makeId('txn'),
    userId: user.id,
    type: 'charge',
    amount: -cost,
    balanceAfter: newBalance,
    description: `Charging • ${chargerName} • ${energyKwh} kWh (OCPP)`,
    createdAt: nowIso(),
  });
  return { cost, newBalance };
}

// Settle a prepaid UPI payment when its session ends: cap the charge at the paid
// amount, refund the unused balance, update the customer, and record revenue.
function settlePayment(paymentId, energyKwh, cost) {
  const pay = db.find('payments', (p) => p.id === paymentId);
  if (!pay || pay.status === 'completed') return;
  const actualCost = round2(Math.min(cost, pay.amountInr));
  const refundInr = round2(Math.max(0, pay.amountInr - actualCost));

  db.update('payments', pay.id, {
    status: 'completed',
    energyKwh,
    actualCost,
    refundInr,
    completedAt: nowIso(),
  });

  const customer = db.find('customers', (c) => c.id === pay.customerId);
  if (customer) {
    db.update('customers', customer.id, {
      totalPaid: round2((customer.totalPaid || 0) + actualCost),
      totalEnergyKwh: round2((customer.totalEnergyKwh || 0) + energyKwh),
      sessions: (customer.sessions || 0) + 1,
      lastChargeAt: nowIso(),
    });
  }

  // Record revenue in the ledger (guest customer → userId null).
  db.insert('transactions', {
    id: makeId('txn'),
    userId: null,
    type: 'upi',
    amount: -actualCost,
    balanceAfter: null,
    description: `UPI • ${pay.stationName} • ${energyKwh} kWh • ${pay.phone}`,
    createdAt: nowIso(),
  });

  // Refund the unused prepaid balance (real refund in production; recorded in mock).
  if (refundInr > 0 && pay.razorpayPaymentId) {
    providerRefund(pay.razorpayPaymentId, refundInr)
      .then((r) => db.update('payments', pay.id, { refundId: r.id, refundStatus: r.status }))
      .catch((e) => db.update('payments', pay.id, { refundStatus: `failed: ${e.message}` }));
  }
}

// ===========================================================================
// Inbound handlers
// ===========================================================================
export const inboundHandlers = {
  _onConnect(cpId) {
    const cp = getOrCreateChargePoint(cpId);
    db.update('chargePoints', cp.id, { connection: 'online' });
  },
  _onDisconnect(cpId) {
    const cp = db.find('chargePoints', (c) => c.id === cpId);
    if (cp) db.update('chargePoints', cp.id, { connection: 'offline' });
    // Reflect offline on the linked station immediately.
    const station = db.find('chargers', (c) => c.ocppId === cpId);
    if (station) db.update('chargers', station.id, { status: 'offline' });
  },

  BootNotification(cpId, payload) {
    const cp = getOrCreateChargePoint(cpId);
    // Track firmware history when the reported version changes.
    const fw = payload.firmwareVersion;
    const firmwareHistory = [...(cp.firmwareHistory || [])];
    if (fw && fw !== cp.firmwareVersion) {
      firmwareHistory.push({ version: fw, at: nowIso() });
    }
    db.update('chargePoints', cp.id, {
      vendor: payload.chargePointVendor || cp.vendor,
      model: payload.chargePointModel || cp.model,
      firmwareVersion: fw || cp.firmwareVersion,
      serialNumber: payload.chargePointSerialNumber || cp.serialNumber,
      connection: 'online',
      lastBootAt: nowIso(),
      firstSeenAt: cp.firstSeenAt || nowIso(),
      firmwareHistory,
    });
    return { status: 'Accepted', currentTime: nowIso(), interval: 30 };
  },

  Heartbeat(cpId) {
    const cp = db.find('chargePoints', (c) => c.id === cpId);
    if (cp) db.update('chargePoints', cp.id, { lastHeartbeatAt: nowIso() });
    return { currentTime: nowIso() };
  },

  StatusNotification(cpId, payload) {
    const cp = getOrCreateChargePoint(cpId);
    const connectors = { ...cp.connectors };
    connectors[payload.connectorId] = {
      status: payload.status,
      errorCode: payload.errorCode,
      info: payload.info,
      updatedAt: nowIso(),
    };
    db.update('chargePoints', cp.id, { lastHeartbeatAt: nowIso(), connectors });

    // Record a fault event when the charger reports an error or a Faulted state.
    const hasFault = (payload.errorCode && payload.errorCode !== 'NoError') || payload.status === 'Faulted';
    if (hasFault) {
      db.insert('faultEvents', {
        id: makeId('flt'),
        cpId,
        connectorId: payload.connectorId,
        status: payload.status,
        errorCode: payload.errorCode || 'Unknown',
        info: payload.info || payload.vendorErrorCode || '',
        at: nowIso(),
      });
      // Auto-ticket + operator alert + email.
      reportFault({
        station: linkedStation(cp),
        cpId,
        connectorId: payload.connectorId,
        errorCode: payload.errorCode || 'Unknown',
        info: payload.info || payload.vendorErrorCode || '',
      });
    }

    // connectorId 0 is the charge point as a whole; 1+ are physical connectors.
    if (payload.connectorId >= 1) {
      const station = linkedStation(cp);
      const mapped = stationStatusFor(payload.status);
      if (station && mapped) db.update('chargers', station.id, { status: mapped });
    }
    return {};
  },

  Authorize(cpId, payload) {
    const { status } = authorizeIdTag(payload.idTag);
    return { idTagInfo: { status } };
  },

  StartTransaction(cpId, payload) {
    const cp = getOrCreateChargePoint(cpId);
    const station = linkedStation(cp);
    const auth = authorizeIdTag(payload.idTag);
    const transactionId = nextTransactionId();

    const payment = auth.payment || null;
    const price = payment ? payment.pricePerKwh : station ? station.pricePerKwh : 0;
    const ocppTxn = {
      id: transactionId,
      cpId,
      connectorId: payload.connectorId,
      idTag: payload.idTag,
      userId: auth.user ? auth.user.id : null,
      paymentId: payment ? payment.id : null,
      meterStart: Number(payload.meterStart) || 0, // Wh
      meterStop: null,
      pricePerKwh: price,
      chargerName: station ? station.name : cpId,
      status: 'active',
      startedAt: payload.timestamp || nowIso(),
      stoppedAt: null,
      sessionId: null,
    };

    // Open a Zerovolt session for a recognised driver OR a paid UPI customer.
    if (auth.user || payment) {
      const session = {
        id: makeId('ses'),
        userId: auth.user ? auth.user.id : null,
        customerId: payment ? payment.customerId : null,
        chargerId: station ? station.id : null,
        connectorId: payload.connectorId,
        source: payment ? 'upi' : 'ocpp',
        ocppTransactionId: transactionId,
        paymentId: payment ? payment.id : null,
        paidAmount: payment ? payment.amountInr : null,
        energyBudgetKwh: payment ? payment.energyBudgetKwh : null,
        status: 'active',
        powerKw: station ? station.powerKw : 0,
        pricePerKwh: price,
        energyKwh: 0,
        cost: 0,
        startedAt: ocppTxn.startedAt,
        endedAt: null,
      };
      db.insert('sessions', session);
      ocppTxn.sessionId = session.id;
      if (payment) {
        db.update('payments', payment.id, {
          status: 'charging',
          sessionId: session.id,
          ocppTransactionId: transactionId,
          startedAt: session.startedAt,
        });
      }
    }
    db.insert('ocppTransactions', ocppTxn);

    return {
      transactionId,
      idTagInfo: { status: auth.status === 'Accepted' ? 'Accepted' : auth.status },
    };
  },

  MeterValues(cpId, payload) {
    const cp = getOrCreateChargePoint(cpId);
    const txn = payload.transactionId
      ? db.find('ocppTransactions', (t) => t.id === Number(payload.transactionId))
      : null;

    let latest = { ...cp.latest };
    for (const mv of payload.meterValue || []) {
      const parsed = parseMeterValue(mv);
      db.insert('meterValues', {
        id: makeId('mv'),
        cpId,
        connectorId: payload.connectorId,
        transactionId: payload.transactionId || null,
        timestamp: parsed.timestamp,
        energyWh: parsed.energyWh ?? null,
        powerW: parsed.powerW ?? null,
        voltageV: parsed.voltageV ?? null,
        currentA: parsed.currentA ?? null,
        temperatureC: parsed.temperatureC ?? null,
        soc: parsed.soc ?? null,
        frequencyHz: parsed.frequencyHz ?? null,
        samples: parsed.samples,
      });
      latest = {
        ...latest,
        energyWh: parsed.energyWh ?? latest.energyWh,
        powerW: parsed.powerW ?? latest.powerW,
        voltageV: parsed.voltageV ?? latest.voltageV,
        currentA: parsed.currentA ?? latest.currentA,
        temperatureC: parsed.temperatureC ?? latest.temperatureC,
        soc: parsed.soc ?? latest.soc,
        frequencyHz: parsed.frequencyHz ?? latest.frequencyHz,
        at: parsed.timestamp,
      };

      // Live-update the linked session's energy/cost from the cumulative register.
      if (txn && txn.status === 'active' && parsed.energyWh != null && txn.sessionId) {
        const energyKwh = round2(Math.max(0, (parsed.energyWh - txn.meterStart) / 1000));
        const cost = round2(energyKwh * txn.pricePerKwh);
        db.update('sessions', txn.sessionId, { energyKwh, cost });

        // Prepaid (UPI) budget enforcement: stop the charger once the paid amount is used.
        if (txn.paymentId) {
          const pay = db.find('payments', (p) => p.id === txn.paymentId);
          if (pay && !pay.stopRequested && cost >= pay.amountInr) {
            db.update('payments', pay.id, { stopRequested: true });
            import('./csms.js').then(({ sendCall }) =>
              sendCall(cpId, 'RemoteStopTransaction', { transactionId: txn.id }).catch(() => {})
            );
          }
        }
      }
    }
    db.update('chargePoints', cp.id, { latest, lastHeartbeatAt: nowIso() });
    trimMeterValues(cpId);
    return {};
  },

  StopTransaction(cpId, payload) {
    const txn = db.find('ocppTransactions', (t) => t.id === Number(payload.transactionId));
    if (!txn || txn.status !== 'active') return { idTagInfo: { status: 'Accepted' } };

    const meterStop = Number(payload.meterStop) || txn.meterStart;
    const energyKwh = round2(Math.max(0, (meterStop - txn.meterStart) / 1000));
    db.update('ocppTransactions', txn.id, {
      meterStop,
      energyKwh,
      status: 'completed',
      stoppedAt: payload.timestamp || nowIso(),
      stopReason: payload.reason || 'Local',
    });

    // Finalise the Zerovolt session.
    if (txn.sessionId) {
      const cost = round2(energyKwh * txn.pricePerKwh);
      db.update('sessions', txn.sessionId, {
        status: 'completed',
        energyKwh,
        cost,
        endedAt: payload.timestamp || nowIso(),
      });

      if (txn.paymentId) {
        // UPI prepaid: settle the payment (no wallet). Money already collected upfront.
        settlePayment(txn.paymentId, energyKwh, cost);
      } else {
        // Driver wallet: bill on metered energy.
        const user = txn.userId ? db.find('users', (u) => u.id === txn.userId) : null;
        if (user) billWallet(user, energyKwh, txn.pricePerKwh, txn.chargerName);
      }
    }
    return { idTagInfo: { status: 'Accepted' } };
  },

  DataTransfer() {
    return { status: 'Accepted' };
  },
  FirmwareStatusNotification() {
    return {};
  },
  DiagnosticsStatusNotification() {
    return {};
  },
};
