// SQLite-backed data store with the SAME synchronous API the app already uses.
//
// Why this design: every collection is a table of (id, json). We keep an in-memory
// cache for fast reads and to preserve arbitrary JS-predicate find/filter (so no route
// changes), but WRITES now go to SQLite as a single indexed row op inside WAL — instead
// of rewriting the whole database file on every change like the old JSON store did.
// That removes the write bottleneck and gives crash-safe, transactional durability.
//
// better-sqlite3 is synchronous, so the public API stays synchronous and every caller
// (db.all/find/filter/insert/update/replaceCollection) works unchanged.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// DATA_DIR can point at a mounted persistent disk in production (e.g. Render).
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'zerovolt.sqlite');
const LEGACY_JSON = path.join(DATA_DIR, 'db.json'); // old file store — imported once if present

const COLLECTIONS = [
  'users',
  'chargers',
  'sessions',
  'transactions',
  'chargePoints',
  'ocppTransactions',
  'meterValues',
  'customers',
  'payments',
  'ocppLogs',
  'faultEvents',
  'commands',
  'authLogs',
  'tickets',
  'alerts',
  'qrCodes', // Razorpay per-connector UPI QR codes (static, pasted on each gun)
];

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const sqlite = new Database(DB_FILE);
sqlite.pragma('journal_mode = WAL'); // concurrent reads + fast durable writes
sqlite.pragma('synchronous = NORMAL'); // safe with WAL, much faster than FULL

for (const c of COLLECTIONS) {
  sqlite.exec(`CREATE TABLE IF NOT EXISTS "${c}" (id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
}

// Prepared statements per collection (compiled once, reused — fast).
const stmts = {};
for (const c of COLLECTIONS) {
  stmts[c] = {
    upsert: sqlite.prepare(`INSERT INTO "${c}" (id, data) VALUES (@id, @data) ON CONFLICT(id) DO UPDATE SET data = @data`),
    selectAll: sqlite.prepare(`SELECT data FROM "${c}"`),
    clear: sqlite.prepare(`DELETE FROM "${c}"`),
    count: sqlite.prepare(`SELECT COUNT(*) AS n FROM "${c}"`),
  };
}

// Generate a short unique-ish id.
export function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// One-time import of the old JSON store so live data survives the upgrade.
function importLegacyIfNeeded() {
  const total = COLLECTIONS.reduce((n, c) => n + stmts[c].count.get().n, 0);
  if (total > 0) return; // already have data — nothing to import
  if (!fs.existsSync(LEGACY_JSON)) return;
  try {
    const json = JSON.parse(fs.readFileSync(LEGACY_JSON, 'utf-8'));
    const run = sqlite.transaction(() => {
      for (const c of COLLECTIONS) {
        const rows = Array.isArray(json[c]) ? json[c] : [];
        for (const rec of rows) {
          if (!rec.id) rec.id = makeId('mig');
          stmts[c].upsert.run({ id: String(rec.id), data: JSON.stringify(rec) });
        }
      }
    });
    run();
    // Keep the old file as a backup, but rename so we never re-import it.
    fs.renameSync(LEGACY_JSON, `${LEGACY_JSON}.imported`);
    console.log('[db] migrated legacy db.json → SQLite (kept db.json.imported as backup)');
  } catch (e) {
    console.error('[db] legacy import skipped:', e.message);
  }
}

// In-memory cache: preserves fast reads and arbitrary-predicate find/filter.
const cache = {};
function loadCache() {
  for (const c of COLLECTIONS) {
    cache[c] = stmts[c].selectAll.all().map((r) => JSON.parse(r.data));
  }
}

importLegacyIfNeeded();
loadCache();

export const db = {
  // Read a whole collection (in-memory; callers must not mutate directly).
  all(collection) {
    return cache[collection];
  },
  find(collection, predicate) {
    return cache[collection].find(predicate);
  },
  filter(collection, predicate) {
    return cache[collection].filter(predicate);
  },
  insert(collection, record) {
    cache[collection].push(record);
    stmts[collection].upsert.run({ id: String(record.id), data: JSON.stringify(record) });
    return record;
  },
  update(collection, id, patch) {
    const rows = cache[collection];
    const idx = rows.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    const merged = { ...rows[idx], ...patch };
    rows[idx] = merged;
    stmts[collection].upsert.run({ id: String(id), data: JSON.stringify(merged) });
    return merged;
  },
  replaceCollection(collection, records) {
    cache[collection] = records;
    const run = sqlite.transaction(() => {
      stmts[collection].clear.run();
      for (const r of records) {
        if (!r.id) r.id = makeId('row');
        stmts[collection].upsert.run({ id: String(r.id), data: JSON.stringify(r) });
      }
    });
    run();
  },
  // Kept for API compatibility; writes are already durable, so this is a no-op.
  save() {},
  // Expose the raw connection for maintenance/health checks if ever needed.
  _sqlite: sqlite,
};
