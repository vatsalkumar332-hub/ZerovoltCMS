// OCPP 1.6J Central System (CSMS).
//
// Charge points open a WebSocket to  ws(s)://<host>/ocpp/<chargePointId>  using the
// "ocpp1.6" subprotocol. Messages use OCPP-J framing:
//   CALL       [2, uniqueId, action, payload]
//   CALLRESULT [3, uniqueId, payload]
//   CALLERROR  [4, uniqueId, errorCode, errorDescription, errorDetails]
//
// This module owns the socket layer + a registry of live connections, and exposes
// sendCall() so the rest of the app can push commands (RemoteStart, Reset, …) down to
// a charger. Business logic for inbound messages lives in handlers.js.
import { WebSocketServer } from 'ws';
import { URL } from 'url';
import { inboundHandlers, recordLog } from './handlers.js';
import { db, makeId } from '../db.js';

const CALL = 2;
const CALLRESULT = 3;
const CALLERROR = 4;
const CALL_TIMEOUT_MS = 30000;
const MAX_CMD_ROWS = 200;

// cpId -> { ws, pending, isAlive, queue, inflight }
const connections = new Map();

let seq = 0;
function uniqueId() {
  seq = (seq + 1) % 1e6;
  return `${Date.now().toString(36)}-${seq}`;
}
function nowIso() {
  return new Date().toISOString();
}
function safeBody(v) {
  try {
    const s = typeof v === 'string' ? v : JSON.stringify(v ?? {});
    return s.length > 1000 ? s.slice(0, 1000) + '…' : s;
  } catch {
    return '';
  }
}
function recordCommand(cmd) {
  db.insert('commands', cmd);
  const rows = db.all('commands');
  const mine = rows.filter((r) => r.cpId === cmd.cpId);
  if (mine.length > MAX_CMD_ROWS) {
    const excess = mine.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).slice(0, mine.length - MAX_CMD_ROWS);
    const drop = new Set(excess.map((r) => r.id));
    db.replaceCollection('commands', rows.filter((r) => !drop.has(r.id)));
  }
}
function updateCommand(id, patch) {
  db.update('commands', id, patch);
}
function resultStatus(res) {
  if (res && res.status === 'Accepted') return 'accepted';
  if (res && res.status === 'Rejected') return 'rejected';
  return 'completed';
}

export function isOnline(cpId) {
  return connections.has(cpId);
}

export function onlineChargePointIds() {
  return [...connections.keys()];
}

// Low-level: send one CALL and await its response, tracking command status.
function rawSend(conn, cpId, action, payload, cmdId) {
  return new Promise((resolve, reject) => {
    const id = uniqueId();
    const frame = JSON.stringify([CALL, id, action, payload]);
    const timer = setTimeout(() => {
      conn.pending.delete(id);
      updateCommand(cmdId, { status: 'timeout', endedAt: nowIso() });
      reject(new Error(`Timed out waiting for ${action} response`));
    }, CALL_TIMEOUT_MS);
    conn.pending.set(id, {
      resolve: (res) => {
        updateCommand(cmdId, { status: resultStatus(res), result: safeBody(res), endedAt: nowIso() });
        resolve(res);
      },
      reject: (err) => {
        updateCommand(cmdId, { status: 'failed', error: String(err.message || err), endedAt: nowIso() });
        reject(err);
      },
      timer,
    });
    try {
      conn.ws.send(frame);
      updateCommand(cmdId, { status: 'sent', sentAt: nowIso() });
      recordLog(cpId, 'out', 'CALL', action, payload);
    } catch (e) {
      clearTimeout(timer);
      conn.pending.delete(id);
      updateCommand(cmdId, { status: 'failed', error: String(e.message || e), endedAt: nowIso() });
      reject(e);
    }
  });
}

// Public: queue a CALL to a charge point. Only ONE command runs per charger at a time.
// Duplicate identical actions already in-flight are rejected unless opts.allowDuplicate.
export function sendCall(cpId, action, payload = {}, opts = {}) {
  const conn = connections.get(cpId);
  if (!conn) return Promise.reject(new Error('Charge point is not connected'));
  if (!opts.allowDuplicate && conn.inflight.has(action)) {
    return Promise.reject(new Error(`A ${action} command is already in progress for this charger.`));
  }
  const cmdId = makeId('cmd');
  recordCommand({ id: cmdId, cpId, action, payload: safeBody(payload), status: 'pending', createdAt: nowIso() });
  conn.inflight.add(action);
  const run = () => rawSend(conn, cpId, action, payload, cmdId);
  const p = conn.queue.then(run, run); // serialize; run even if the previous one failed
  conn.queue = p.then(() => {}, () => {}); // keep the chain alive on error
  return p.finally(() => conn.inflight.delete(action));
}

