import express from 'express';
import cors from 'cors';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profile.js';
import chargerRoutes from './routes/chargers.js';
import walletRoutes from './routes/wallet.js';
import sessionRoutes from './routes/sessions.js';
import adminRoutes from './routes/admin.js';
import ocppRoutes from './routes/ocpp.js';
import teamRoutes from './routes/team.js';
import payRoutes from './routes/pay.js';
import qrRoutes from './routes/qr.js';
import kioskRoutes from './routes/kiosk.js';
import { ensureSeeded } from './seed.js';
import { attachCsms } from './ocpp/csms.js';
import { payPageHtml } from './payments/paypage.js';
import { kioskPageHtml } from './kiosk/kioskpage.js';
import { db } from './db.js';
import { rateLimit } from './lib/ratelimit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 4000;

app.set('trust proxy', 1); // behind Render's proxy — needed for correct client IPs
app.use(cors());
// Razorpay webhook needs the raw body for signature verification — mount before json().
app.use('/api/pay/webhook', express.raw({ type: '*/*' }));
app.use(express.json());

// Rate limiting on sensitive endpoints (brute-force / abuse protection).
app.use('/api/auth/login', rateLimit({ windowMs: 60000, max: 10, message: 'Too many login attempts. Try again shortly.' }));
app.use('/api/auth/register', rateLimit({ windowMs: 60000, max: 10 }));
// OTP: cap code sends (SMS cost + abuse) and verify attempts (brute force).
app.use('/api/auth/otp/start', rateLimit({ windowMs: 60000, max: 5, message: 'Too many code requests. Please wait a minute.' }));
app.use('/api/auth/otp/verify', rateLimit({ windowMs: 60000, max: 10, message: 'Too many attempts. Please wait a minute.' }));
app.use('/api/pay/checkout', rateLimit({ windowMs: 60000, max: 20 }));
app.use('/api/kiosk/checkout', rateLimit({ windowMs: 60000, max: 30 }));

app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'zerovolt-api' }));

// Public mobile pay page (opened by the station QR): /pay?station=<id>
app.get('/pay', (_req, res) => res.type('html').send(payPageHtml()));

// Charger-side kiosk page (tablet fixed to a charger): /kiosk?station=<id>&token=<t>
app.get('/kiosk', (_req, res) => res.type('html').send(kioskPageHtml()));

// Digital Asset Links — verifies the Android app (Trusted Web Activity) is allowed to
// run this site full-screen without browser UI. Set ANDROID_PACKAGE_NAME and
// ANDROID_CERT_FINGERPRINT (comma-separated SHA-256 fingerprints — include BOTH your
// upload key and Google Play App Signing key) once the app bundle is generated.
app.get('/.well-known/assetlinks.json', (_req, res) => {
  const pkg = process.env.ANDROID_PACKAGE_NAME;
  const fingerprints = (process.env.ANDROID_CERT_FINGERPRINT || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!pkg || fingerprints.length === 0) return res.json([]);
  res.json([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fingerprints },
    },
  ]);
});

app.use('/api/auth', authRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/chargers', chargerRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin/ocpp', ocppRoutes);
app.use('/api/admin/team', teamRoutes);
app.use('/api/pay', payRoutes);
app.use('/api/qr', qrRoutes);
app.use('/api/kiosk', kioskRoutes);

// Unknown API routes → JSON 404 (registered before the SPA fallback).
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---------------------------------------------------------------------------
// Production: serve the built front-ends from this same service (single origin,
// so the relative /api calls just work). The CMS is served under /cms.
// In development these dist folders don't exist, so the Vite dev servers handle UI.
// ---------------------------------------------------------------------------
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
const cmsDist = path.join(__dirname, '..', '..', 'cms', 'dist');

if (fs.existsSync(cmsDist)) {
  app.use('/cms', express.static(cmsDist));
  app.get('/cms/*', (_req, res) => res.sendFile(path.join(cmsDist, 'index.html')));
}
if (fs.existsSync(clientDist)) {
  app.use('/', express.static(clientDist));
  app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

// One-time factory reset: set RESET_ALL_DATA=YES-WIPE to clear ALL data (to remove
// sample/test data from a live instance), then REMOVE the env var so it doesn't repeat.
if (process.env.RESET_ALL_DATA === 'YES-WIPE') {
  for (const c of ['users', 'chargers', 'sessions', 'transactions', 'chargePoints', 'ocppTransactions', 'meterValues', 'customers', 'payments', 'ocppLogs', 'faultEvents']) {
    db.replaceCollection(c, []);
  }
  console.log('⚠️  RESET_ALL_DATA=YES-WIPE — all data wiped. REMOVE this env var now, or it wipes on every restart.');
}

ensureSeeded();

// Use an explicit HTTP server so the OCPP CSMS WebSocket can share the same port
// (and Render's TLS: chargers connect via wss://<host>/ocpp/<id>).
const server = http.createServer(app);
attachCsms(server);

server.listen(PORT, () => {
  console.log(`⚡ Zerovolt API running on http://localhost:${PORT}`);
  if (fs.existsSync(clientDist)) console.log(`   Driver app  → http://localhost:${PORT}/`);
  if (fs.existsSync(cmsDist)) console.log(`   Operator CMS → http://localhost:${PORT}/cms`);
});
