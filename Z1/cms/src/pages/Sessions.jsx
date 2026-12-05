import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatCurrency, formatDateTime } from '../utils.js';

export default function Sessions() {
  const [data, setData] = useState({ active: [], completed: [] });
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('active');

  async function load() {
    const res = await api.sessions();
    setData(res);
    setLoading(false);
  }
  useEffect(() => {
    load().catch(() => setLoading(false));
    const id = setInterval(() => load().catch(() => {}), 3000); // live monitor
    return () => clearInterval(id);
  }, []);

  const rows = tab === 'active' ? data.active : data.completed;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Sessions</h1>
          <p className="muted">Live charging monitor • refreshes every 3s</p>
        </div>
        <span className="live-pill"><span className="pulse-dot" /> Live</span>
      </header>

      <div className="tabs inline">
        <button className={`tab ${tab === 'active' ? 'active' : ''}`} onClick={() => setTab('active')}>
          Active ({data.active.length})
        </button>
        <button className={`tab ${tab === 'completed' ? 'active' : ''}`} onClick={() => setTab('completed')}>
          Completed ({data.completed.length})
        </button>
      </div>

      <div className="card no-pad">
        {loading ? (
          <div className="pad"><div className="spinner" /></div>
        ) : rows.length === 0 ? (
          <div className="pad muted">{tab === 'active' ? 'No active sessions right now.' : 'No completed sessions yet.'}</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Driver</th><th>Station</th><th>Power</th><th>Energy</th><th>{tab === 'active' ? 'Cost so far' : 'Charged'}</th>
                <th>Started</th>{tab === 'completed' && <th>Ended</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td>{s.userName}</td>
                  <td>{s.chargerName}</td>
                  <td>{s.powerKw} kW</td>
                  <td>
                    {tab === 'active'
                      ? <span className="badge live">{s.energyKwh} kWh</span>
                      : `${s.energyKwh} kWh`}
                  </td>
                  <td><strong>{formatCurrency(s.cost)}</strong></td>
                  <td className="muted">{formatDateTime(s.startedAt)}</td>
                  {tab === 'completed' && <td className="muted">{formatDateTime(s.endedAt)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