function safeSend(ws, arr) {
  try {
    ws.send(JSON.stringify(arr));
  } catch {
    /* socket closed */
  }
}

async function handleMessage(cpId, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
    if (!Array.isArray(msg)) throw new Error('not an array');
  } catch {
    return; // ignore malformed frames
  }
  const [type, id] = msg;
  const conn = connections.get(cpId);
  if (!conn) return;

  if (type === CALL) {
    const action = msg[2];
    const payload = msg[3] || {};
    recordLog(cpId, 'in', 'CALL', action, payload);
    const handler = inboundHandlers[action];
    if (!handler) {
      safeSend(conn.ws, [CALLERROR, id, 'NotImplemented', `${action} not supported`, {}]);
      recordLog(cpId, 'out', 'CALLERROR', action, 'NotImplemented');
      return;
    }
    try {
      const response = (await handler(cpId, payload)) || {};
      safeSend(conn.ws, [CALLRESULT, id, response]);
      recordLog(cpId, 'out', 'CALLRESULT', action, response);
    } catch (err) {
      safeSend(conn.ws, [CALLERROR, id, 'InternalError', String(err.message || err), {}]);
      recordLog(cpId, 'out', 'CALLERROR', action, String(err.message || err));
    }
    return;
  }

  if (type === CALLRESULT) {
    recordLog(cpId, 'in', 'CALLRESULT', null, msg[2]);
    const pending = conn.pending.get(id);
    if (pending) {
      clearTimeout(pending.timer);
      conn.pending.delete(id);
      pending.resolve(msg[2] || {});
    }
    return;
  }

  if (type === CALLERROR) {
    recordLog(cpId, 'in', 'CALLERROR', msg[2], msg[3]);
    const pending = conn.pending.get(id);
    if (pending) {
      clearTimeout(pending.timer);
      conn.pending.delete(id);
      pending.reject(new Error(`${msg[2]}: ${msg[3]}`));
    }
  }
}

// Attach the CSMS to an existing HTTP server so it shares the same port (and TLS on Render).
export function attachCsms(httpServer) {
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) => (protocols.has('ocpp1.6') ? 'ocpp1.6' : false),
  });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (!pathname.startsWith('/ocpp/')) {
      // Not for us — let other upgrade handlers (if any) deal with it, else close.
      return;
    }
    const cpId = decodeURIComponent(pathname.slice('/ocpp/'.length)).replace(/\/+$/, '');
    if (!cpId) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      registerConnection(cpId, ws);
    });
  });

  // Liveness ping so dead sockets get cleaned up.
  const interval = setInterval(() => {
    for (const [cpId, conn] of connections) {
      if (conn.isAlive === false) {
        conn.ws.terminate();
        connections.delete(cpId);
        continue;
      }
      conn.isAlive = false;
      try {
        conn.ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, 30000);
  wss.on('close', () => clearInterval(interval));

  console.log('   OCPP 1.6J CSMS  → ws://<host>/ocpp/<chargePointId>');
  return wss;
}

function registerConnection(cpId, ws) {
  // Replace any stale connection for the same id.
  const existing = connections.get(cpId);
  if (existing) {
    try {
      existing.ws.terminate();
    } catch {
      /* ignore */
    }
  }
  const conn = { ws, pending: new Map(), isAlive: true, queue: Promise.resolve(), inflight: new Set() };
  connections.set(cpId, conn);
  console.log(`[OCPP] ${cpId} connected`);

  // Let handlers mark the charge point online in the DB.
  inboundHandlers._onConnect?.(cpId);

  ws.on('pong', () => {
    conn.isAlive = true;
  });
  ws.on('message', (data) => handleMessage(cpId, data.toString()));
  ws.on('close', () => {
    if (connections.get(cpId) === conn) connections.delete(cpId);
    inboundHandlers._onDisconnect?.(cpId);
    console.log(`[OCPP] ${cpId} disconnected`);
  });
  ws.on('error', () => {
    /* close handler will clean up */
  });
}
