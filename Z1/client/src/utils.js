export function formatCurrency(n) {
  const value = Number(n || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const STATUS_LABELS = {
  available: 'Available',
  busy: 'Busy',
  offline: 'Offline',
};

// Turn whatever a charger QR encodes into { stationId, connectorId }.
// Handles our own QR (…/pay?station=chg_x&connector=1), an in-app link
// (…/chargers/chg_x), or a bare id string.
export function parseChargerQr(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const station = url.searchParams.get('station');
    const connector = url.searchParams.get('connector');
    if (station) return { stationId: station, connectorId: connector || null };
    const m = url.pathname.match(/chargers\/([^/?#]+)/) || url.pathname.match(/pay\/([^/?#]+)/);
    if (m) return { stationId: m[1], connectorId: connector || null };
  } catch {
    /* not a URL — fall through */
  }
  // Bare token: a station=… fragment, or the id itself.
  const q = raw.match(/station=([^&\s]+)/);
  if (q) return { stationId: q[1], connectorId: null };
  if (/^[A-Za-z0-9_-]+$/.test(raw)) return { stationId: raw, connectorId: null };
  return null;
}
