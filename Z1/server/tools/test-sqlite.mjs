// Verifies the SQLite data store: one-time legacy-JSON import, cache-backed
// insert/update/filter, real on-disk durability, and replaceCollection.
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-sqlite-'));
process.env.DATA_DIR = tmp;

// Seed a LEGACY db.json BEFORE importing db.js, to test one-time migration.
const legacy = {
  users: [{ id: 'usr_1', name: 'Asha', phone: '9990001111', walletBalance: 250, role: 'driver' }],
  chargers: [{ id: 'chg_1', name: 'Hub A', ocppId: 'CP1' }],
  payments: [], sessions: [], transactions: [], customers: [], tickets: [], alerts: [],
};
fs.writeFileSync(path.join(tmp, 'db.json'), JSON.stringify(legacy));

const { db } = await import('../src/db.js');
let pass = 0, fail = 0;
const ck = (n, c) => { c ? (pass++, console.log('  ✓', n)) : (fail++, console.log('  ✗', n)); };

console.log('1. Legacy db.json is imported into SQLite on first boot');
ck('user migrated', db.find('users', (u) => u.id === 'usr_1')?.name === 'Asha');
ck('charger migrated', db.find('chargers', (c) => c.ocppId === 'CP1')?.name === 'Hub A');
ck('db.json renamed to .imported', fs.existsSync(path.join(tmp, 'db.json.imported')) && !fs.existsSync(path.join(tmp, 'db.json')));

console.log('2. insert / update / filter work through the cache');
db.insert('users', { id: 'usr_2', name: 'Ravi', phone: '8887776666', walletBalance: 0, role: 'driver' });
db.update('users', 'usr_1', { walletBalance: 500 });
ck('insert visible', db.find('users', (u) => u.id === 'usr_2')?.name === 'Ravi');
ck('update applied', db.find('users', (u) => u.id === 'usr_1')?.walletBalance === 500);
ck('filter by role', db.filter('users', (u) => u.role === 'driver').length === 2);

console.log('3. Writes are DURABLE on disk (independent connection sees them)');
const raw = new Database(path.join(tmp, 'zerovolt.sqlite'), { readonly: true });
ck('row persisted to sqlite file', JSON.parse(raw.prepare('SELECT data FROM users WHERE id=?').get('usr_1').data).walletBalance === 500);
ck('both users on disk', raw.prepare('SELECT COUNT(*) n FROM users').get().n === 2);
raw.close();

console.log('4. replaceCollection (factory reset) clears cache + disk');
db.replaceCollection('users', []);
ck('cache cleared', db.all('users').length === 0);
const raw2 = new Database(path.join(tmp, 'zerovolt.sqlite'), { readonly: true });
ck('disk cleared too', raw2.prepare('SELECT COUNT(*) n FROM users').get().n === 0);
raw2.close();

console.log(`\n${pass} passed, ${fail} failed`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
