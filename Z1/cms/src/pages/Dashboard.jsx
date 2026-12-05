import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { formatCurrency, compactCurrency, formatDateTime } from '../utils.js';
import StatCard from '../components/StatCard.jsx';
import BarChart from '../components/BarChart.jsx';

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [sessions, setSessions] = useState({ active: [], completed: [] });
  const [loading, setLoading] = useState(true);

  async function load() {
    const [s, ses] = await Promise.all([api.stats(), api.sessions()]);
    setStats(s);
    setSessions(ses);
    setLoading(false);
  }

  useEffect(() => {
    load().catch(() => setLoading(false));
    const id = setInterval(() => load().catch(() => {}), 5000); // live refresh
    return () => clearInterval(id);
  }, []);

  if (loading || !stats) return <div className="page"><div className="spinner" /></div>;

  const t = stats.totals;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="muted">Live overview of the Zerovolt network • refreshes every 5s</p>
        </div>
        <span className="live-pill"><span className="pulse-dot" /> Live</span>
      </header>

      <div className="stat-grid">
        <StatCard label="Revenue (all-time)" value={formatCurrency(t.revenue)} sub={`${t.completedSessions} completed sessions`} accent="green" icon="₹" />
        <StatCard label="Active sessions" value={t.activeSessions} sub="charging right now" accent="blue" icon="⏱" />
        <StatCard label="Energy delivered" value={`${t.energy} kWh`} sub="across the network" accent="violet" icon="⚡" />
        <StatCard label="Success rate" value={`${t.successRate}%`} sub={`${t.successfulSessions} ok · ${t.failedSessions} failed`} accent={t.successRate >= 90 ? 'green' : 'amber'} icon="✓" />
      </div>

      <div className="grid-3-2">
        <div className="card">
          <div className="card-head">
            <h3>Session reliability</h3>
            <Link to="/support" className="link">Support</Link>
          </div>
          <SessionOutcome stats={stats} />
        </div>

        <div className="card">
          <div className="card-head">
            <h3>Operations health</h3>
            {t.openTickets > 0 && <Link to="/support" className="link">{t.openTickets} open</Link>}
          </div>
          <div className="status-breakdown">
            <div className="status-row"><span className="status-dot busy" /><span className="status-name">Faulted chargers</span><span className="status-count">{t.chargePointsFaulted}</span></div>
            <div className="status-row"><span className="status-dot offline" /><span className="status-name">Offline chargers</span><span className="status-count">{t.chargePointsOffline}</span></div>
            <div className="status-row"><span className="status-dot available" /><span className="status-name">Recent faults (24h)</span><span className="status-count">{t.recentFaults}</span></div>
            <div className="status-total"><span>Open support tickets</span><strong>{t.openTickets}</strong></div>
            <div className="status-total"><span>Unread alerts</span><strong>{t.unreadAlerts}</strong></div>
          </div>
        </div>
      </div>

      <div className="grid-3-2">
        <div className="card">
          <div className="card-head">
            <h3>Revenue — last 7 days</h3>
            <span className="muted small">Total {compactCurrency(stats.revenueByDay.reduce((s, d) => s + d.revenue, 0))}</span>
          </div>
          <BarChart data={stats.revenueByDay} />
        </div>

        <div className="card">
          <div className="card-head"><h3>Station status</h3><Link to="/stations" className="link">Manage</Link></div>
          <div className="status-breakdown">
            {['available', 'busy', 'offline'].map((st) => (
              <div key={st} className="status-row">
                <span className={`status-dot ${st}`} />
                <span className="status-name">{st}</span>
                <span className="status-count">{stats.chargersByStatus[st] || 0}</span>
              </div>
            ))}
            <div className="status-total">
              <span>Total stations</span>
              <strong>{t.chargers}</strong>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Active charging sessions</h3>
          <Link to="/sessions" className="link">View all</Link>
        </div>
        {sessions.active.length === 0 ? (
          <p className="muted">No active sessions right now.</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Driver</th><th>Station</th><th>Power</th><th>Energy</th><th>Cost so far</th><th>Started</th></tr>
            </thead>
            <tbody>
              {sessions.active.map((s) => (
                <tr key={s.id}>
                  <td>{s.userName}</td>
                  <td>{s.chargerName}</td>
                  <td>{s.powerKw} kW</td>
                  <td><span className="badge live">{s.energyKwh} kWh</span></td>
                  <td>{formatCurrency(s.cost)}</td>
                  <td className="muted">{formatDateTime(s.startedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// Failed vs successful sessions — a dependency-free stacked bar for the last 7 days.
function SessionOutcome({ stats }) {
  const data = stats.sessionsByDay || [];
  const t = stats.totals;
  const max = Math.max(1, ...data.map((d) => d.successful + d.failed));
  return (
    <div>
      <div className="outcome-legend">
        <span><span className="dot ok" /> Successful <strong>{t.successfulSessions}</strong></span>
        <span><span className="dot fail" /> Failed <strong>{t.failedSessions}</strong></span>
      </div>
      <div className="outcome-bars">
        {data.map((d) => {
          const total = d.successful + d.failed;
          const okH = (d.successful / max) * 100;
          const failH = (d.failed / max) * 100;
          return (
            <div key={d.date} className="outcome-col" title={`${d.date}: ${d.successful} ok, ${d.failed} failed`}>
              <div className="outcome-stack">
                {d.failed > 0 && <div className="seg fail" style={{ height: `${failH}%` }} />}
                {d.successful > 0 && <div className="seg ok" style={{ height: `${okH}%` }} />}
                {total === 0 && <div className="seg empty" />}
              </div>
              <div className="outcome-label">{d.date.slice(5)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
