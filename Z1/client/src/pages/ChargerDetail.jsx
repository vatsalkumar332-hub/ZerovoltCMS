import { useEffect, useState } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatCurrency, STATUS_LABELS } from '../utils.js';
import BackBar from '../components/BackBar.jsx';

export default function ChargerDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [charger, setCharger] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [connectorId, setConnectorId] = useState(null);
  const READY = ['Available', 'Preparing'];

  useEffect(() => {
    api
      .charger(id)
      .then((d) => {
        setCharger(d.charger);
        // Preselect a connector so a scanned charger lands ready-to-charge:
        // prefer the one in the QR (?connector=N), else the first ready gun.
        const list = d.charger.connectors && d.charger.connectors.length
          ? d.charger.connectors
          : [{ connectorId: 1, status: d.charger.status === 'offline' ? 'Offline' : 'Available' }];
        const wanted = searchParams.get('connector');
        const pick =
          list.find((c) => String(c.connectorId) === String(wanted) && READY.includes(c.status)) ||
          list.find((c) => READY.includes(c.status));
        if (pick) setConnectorId(pick.connectorId);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function handleStart() {
    setError('');
    setStarting(true);
    try {
      await api.startSession(id, connectorId);
      navigate('/session');
    } catch (e) {
      setError(e.message);
      setStarting(false);
    }
  }

  if (loading) return <div className="page"><div className="spinner" /></div>;
  if (!charger) return <div className="page narrow"><BackBar /><div className="empty">{error || 'Charger not found.'}</div></div>;

  const balance = user?.walletBalance ?? 0;
  const connectors = charger.connectors && charger.connectors.length ? charger.connectors : [{ connectorId: 1, type: charger.connector, status: charger.status === 'offline' ? 'Offline' : 'Available' }];
  const chosen = connectors.find((c) => String(c.connectorId) === String(connectorId));
  const canCharge = charger.status !== 'offline' && balance > 0 && chosen && READY.includes(chosen.status);

  return (
    <div className="page narrow">
      <BackBar />

      <div className="card detail-card">
        <div className="detail-head">
          <div>
            <h1>{charger.name}</h1>
            <p className="muted">{charger.address}</p>
          </div>
          <span className={`status-pill ${charger.status}`}>
            <span className={`status-dot ${charger.status}`} />
            {STATUS_LABELS[charger.status]}
          </span>
        </div>

        <div className="spec-grid">
          <div className="spec">
            <span className="spec-label">Connector</span>
            <span className="spec-value">🔌 {charger.connector}</span>
          </div>
          <div className="spec">
            <span className="spec-label">Max power</span>
            <span className="spec-value">{charger.powerKw} kW</span>
          </div>
          <div className="spec">
            <span className="spec-label">Price</span>
            <span className="spec-value">{formatCurrency(charger.pricePerKwh)}/kWh</span>
          </div>
          <div className="spec">
            <span className="spec-label">Stalls</span>
            <span className="spec-value">{charger.stalls}</span>
          </div>
        </div>

        <div className="connector-select">
          <span className="spec-label">Choose a connector (gun)</span>
          <div className="connector-list">
            {connectors.map((c) => {
              const ready = READY.includes(c.status);
              const active = String(c.connectorId) === String(connectorId);
              return (
                <button
                  key={c.connectorId}
                  type="button"
                  className={`connector-btn ${active ? 'active' : ''} ${ready ? '' : 'disabled'}`}
                  onClick={() => ready && setConnectorId(c.connectorId)}
                  disabled={!ready}
                >
                  <strong>#{c.connectorId}</strong>
                  <span>{c.type}</span>
                  <span className="muted small">{c.status}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="wallet-inline">
          <span className="muted">Wallet balance</span>
          <strong>{formatCurrency(balance)}</strong>
        </div>

        {error && <div className="alert error">{error}</div>}
        {charger.status === 'offline' && (
          <div className="alert warn">This station is currently offline.</div>
        )}
        {balance <= 0 && charger.status !== 'offline' && (
          <div className="alert warn">
            Your wallet is empty. <Link to="/wallet" className="link">Top up</Link> to start charging.
          </div>
        )}

        <button
          className="btn primary full large"
          disabled={!canCharge || starting}
          onClick={handleStart}
        >
          {starting ? 'Starting…' : '▶ Start charging'}
        </button>
      </div>
    </div>
  );
}
