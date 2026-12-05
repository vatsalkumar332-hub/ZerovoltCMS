import express from 'express';
import { db } from '../db.js';
import { requireAuth } from '../auth.js';

const router = express.Router();

function publicUser(u) {
  const { passwordHash, ...rest } = u;
  return rest;
}

// PATCH /api/profile  — update name and vehicle details
router.patch('/', requireAuth, (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });

  const { name, vehicle, rfidTag } = req.body || {};
  const patch = {};
  if (typeof name === 'string' && name.trim()) patch.name = name.trim();
  if (typeof rfidTag === 'string') patch.rfidTag = rfidTag.trim();
  if (vehicle && typeof vehicle === 'object') {
    patch.vehicle = {
      make: vehicle.make ?? user.vehicle.make,
      model: vehicle.model ?? user.vehicle.model,
      year: vehicle.year ?? user.vehicle.year,
      connector: vehicle.connector ?? user.vehicle.connector,
    };
  }
  const updated = db.update('users', user.id, patch);
  res.json({ user: publicUser(updated) });
});

export default router;
