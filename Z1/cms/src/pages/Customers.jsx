import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatCurrency, formatDateTime } from '../utils.js';
import StatCard from '../components/StatCard.jsx';

const PAY_STATUS = {
  created: { label: 'Pending', cls: 'type-topup' },
  paid: { label: 'Paid', cls: 'type-topup' },
  charging: { label: 'Charging', cls: 'live' },
  completed: { label: 'Completed', cls: 'type-charge' },
};

export default function Customers() {
  const [customers, setCustomers] = useState([]);
  const [payments, setPayments] = useState([]);
  const [summary, setSummary] = useState({ collected: 0, mode: 'mock' });
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('customers');

  async function load() {
    const [c, p] = await Promise.all([api.customers(), api.payments()]);
    setCustomers(c.customers);
    setPayments(p.payments);
    setSummary({ collected: p.totalCollected, mode: p.paymentMode });
    setLoading(false);
  }
  useEffect(() => {
    load().catch(() => setLoading(false));
    const t = setInterval(() => load().catch(() => {}), 5000);
    return () => clearInterval(t);
  }, []);

  const visible = customers.filter(
    (c) => !query || (c.name || '').toLowerCase().includes(query.toLowerCase()) || c.phone.includes(query)
  );
  const completed = payments.filter((p) => p.status === 'completed').length;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Customers & UPI</h1>
          <p className="muted">Guest customers captured at the charger QR · payment mode: <strong>{summary.mode}</strong></p>
        </div>
      </header>

      <div className="stat-grid">
        <StatCard label="UPI collected" value={formatCurrency(summary.collected)} sub={`${completed} paid sessions`} accent="green" icon="₹" />
        <StatCard label="Customers" value={customers.length} sub="unique mobile numbers" accent="violet" icon="◍" />
        <StatCard label="Payments" value={payments.length} sub="all attempts" accent="blue" icon="❖" />
        <StatCard label="Energy sold (UPI)" value={`${customers.reduce((s, c) => s + (c.totalEnergyKwh || 0), 0).toFixed(1)} kWh`} sub="via guest charging" accent="amber" icon="⚡" />
      </div>

      <div className="tabs inline">
        <button className={`tab ${tab === 'customers' ? 'active' : ''}`} onClick={() => setTab('customers')}>Customers ({customers.length})</button>
        <button className={`tab ${tab === 'payments' ? 'active' : ''}`} onClick={() => setTab('payments')}>Payments ({payments.length})</button>
      </div>

      {tab === 'customers' && (
        <>
          <input className="search" placeholder="Search by name or mobile…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="card no-pad">
            {loading ? <div className="pad"><div className="spinner" /></div> : visible.length === 0 ? (
              <div className="pad muted">No customers yet. They're captured when someone pays at a charger QR.</div>
            ) : (
              <table className="table">
                <thead><tr><th>Mobile</th><th>Name</th><th>Vehicle</th><th>Sessions</th><th>Energy</th><th>Total paid</th><th>Last charge</th></tr></thead>
                <tbody>
                  {visible.map((c) => (
                    <tr key={c.id}>
                      <td className="cell-title">{c.phone}</td>
                      <td>{c.name || <span className="muted">—</span>}</td>
                      <td>{c.vehicle || <span className="muted">—</span>}</td>
                      <td>{c.sessions}</td>
                      <td>{(c.totalEnergyKwh || 0).toFixed(2)} kWh</td>
                      <td><strong>{formatCurrency(c.totalPaid)}</strong></td>
                      <td className="muted">{c.lastChargeAt ? formatDateTime(c.lastChargeAt) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {tab === 'payments' && (
        <div className="card no-pad">
          {loading ? <div className="pad"><div className="spinner" /></div> : payments.length === 0 ? (
            <div className="pad muted">No payments yet.</div>
          ) : (
            <table className="table">
              <thead><tr><th>When</th><th>Customer</th><th>Station</th><th>Paid</th><th>Charged</th><th>Energy</th><th>Refund</th><th>Status</th></tr></thead>
              <tbody>
                {payments.map((p) => {
                  const s = PAY_STATUS[p.status] || { label: p.status, cls: '' };
                  return (
                    <tr key={p.id}>
                      <td className="muted">{formatDateTime(p.createdAt)}</td>
                      <td><div className="cell-title">{p.phone}</div><div className="muted small">{p.name}</div></td>
                      <td>{p.stationName}</td>
                      <td>{formatCurrency(p.amountInr)}</td>
                      <td>{p.actualCost ? formatCurrency(p.actualCost) : '—'}</td>
                      <td>{p.energyKwh ? `${p.energyKwh} kWh` : '—'}</td>
                      <td>{p.refundInr ? formatCurrency(p.refundInr) : '—'}</td>
                      <td><span className={`badge ${s.cls}`}>{s.label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
