import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatCurrency } from '../utils.js';
import BackBar from '../components/BackBar.jsx';

export default function Session() {
  const navigate = useNavigate();
  const { patchUser } = useAuth();
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [summary, setSummary] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const timerRef = useRef(null);

  async function poll() {
    try {
      const { session } = await api.activeSession();
      if (!session) {
        // No active session and no summary — nothing to charge, send home.
        if (!summary) navigate('/');
        return;
      }
      setSession(session);
      setElapsed(Date.now() - new Date(session.startedAt).getTime());
    } catch {
      /* ignore transient errors */
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    poll();
    timerRef.current = setInterval(poll, 1000);
    return () => clearInterval(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleStop() {
    if (!session) return;
    setStopping(true);
    clearInterval(timerRef.current);
    try {
      const res = await api.stopSession(session.id);
      patchUser({ walletBalance: res.balance });
      setSummary({ ...res.session, balance: res.balance });
    } catch (e) {
      alert(e.message);
      setStopping(false);
      timerRef.current = setInterval(poll, 1000);
    }
  }

  if (loading) return <div className="page"><div className="spinner" /></div>;

  if (summary) {
    return (
      <div className="page narrow">
        <BackBar fallback="/" />
        <div className="card summary-card">
          <div className="summary-check">✓</div>
          <h1>Charging complete</h1>
          <p className="muted">{summary.charger?.name}</p>
          <div className="summary-figures">
            <div>
              <span className="muted small">Energy delivered</span>
              <strong>{summary.energyKwh} kWh</strong>
            </div>
            <div>
              <span className="muted small">Amount charged</span>
              <strong>{formatCurrency(summary.cost)}</strong>
            </div>
            <div>
              <span className="muted small">Wallet balance</span>
              <strong>{formatCurrency(summary.balance)}</strong>
            </div>
          </div>
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => navigate('/wallet')}>View receipt</button>
            <button className="btn primary" onClick={() => navigate('/')}>Done</button>
          </div>
        </div>
      </div>
    );
  }

  if (!session) return <div className="page"><div className="empty">No active session.</div></div>;

  const mins = Math.floor(elapsed / 60000);
  const secs = Math.floor((elapsed % 60000) / 1000);
  // Visual ring fills toward a nominal 60 kWh "full" charge.
  const pct = Math.min(100, (session.energyKwh / 60) * 100);

  return (
    <div className="page narrow">
      <BackBar fallback="/" />
      <div className="card session-card">
        <div className="session-status">
          <span className="pulse-dot" /> Charging
        </div>
        <h2 className="session-charger">{session.charger?.name}</h2>
        <p className="muted small">{session.charger?.connector} • {session.powerKw} kW</p>

        <div className="gauge" style={{ '--pct': pct }}>
          <div className="gauge-inner">
            <div className="gauge-kwh">{session.energyKwh.toFixed(2)}</div>
            <div className="gauge-unit">kWh delivered</div>
          </div>
        </div>

        <div className="session-figures">
          <div>
            <span className="muted small">Cost so far</span>
            <strong>{formatCurrency(session.cost)}</strong>
          </div>
          <div>
            <span className="muted small">Rate</span>
            <strong>{formatCurrency(session.pricePerKwh)}/kWh</strong>
          </div>
          <div>
            <span className="muted small">Elapsed</span>
            <strong>{String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}</strong>
          </div>
        </div>

        {session.balanceCapped && (
          <div className="alert warn">
            You've reached your wallet balance — charging will stop automatically.
          </div>
        )}

        <button className="btn danger full large" onClick={handleStop} disabled={stopping}>
          {stopping ? 'Stopping…' : '■ Stop charging'}
        </button>
        <p className="muted small center">
          Demo runs at 60× speed, so energy accrues quickly.
        </p>
      </div>
    </div>
  );
}
