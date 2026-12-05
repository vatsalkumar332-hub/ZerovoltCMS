import { useEffect, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { parseChargerQr } from '../utils.js';
import BackBar from '../components/BackBar.jsx';

// Scan a charger QR with the phone camera and open that charger's profile to charge.
// Falls back to manual code entry when there's no camera / permission is denied.
export default function Scan() {
  const navigate = useNavigate();
  const [status, setStatus] = useState('starting'); // starting | scanning | denied | nolib
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  const scannerRef = useRef(null);
  const startedRef = useRef(false);

  function go(text) {
    const parsed = parseChargerQr(text);
    if (!parsed) {
      setError("That QR code isn't a Zerovolt charger.");
      return false;
    }
    const q = parsed.connectorId ? `?connector=${encodeURIComponent(parsed.connectorId)}` : '';
    navigate(`/chargers/${encodeURIComponent(parsed.stationId)}${q}`);
    return true;
  }

  useEffect(() => {
    const Html5Qrcode = window.Html5Qrcode;
    if (!Html5Qrcode) {
      setStatus('nolib');
      return;
    }
    let cancelled = false;
    const scanner = new Html5Qrcode('qr-reader', { verbose: false });
    scannerRef.current = scanner;

    async function start() {
      if (startedRef.current) return;
      startedRef.current = true;
      try {
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (decoded) => {
            if (cancelled) return;
            // Stop before navigating so the camera is released.
            scanner.stop().catch(() => {});
            go(decoded);
          },
          () => {} // per-frame decode failures are normal; ignore
        );
        if (!cancelled) setStatus('scanning');
      } catch (e) {
        if (!cancelled) setStatus('denied');
      }
    }
    start();

    return () => {
      cancelled = true;
      const s = scannerRef.current;
      if (s) {
        try {
          if (s.getState && s.getState() === 2) s.stop().then(() => s.clear()).catch(() => {});
          else s.clear?.();
        } catch {
          /* noop */
        }
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function submitManual(e) {
    e.preventDefault();
    setError('');
    if (!manual.trim()) return setError('Enter the charger code shown under its QR.');
    go(manual.trim());
  }

  return (
    <div className="page narrow">
      <BackBar />
      <header className="page-head">
        <div>
          <h1>Scan to charge</h1>
          <p className="muted">Point your camera at the charger's QR code to open it.</p>
        </div>
      </header>

      <div className="card scan-card">
        <div id="qr-reader" className="qr-reader" />
        {status === 'starting' && <p className="muted center">Starting camera…</p>}
        {status === 'scanning' && (
          <p className="muted center scan-hint">
            <span className="pulse-dot" /> Looking for a QR code…
          </p>
        )}
        {(status === 'denied' || status === 'nolib') && (
          <div className="alert warn">
            {status === 'denied'
              ? 'Camera access is off. Allow the camera in your browser, or enter the code below.'
              : 'Camera scanning needs a secure (https) connection. Enter the charger code below instead.'}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-head"><h3>Enter code manually</h3></div>
        <form onSubmit={submitManual} className="form-inline">
          <input
            type="text"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="Charger code (e.g. chg_ab12cd)"
          />
          <button className="btn primary" type="submit">Open</button>
        </form>
        {error && <div className="alert error" style={{ marginTop: 12 }}>{error}</div>}
        <p className="muted small" style={{ marginTop: 12 }}>
          Prefer to browse? <Link to="/chargers" className="link">See all chargers</Link>
        </p>
      </div>
    </div>
  );
}
