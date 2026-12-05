import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from './db.js';

// In a real deployment this would come from an environment variable / secret manager.
const JWT_SECRET = process.env.JWT_SECRET || 'zerovolt-dev-secret-change-me';
const TOKEN_TTL = '7d';

export function hashPassword(plain) {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain, hash) {
  return bcrypt.compareSync(plain, hash);
}

export function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: TOKEN_TTL });
}

// Express middleware: require a valid Bearer token, attach req.userId.
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.sub;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Operator roles. 'admin' is the legacy value from earlier builds — treated as 'owner'
// so existing deployments keep working.
export const OPERATOR_ROLES = ['owner', 'manager', 'viewer', 'admin'];
const MANAGE_ROLES = ['owner', 'manager', 'admin'];
const OWNER_ROLES = ['owner', 'admin'];

export function isOperator(user) {
  return !!user && OPERATOR_ROLES.includes(user.role);
}

function loadActiveUser(req, res) {
  const user = db.find('users', (u) => u.id === req.userId);
  if (!user) {
    res.status(401).json({ error: 'User not found.' });
    return null;
  }
  if (user.active === false) {
    res.status(403).json({ error: 'This account has been deactivated.' });
    return null;
  }
  req.user = user;
  return user;
}

// Any operator (read access to the CMS).
export function requireAdmin(req, res, next) {
  const user = loadActiveUser(req, res);
  if (!user) return;
  if (!isOperator(user)) return res.status(403).json({ error: 'Operator access required.' });
  next();
}

// Owner or Manager (write actions — edit stations, wallets, remote control, payments).
export function requireManage(req, res, next) {
  const user = req.user || db.find('users', (u) => u.id === req.userId);
  if (!user || !MANAGE_ROLES.includes(user.role)) {
    return res.status(403).json({ error: 'This action requires Manager or Owner access.' });
  }
  next();
}

// Owner only (managing the team).
export function requireOwner(req, res, next) {
  const user = req.user || db.find('users', (u) => u.id === req.userId);
  if (!user || !OWNER_ROLES.includes(user.role)) {
    return res.status(403).json({ error: 'This action requires Owner access.' });
  }
  next();
}
