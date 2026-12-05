import express from 'express';
import { db, makeId } from '../db.js';
import { requireAuth, requireAdmin, requireOwner, hashPassword } from '../auth.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

const ROLES = ['owner', 'manager', 'viewer'];

function publicMember(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role === 'admin' ? 'owner' : u.role, // present legacy admin as owner
    active: u.active !== false,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null,
  };
}

function operators() {
  return db.filter('users', (u) => ['owner', 'manager', 'viewer', 'admin'].includes(u.role));
}
function activeOwners() {
  return operators().filter((u) => (u.role === 'owner' || u.role === 'admin') && u.active !== false);
}

// GET /api/admin/team — any operator can view the team
router.get('/', (_req, res) => {
  const team = operators()
    .map(publicMember)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  res.json({ team });
});

// POST /api/admin/team — owner only: add a member
router.post('/', requireOwner, (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ error: 'Name, email and password are required.' });
  if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Role must be owner, manager or viewer.' });
  if (db.find('users', (u) => u.email.toLowerCase() === String(email).toLowerCase())) {
    return res.status(409).json({ error: 'A user with that email already exists.' });
  }
  const member = {
    id: makeId('usr'),
    name,
    email,
    role,
    active: true,
    passwordHash: hashPassword(password),
    walletBalance: 0,
    vehicle: { make: '', model: '', year: null, connector: 'CCS2' },
    createdAt: new Date().toISOString(),
  };
  db.insert('users', member);
  res.status(201).json({ member: publicMember(member) });
});

// PATCH /api/admin/team/:id — owner only: change name/role/active
router.patch('/:id', requireOwner, (req, res) => {
  const member = db.find('users', (u) => u.id === req.params.id);
  if (!member || !['owner', 'manager', 'viewer', 'admin'].includes(member.role)) {
    return res.status(404).json({ error: 'Team member not found.' });
  }
  const patch = {};
  const { name, role, active } = req.body || {};
  if (typeof name === 'string' && name.trim()) patch.name = name.trim();
  if (role !== undefined) {
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role.' });
    patch.role = role;
  }
  if (active !== undefined) patch.active = !!active;

  // Guard rails: never lock everyone out.
  if (member.id === req.userId && (patch.active === false)) {
    return res.status(400).json({ error: "You can't deactivate your own account." });
  }
  const wouldRemoveOwner =
    (member.role === 'owner' || member.role === 'admin') &&
    ((patch.role && patch.role !== 'owner') || patch.active === false);
  if (wouldRemoveOwner && activeOwners().length <= 1) {
    return res.status(400).json({ error: 'There must be at least one active Owner.' });
  }

  const updated = db.update('users', member.id, patch);
  res.json({ member: publicMember(updated) });
});

// POST /api/admin/team/:id/reset-password — owner only
router.post('/:id/reset-password', requireOwner, (req, res) => {
  const member = db.find('users', (u) => u.id === req.params.id);
  if (!member) return res.status(404).json({ error: 'Team member not found.' });
  const { password } = req.body || {};
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  db.update('users', member.id, { passwordHash: hashPassword(password) });
  res.json({ ok: true });
});

export default router;
