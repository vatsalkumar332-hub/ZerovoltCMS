// Support module: operator alerts, email notifications, and auto-generated tickets.
// Email uses SMTP (nodemailer) when configured; otherwise it logs + always records an
// in-app alert so operators are notified inside the CMS regardless.
import { db, makeId } from '../db.js';

const nowIso = () => new Date().toISOString();

// ---- Email (optional SMTP) -------------------------------------------------
let transporter = null;
const SMTP_HOST = process.env.SMTP_HOST;
const ALERT_TO = process.env.OPERATOR_ALERT_EMAIL || process.env.ADMIN_EMAIL || '';

async function getTransport() {
  if (!SMTP_HOST) return null;
  if (transporter) return transporter;
  const nodemailer = (await import('nodemailer')).default;
  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transporter;
}

export async function sendOperatorEmail(subject, body) {
  const to = ALERT_TO;
  if (!SMTP_HOST || !to) {
    console.log(`[notify:email skipped — SMTP not configured] ${subject}`);
    return { sent: false };
  }
  try {
    const t = await getTransport();
    await t.sendMail({ from: process.env.SMTP_FROM || `Zerovolt <${process.env.SMTP_USER || 'no-reply@zerovolt'}>`, to, subject, text: body });
    return { sent: true };
  } catch (e) {
    console.error('[notify:email failed]', e.message);
    return { sent: false, error: e.message };
  }
}

// ---- Alerts (in-app operator feed) -----------------------------------------
export function raiseAlert({ type, severity = 'warning', title, detail, cpId, stationId }) {
  const alert = {
    id: makeId('alr'),
    type, // fault | failed_session | abnormal
    severity, // info | warning | critical
    title,
    detail: detail || '',
    cpId: cpId || null,
    stationId: stationId || null,
    read: false,
    at: nowIso(),
  };
  db.insert('alerts', alert);
  // Keep the feed bounded.
  const all = db.all('alerts');
  if (all.length > 500) {
    const drop = new Set(all.sort((a, b) => new Date(a.at) - new Date(b.at)).slice(0, all.length - 500).map((a) => a.id));
    db.replaceCollection('alerts', all.filter((a) => !drop.has(a.id)));
  }
  return alert;
}

// ---- Tickets ---------------------------------------------------------------
// Open a ticket. For faults, avoid duplicates: reuse an existing OPEN fault ticket
// for the same charger/connector instead of spamming.
export function openTicket({ type, title, detail, station, connectorId, customer, cpId }) {
  if (type === 'fault') {
    const existing = db.find(
      'tickets',
      (t) => t.type === 'fault' && t.cpId === cpId && t.connectorId === connectorId && t.status !== 'resolved'
    );
    if (existing) return existing;
  }
  const ticket = {
    id: makeId('tkt'),
    ref: `ZV-${Date.now().toString(36).toUpperCase().slice(-6)}`,
    type, // fault | failed_session | manual
    status: 'open', // open | in_progress | resolved
    priority: type === 'fault' ? 'high' : 'medium',
    title,
    detail: detail || '',
    stationId: station ? station.id : null,
    stationName: station ? station.name : null,
    cpId: cpId || (station ? station.ocppId : null) || null,
    connectorId: connectorId ?? null,
    customer: customer || null, // { phone, name }
    assignee: null,
    notes: [],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  db.insert('tickets', ticket);
  return ticket;
}

// Convenience: fault → alert + email + ticket.
export function reportFault({ station, cpId, connectorId, errorCode, info }) {
  const where = station ? station.name : cpId;
  const title = `Charger fault: ${where} (connector ${connectorId})`;
  const detail = `Error: ${errorCode}${info ? ` — ${info}` : ''}`;
  raiseAlert({ type: 'fault', severity: 'critical', title, detail, cpId, stationId: station ? station.id : null });
  const ticket = openTicket({ type: 'fault', title, detail, station, connectorId, cpId });
  sendOperatorEmail(`[Zerovolt] ${title}`, `${detail}\n\nTicket ${ticket.ref} was created automatically.`);
  return ticket;
}

// Convenience: failed charging session → alert + email + ticket (with customer details).
export function reportFailedSession({ station, connectorId, customer, reason, cpId }) {
  const title = `Failed charging session: ${station ? station.name : 'Unknown station'}`;
  const detail = `Reason: ${reason}${customer ? ` — customer ${customer.name || ''} ${customer.phone || ''}` : ''}`;
  raiseAlert({ type: 'failed_session', severity: 'warning', title, detail, cpId, stationId: station ? station.id : null });
  const ticket = openTicket({ type: 'failed_session', title, detail, station, connectorId, customer, cpId });
  sendOperatorEmail(`[Zerovolt] ${title}`, `${detail}\n\nTicket ${ticket.ref} was created automatically.`);
  return ticket;
}
