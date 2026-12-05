import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatCurrency, formatDateTime } from '../utils.js';

const TYPE_LABELS = { topup: 'Top-up', charge: 'Charging', adjustment: 'Adjustment' };

export default function Transactions() {
  const [txns, setTxns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');

  async function load(type) {
    setLoading(true);
    const { transactions } = await api.transactions(type === 'all' ? undefined : type);
    setTxns(transactions);
    setLoading(false);
  }
  useEffect(() => { load(filter).catch(() => setLoading(false)); }, [filter]);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Transactions</h1>
          <p className="muted">Platform-wide wallet ledger (latest 200)</p>
        </div>
      </header>

      <div className="filter-chips">
        {['all', 'topup', 'charge', 'adjustment'].map((f) => (
          <button key={f} className={`filter-chip ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : TYPE_LABELS[f]}
          </button>
        ))}
      </div>

      <div className="card no-pad">
        {loading ? (
          <div className="pad"><div className="spinner" /></div>
        ) : txns.length === 0 ? (
          <div className="pad muted">No transactions.</div>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Driver</th><th>Type</th><th>Description</th><th>Amount</th><th>Balance after</th><th>When</th></tr>
            </thead>
            <tbody>
              {txns.map((t) => (
                <tr key={t.id}>
                  <td>
                    <div className="cell-title">{t.userName}</div>
                    <div className="muted small">{t.userEmail}</div>
                  </td>
                  <td><span className={`badge type-${t.type}`}>{TYPE_LABELS[t.type] || t.type}</span></td>
                  <td>{t.description}</td>
                  <td className={t.amount < 0 ? 'amount debit' : 'amount credit'}>
                    {t.amount < 0 ? '' : '+'}{formatCurrency(t.amount)}
                  </td>
                  <td>{formatCurrency(t.balanceAfter)}</td>
                  <td className="muted">{formatDateTime(t.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
