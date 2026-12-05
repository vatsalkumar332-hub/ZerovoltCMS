// Production seeding: create ONLY the operator (owner) account. No sample stations,
// customers, or sessions — the platform starts empty and the operator adds real data.
//
// - `ensureSeeded()` (on boot) → makes sure an owner account exists; never creates demo data.
// - `node src/seed.js`         → same (ensure owner only).
// - `node src/seed.js --demo`  → additionally load sample stations (development only).
import crypto from 'crypto';
import { db, makeId } from './db.js';
import { hashPassword } from './auth.js';

// Sample stations — DEMO ONLY, never seeded in production. Kept for local development.
const DEMO_CHARGERS = [
  { name: 'Zerovolt Hub — MG Road', address: '12 MG Road, Bengaluru', lat: 12.9756, lng: 77.6068, connector: 'CCS2', powerKw: 60, pricePerKwh: 18.5, status: 'available', stalls: 4, ocppId: '' },
  { name: 'Zerovolt Express — Indiranagar', address: '100 Ft Road, Indiranagar, Bengaluru', lat: 12.9719, lng: 77.6412, connector: 'CCS2', powerKw: 120, pricePerKwh: 22.0, status: 'available', stalls: 6, ocppId: '' },
  { name: 'Zerovolt City — Koramangala', address: '80 Ft Road, Koramangala, Bengaluru', lat: 12.9352, lng: 77.6245, connector: 'Type 2 AC', powerKw: 22, pricePerKwh: 12.0, status: 'available', stalls: 2, ocppId: '' },
];

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@zerovolt.com';

// Return the configured admin password, or generate a strong random one (printed once).
function resolveAdminPassword() {
  if (process.env.ADMIN_PASSWORD) return { password: process.env.ADMIN_PASSWORD, generated: false };
  const password = crypto.randomBytes(9).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
  return { password, generated: true };
}

function ensureAdmin() {
  const existing = db.find('users', (u) => u.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
  if (existing) return { created: false };
  const { password, generated } = resolveAdminPassword();
  db.insert('users', {
    id: makeId('usr'),
    name: 'Zerovolt Operator',
    email: ADMIN_EMAIL,
    role: 'owner',
    active: true,
    passwordHash: hashPassword(password),
    walletBalance: 0,
    vehicle: { make: '', model: '', year: null, connector: 'CCS2' },
    createdAt: new Date().toISOString(),
  });
  if (generated) {
    console.log('────────────────────────────────────────────────────────');
    console.log('  Zerovolt operator account created (no ADMIN_PASSWORD set):');
    console.log(`    email:    ${ADMIN_EMAIL}`);
    console.log(`    password: ${password}`);
    console.log('  Save this now and change it after first login.');
    console.log('────────────────────────────────────────────────────────');
  }
  return { created: true };
}

function seedDemoChargers() {
  const chargers = DEMO_CHARGERS.map((c) => ({ id: makeId('chg'), ...c }));
  db.replaceCollection('chargers', chargers);
  return chargers.length;
}

// Boot-time guard: only ensure the operator exists. Never seeds sample data.
export function ensureSeeded() {
  const { created } = ensureAdmin();
  if (created) console.log(`Operator account ready (${ADMIN_EMAIL}).`);
}

// Run directly as a script.
const invokedDirectly = process.argv[1] && process.argv[1].endsWith('seed.js');
if (invokedDirectly) {
  ensureAdmin();
  if (process.argv.includes('--demo')) {
    const n = seedDemoChargers();
    console.log(`Loaded ${n} DEMO stations (development only).`);
  } else {
    console.log('Production seed complete — operator account only, no sample data.');
  }
}
