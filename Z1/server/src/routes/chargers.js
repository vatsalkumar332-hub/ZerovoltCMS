import express from 'express';
import { db } from '../db.js';
import { stationLiveStatus, liveConnectors } from '../lib/connectors.js';

const router = express.Router();

// Attach the TRUE live status (offline if the OCPP charger isn't connected) + connectors.
function withLiveStatus(c) {
  return { ...c, status: stationLiveStatus(c), connectors: liveConnectors(c) };
}

// GET /api/chargers  — list all stations (optional ?status= / ?connector= filters)
router.get('/', (req, res) => {
  let chargers = db.all('chargers').map(withLiveStatus);
  const { status, connector } = req.query;
  if (status) chargers = chargers.filter((c) => c.status === status);
  if (connector) chargers = chargers.filter((c) => c.connector === connector);
  res.json({ chargers });
});

// GET /api/chargers/:id
router.get('/:id', (req, res) => {
  const charger = db.find('chargers', (c) => c.id === req.params.id);
  if (!charger) return res.status(404).json({ error: 'Charger not found.' });
  res.json({ charger: withLiveStatus(charger) });
});

export default router;
