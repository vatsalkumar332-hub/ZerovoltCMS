import express from 'express';
import { db, makeId } from '../db.js';
import { hashPassword, verifyPassword, signToken, requireAuth } from '../auth.js';
import { startOtp, checkOtp, toE164, phoneKey, OTP_MODE } from '../lib/sms.js';

const router = express.Router();

function publicUser(u) {
  const { passwordHash, ...rest } = u;
  return rest;
}

// Find-or-create a driver identified by their mobile number. The wallet lives on this
// user record, so it's linked to the phone. Any prior UPI guest activity under the same
// number is linked in, unifying wallet + UPI charging history by phone.
function findOrCreateDriverByPhone(phone10, name) {
  let user = db.find('users', (u) => u.phone === phone10 && u.role === 'driver');
  if (user) {
    if (name && !user.name) {
      db.update('users', user.id, { name });
      user.name = name;
    }
    return user;
  }
  const customer = db.find('customers', (c) => c.phone === phone10);
  user = {
    id: makeId('usr'),
    name: name || (customer && customer.name) || '',
    email: '', // OTP drivers have no email; kept for schema compatibility
    phone: phone10,
    role: 'driver',
    active: true,
    passwordHash: '', // OTP-only account — no password
    walletBalance: 0,
    customerId: customer ? customer.id : null,
    rfidTag: '',
    vehicle: { make: '', model: '', year: null, connector: 'CCS2' },
    createdAt: new Date().toISOString(),
  };
  db.insert('users', user);
  if (customer) db.update('customers', customer.id, { userId: user.id });
  return user;
}

// POST /api/auth/register
router.post('/register', (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password are required.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  const existing = db.find('users', (u) => u.email.toLowerCase() === email.toLowerCase());
  if (existing) return res.status(409).json({ error: 'An account with that email already exists.' });

  const user = {
    id: makeId('usr'),
    name,
    email,
    role: 'driver',
    active: true,
    passwordHash: hashPassword(password),
    walletBalance: 0,
    rfidTag: '', // OCPP idTag used to authorize at a physical charger
    vehicle: { make: '', model: '', year: null, connector: 'CCS2' },
    createdAt: new Date().toISOString(),
  };
  db.insert('users', user);
  const token = signToken(user);
  res.status(201).json({ token, user: publicUser(user) });
});

// POST /api/auth/login
router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });
  const user = db.find('users', (u) => u.email.toLowerCase() === String(email).toLowerCase());
  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  if (user.active === false) {
    return res.status(403).json({ error: 'This account has been deactivated. Contact your operator.' });
  }
  const token = signToken(user);
  res.json({ token, user: publicUser(user) });
});

// ---------------------------------------------------------------------------
// SMS OTP login (driver app). Phone → OTP → token. Wallet is linked to the number.
// ---------------------------------------------------------------------------

// POST /api/auth/otp/start — send a one-time code to the mobile number.
router.post('/otp/start', async (req, res) => {
  const { phone } = req.body || {};
  if (!toE164(phone)) return res.status(400).json({ error: 'Enter a valid mobile number.' });
  try {
    const r = await startOtp(phone);
    // devCode is only present in mock mode (no Twilio configured) — handy for local testing.
    res.json({ ok: true, mode: r.mode, ...(r.devCode ? { devCode: r.devCode } : {}) });
  } catch (e) {
    if (e.code === 'BAD_PHONE') return res.status(400).json({ error: 'Enter a valid mobile number.' });
    console.error('[otp:start failed]', e.message, e.detail || '');
    res.status(502).json({ error: 'Could not send the code right now. Please try again.' });
  }
});

// POST /api/auth/otp/verify — check the code and log the driver in (creating the account
// on first login). Optional { name } is captured for brand-new accounts.
router.post('/otp/verify', async (req, res) => {
  const { phone, code, name } = req.body || {};
  const phone10 = phoneKey(phone);
  if (!phone10) return res.status(400).json({ error: 'Enter a valid mobile number.' });
  if (!code) return res.status(400).json({ error: 'Enter the code we sent you.' });

  const check = await checkOtp(phone, code);
  if (!check.approved) return res.status(401).json({ error: check.reason || 'Incorrect or expired code.' });

  const user = findOrCreateDriverByPhone(phone10, name ? String(name).trim() : '');
  if (user.active === false) {
    return res.status(403).json({ error: 'This account has been deactivated. Contact support.' });
  }
  const token = signToken(user);
  res.json({ token, user: publicUser(user) });
});

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  res.json({ user: publicUser(user) });
});

export default router;
