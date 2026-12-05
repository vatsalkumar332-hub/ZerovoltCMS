import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatCurrency, formatDateTime } from '../utils.js';
import TopUpModal from '../components/TopUpModal.jsx';
import BackBar from '../components/BackBar.jsx';

export default function Wallet() {
  const { patchUser } = useAuth();
  const [wallet, setWallet] = useState({ balance: 0, transactions: [] });
  const [loading, setLoading] = useState(true);
  const [showTopUp, setShowTopUp] = useState(false);
  const [filter, setFilter] = useState('all'); // all | topup | charge

  async function load() {
    const w = await api.wallet();
    setWallet(w);
    patchUser({ walletBalance: w.balance });
    setLoading(false);
  }

  useEffect(() => {
    load().catch(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onTopUp(balance) {
    setWallet((w) => ({ ...w, balance }));
    patchUser({ walletBalance: balance });
    load();
  }

  const totalIn = wallet.transactions
    .filter((t) => t.amount > 0)
    .reduce((s, t) => s + t.amount, 0);
  const totalOut = wallet.transactions
    .filter((t) => t.amount < 0)
    .reduce((s, t) => s + Math.abs(t.amount), 0);

  const visible = wallet.transactions.filter((t) => filter === 'all' || t.type === filter);

  return (
    <div className="page">
      <BackBar />
      <header className="page-head">
        <div>
          <h1>Wallet</h1>
          <p className="muted">Manage your balance and review every transaction.</p>
        </div>
      </header>

      <div className="grid-3">
        <div className="card wallet-card">
          <span className="muted">Current balance</span>
          <div className="wallet-balance">{formatCurrency(wallet.balance)}</div>
          <button className="btn primary" onClick={() => setShowTopUp(true)}>+ Top up</button>
        </div>
        <div className="card stat-card">
          <span className="muted">Total added</span>
          <div className="stat-value credit">{formatCurrency(totalIn)}</div>
        </div>
        <div className="card stat-card">
          <span className="muted">Total spent charging</span>
          <div className="stat-value debit">{formatCurrency(totalOut)}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h3>Transactions</h3>
          <div className="filter-chips">
            {['all', 'topup', 'charge'].map((f) => (
              <button
                key={f}
                className={`filter-chip ${filter === f ? 'active' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f === 'all' ? 'All' : f === 'topup' ? 'Top-ups' : 'Charging'}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="skeleton-list"><div className="skeleton-row" /><div className="skeleton-row" /></div>
        ) : visible.length === 0 ? (
          <p className="muted">No transactions to show.</p>
        ) : (
          <ul className="clean-list">
            {visible.map((t) => (
              <li key={t.id} className="list-item static">
                <div className="txn-left">
                  <span className={`txn-icon ${t.amount < 0 ? 'debit' : 'credit'}`}>
                    {t.amount < 0 ? '⚡' : '＋'}
                  </span>
                  <div>
                    <div className="list-title">{t.description}</div>
                    <div className="muted small">{formatDateTime(t.createdAt)}</div>
                  </div>
                </div>
                <div className="txn-right">
                  <div className={`amount ${t.amount < 0 ? 'debit' : 'credit'}`}>
                    {t.amount < 0 ? '' : '+'}{formatCurrency(t.amount)}
                  </div>
                  <div className="muted small">Bal: {formatCurrency(t.balanceAfter)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {showTopUp && <TopUpModal onClose={() => setShowTopUp(false)} onSuccess={onTopUp} />}
    </div>
  );
}
