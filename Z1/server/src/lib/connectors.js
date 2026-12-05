// Connector (gun) model + backend authorization for charging.
// A station has one or more connectors; live status comes from the linked OCPP charge point.
import { db, makeId } from '../db.js';
import { isOnline } from '../ocpp/csms.js';

// The configured connectors for a station (falls back to a single connector for legacy data).
export function baseConnectors(station) {
  if (Array.isArray(station.connectors) && station.connectors.length) {
    return station.connectors.map((c, i) => ({
      connectorId: Number(c.connectorId) || i + 1,
      type: c.type || station.connector || 'CCS2',
      powerKw: Number(c.powerKw) || station.powerKw || 22,
    }));
  }
  return [{ connectorId: 1, type: station.connector || 'CCS2', powerKw: station.powerKw || 22 }];
}

// Connectors enriched with live OCPP status.
export function liveConnectors(station) {
  const cp = station.ocppId ? db.find('chargePoints', (c) => c.id === station.ocppId) : null;
  const online = station.ocppId ? isOnline(station.ocppId) : false;
  return baseConnectors(station).map((c) => {
    const live = cp && cp.connectors ? cp.connectors[c.connectorId] : null;
    let status = live && live.status ? live.status : online ? 'Available' : 'Offline';
    if (!online) status = 'Offline';
    return { ...c, status, errorCode: live ? live.errorCode : null };
  });
}

// Statuses at which a connector can accept a new charging session.
const READY_STATUSES = ['Available', 'Preparing'];

// The TRUE live status of a station, derived from its OCPP charger connection.
// A station mapped to an OCPP charger that isn't connected is OFFLINE, regardless of
// whatever status was last stored — this is the single source of truth for all apps.
export function stationLiveStatus(station) {
  if (!station.ocppId) return station.status || 'available'; // manual station, operator-controlled
  if (!isOnline(station.ocppId)) return 'offline';
  const conns = liveConnectors(station);
  if (conns.some((c) => ['Charging', 'Preparing', 'Finishing', 'SuspendedEV', 'SuspendedEVSE'].includes(c.status))) return 'busy';
  if (conns.some((c) => c.status === 'Available')) return 'available';
  if (conns.some((c) => ['Faulted', 'Unavailable'].includes(c.status))) return 'offline';
  return 'available';
}

// Backend authorization: every check that must pass before a transaction may start.
// Returns { ok, reason, checks, connector }. Records an audit log entry.
export function authorizeCharging({ station, connectorId, paid, actor }) {
  const checks = {
    stationExists: !!station,
    chargerConfigured: !!(station && station.ocppId),
    chargerOnline: false,
    ocppConnected: false,
    connectorValid: false,
    connectorAvailable: false,
    paymentOk: !!paid,
  };
  let reason = null;
  let connector = null;

  if (!station) reason = 'Station not found';
  else if (!station.ocppId) reason = 'Station has no charger configured';
  else {
    const online = isOnline(station.ocppId);
    checks.chargerOnline = online;
    checks.ocppConnected = online; // WebSocket presence == OCPP connected
    if (!online) reason = 'Charger is offline';
    else {
      const conns = liveConnectors(station);
      connector = conns.find((c) => String(c.connectorId) === String(connectorId));
      checks.connectorValid = !!connector;
      if (!connector) reason = 'Invalid connector selected';
      else {
        checks.connectorAvailable = READY_STATUSES.includes(connector.status);
        if (!checks.connectorAvailable) reason = `Connector not ready (${connector.status})`;
      }
    }
  }
  if (!reason && !paid) reason = 'Payment not completed';

  const ok = !reason;
  db.insert('authLogs', {
    id: makeId('auth'),
    at: new Date().toISOString(),
    stationId: station ? station.id : null,
    stationName: station ? station.name : null,
    connectorId,
    actor: actor || 'system',
    ok,
    reason: reason || 'Authorized',
    checks,
  });
  return { ok, reason, checks, connector };
}
