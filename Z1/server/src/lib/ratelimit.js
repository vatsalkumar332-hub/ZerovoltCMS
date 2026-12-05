// Minimal in-memory rate limiter (no external dependency). Suitable for a single instance;
// move to a shared store (Redis) when running multiple instances.
export function rateLimit({ windowMs = 60000, max = 60, message } = {}) {
  const hits = new Map();
  // Periodic sweep so the map doesn't grow unbounded.
  setInterval(() => {
    const now = Date.now();
    for (const [k, rec] of hits) if (now > rec.reset) hits.delete(k);
  }, windowMs).unref?.();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let rec = hits.get(key);
    if (!rec || now > rec.reset) {
      rec = { count: 0, reset: now + windowMs };
      hits.set(key, rec);
    }
    rec.count += 1;
    if (rec.count > max) {
      res.set('Retry-After', String(Math.ceil((rec.reset - now) / 1000)));
      return res.status(429).json({ error: message || 'Too many requests. Please slow down and try again.' });
    }
    next();
  };
}
