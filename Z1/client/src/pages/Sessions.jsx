import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { formatCurrency, formatDateTime } from '../utils.js';
import BackBar from '../components/BackBar.jsx';

export default function Sessions() {
  const navigate = useNavigate();
  const [active, setActive] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([api.activeSession(), api.sessionHistory()])
      .then(([a, h]) => {
        setActive(a.session);
        setHistory(h.sessions);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="page">
      <BackBar />
      <header className="page-head">
        <div>
          <h1>Sessions</h1>
          <p className="muted">Your charging history.</p>
        </div>
      </header>

      {active && (
        <div className="active-banner" onClick={() => navigate('/session')}>
          <div className="pulse-dot" />
          <div className="active-banner-text">
            <strong>Charging in progress</strong>
            <span>{active.charger?.name} • {active.energyKwh} kWh • {formatCurrency(active.cost)}</span>
          </div>
          <span className="active-banner-cta">View →</span>
        </div>
      )}

      <div className="card">
        <div className="card-head"><h3>Past sessions</h3></div>
        {loading ? (
          <div className="skeleton-list"><div className="skeleton-row" /><div className="skeleton-row" /></div>
        ) : history.length === 0 ? (
          <div className="empty-state">
            <div className="empty-emoji">⚡</div>
            <p className="muted">No sessions yet. Scan a charger to start your first one.</p>
            <Link to="/scan" className="btn primary">Scan to charge</Link>
          </div>
        ) : (
          <ul className="clean-list">
            {history.map((s) => (
              <li key={s.id} className="list-item static">
                <div>
                  <div className="list-title">{s.charger?.name || 'Charger'}</div>
                  <div className="muted small">{formatDateTime(s.endedAt)} • {s.energyKwh} kWh</div>
                </div>
                <div className="list-right">
                  <strong>{formatCurrency(s.cost)}</strong>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
