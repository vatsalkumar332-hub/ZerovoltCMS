// In-process test for the Customer Support module: auto-tickets, operator alerts,
// email-notify fallback, dedup, and the OCPP fault → ticket wiring. No network/server.
import fs from 'fs';
import os from 'os';
import path from 'path';

// Isolate the DB in a temp dir so we never touch real data.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-support-'));
process.env.DATA_DIR = tmp;
// Ensure email is in "skipped" mode (no SMTP configured) so nothing tries to send.
delete process.env.SMTP_HOST;

const { db } = await import('../src/db.js');
const support = await import('../src/lib/support.js');
const { inboundHandlers } = await import('../src/ocpp/handlers.js');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name); }
}

// Seed a station linked to an OCPP charge point.
const station = db.insert('chargers', {
  id: 'chg_test1', name: 'Test Hub', address: 'MG Road', connector: 'CCS2',
  powerKw: 60, pricePerKwh: 18, status: 'available', stalls: 1, ocppId: 'CP-TEST-1',
  connectors: [{ connectorId: 1, type: 'CCS2', powerKw: 60 }],
});

console.log('1. reportFault creates an alert + ticket');
const t1 = support.reportFault({ station, cpId: 'CP-TEST-1', connectorId: 1, errorCode: 'OverCurrentFailure', info: 'gun 1' });
check('a fault ticket was created', !!t1 && t1.type === 'fault' && t1.status === 'open');
check('ticket has a ZV- reference', /^ZV-/.test(t1.ref));
check('ticket priority is high', t1.priority === 'high');
check('a critical alert was raised', db.all('alerts').some((a) => a.type === 'fault' && a.severity === 'critical'));

console.log('2. Duplicate fault on same charger/connector reuses the open ticket');
const t2 = support.reportFault({ station, cpId: 'CP-TEST-1', connectorId: 1, errorCode: 'OverCurrentFailure' });
check('same ticket id returned (deduped)', t2.id === t1.id);
check('still exactly one fault ticket', db.all('tickets').filter((t) => t.type === 'fault').length === 1);

console.log('3. reportFailedSession creates a ticket with customer details');
const t3 = support.reportFailedSession({ station, connectorId: 1, customer: { phone: '9876500001', name: 'Asha' }, reason: 'charger_offline', cpId: 'CP-TEST-1' });
check('failed_session ticket created', t3.type === 'failed_session');
check('customer captured on ticket', t3.customer && t3.customer.phone === '9876500001');
check('warning alert raised', db.all('alerts').some((a) => a.type === 'failed_session' && a.severity === 'warning'));

console.log('4. OCPP StatusNotification with a Faulted state auto-generates a ticket');
const beforeFaultTickets = db.all('tickets').length;
inboundHandlers.StatusNotification('CP-TEST-1', { connectorId: 2, status: 'Faulted', errorCode: 'GroundFailure', info: 'connector 2' });
const faultEvents = db.all('faultEvents');
check('a fault event was recorded', faultEvents.some((f) => f.errorCode === 'GroundFailure'));
check('a new fault ticket was auto-created for connector 2', db.all('tickets').length === beforeFaultTickets + 1);
check('the connector-2 fault ticket exists', db.all('tickets').some((t) => t.type === 'fault' && t.connectorId === 2));

console.log('5. Email falls back to skipped (no SMTP) without throwing');
const mail = await support.sendOperatorEmail('test', 'body');
check('email reported not-sent (skipped)', mail && mail.sent === false);

console.log('6. openTicket manual type is not deduped');
const m1 = support.openTicket({ type: 'manual', title: 'Call back', detail: 'x', station, connectorId: null, customer: { phone: '1' } });
const m2 = support.openTicket({ type: 'manual', title: 'Call back', detail: 'x', station, connectorId: null, customer: { phone: '1' } });
check('two distinct manual tickets', m1.id !== m2.id);

console.log('7. Alert feed is capped at 500');
for (let i = 0; i < 520; i++) support.raiseAlert({ type: 'abnormal', title: 'noise ' + i });
check('alerts collection stays <= 500', db.all('alerts').length <= 500);

console.log(`\n${pass} passed, ${fail} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
