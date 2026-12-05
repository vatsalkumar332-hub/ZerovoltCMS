import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatCurrency, formatDateTime } from '../utils.js';
import TopUpModal from '../components/TopUpModal.jsx';

const QUICK_LINKS = [
  { icon: '⚡', label: 'Find Chargers', to: '/chargers', tint: 'blue' },
  { icon: '❖', label: 'My Sessions', to: '/sessions', tint: 'green' },
  { icon: '＋', label: 'Add Money', action: 'topup', tint: 'violet' },
  { icon: '◍', label: 'My Vehicle', to: '/profile', tint: 'blue' },
  { icon: '🔑', label: 'RFID Card', to: '/profile', tint: 'amber' },
  { icon: '🎧', label: 'Contact Us', to: '/profile', tint: 'red' },
];

export default function Dashboard() {
  const { user, patchUser } = useAuth();
  const navigate = useNavigate();
  const [wallet, setWallet] = useState({ balance: user?.walletBalance ?? 0, transactions: [] });
  const [active, setActive] = useState(null);
  const [showTopUp, setShowTopUp] = useState(false);

  async function refresh() {
    const [w, a] = await Promise.all([api.wallet(), api.activeSession()]);
    setWallet(w);
    setActive(a.session);
    patchUser({ walletBalance: w.balance });
  }

  useEffect(() => {
    refresh().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onTopUp(newBalance) {
    setWallet((w) => ({ ...w, balance: newBalance }));
    patchUser({ walletBalance: newBalance });
    refresh();
  }

  const firstName = user?.name?.split(' ')[0] || 'there';

  return (
    <div className="page home">
      <header className="home-greet">
        <h1>Hi {firstName}</h1>
        <p className="muted">Welcome to Zerovolt</p>
      </header>

      {/* Wallet balance bar */}
      <div className="wallet-bar" onClick={() => navigate('/wallet')}>
        <span className="wallet-bar-label">₹ Wallet Balance</span>
        <span className="wallet-bar-value">{formatCurrency(wallet.balance)}</span>
      </div>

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

      {/* Two hero action tiles */}
      <div className="hero-tiles">
        <Link to="/chargers" className="hero-tile map">
          <div className="hero-tile-top">
            <span className="hero-ic">📍</span>
            <span className="hero-badge">Nearby</span>
          </div>
          <div className="hero-title">Map</div>
          <div className="hero-sub">Explore nearby chargers</div>
          <div className="hero-cta">Open →</div>
        </Link>

        <Link to="/scan" className="hero-tile charge">
          <div className="hero-tile-top">
            <span className="hero-ic">⛶</span>
            <span className="hero-badge">Quick Scan</span>
          </div>
          <div className="hero-title">Charge</div>
          <div className="hero-sub">Scan QR to begin</div>
          <div className="hero-cta">Scan →</div>
        </Link>
      </div>

      {/* Quick links */}
      <section>
        <h3 className="section-title">Quick Links</h3>
        <div className="quick-grid">
          {QUICK_LINKS.map((q) => {
            const inner = (
              <>
                <span className={`ql-icon ${q.tint}`}>{q.icon}</span>
                <span className="ql-label">{q.label}</span>
              </>
            );
            return q.action === 'topup' ? (
              <button key={q.label} className="ql-tile" onClick={() => setShowTopUp(true)}>{inner}</button>
            ) : (
              <Link key={q.label} to={q.to} className="ql-tile">{inner}</Link>
            );
          })}
        </div>
      </section>

      {/* Recent activity / favorites */}
      <section>
        <h3 className="section-title">Recent activity</h3>
        <div className="card">
          {wallet.transactions.length === 0 ? (
            <div className="empty-state">
              <div className="empty-emoji">♡</div>
              <p className="muted">Nothing here yet. Top up and scan a charger to begin.</p>
            </div>
          ) : (
            <ul className="clean-list">
              {wallet.transactions.slice(0, 5).map((t) => (
                <li key={t.id} className="list-item static">
                  <div>
                    <div className="list-title">{t.description}</div>
                    <div className="muted small">{formatDateTime(t.createdAt)}</div>
                  </div>
                  <div className={`amount ${t.amount < 0 ? 'debit' : 'credit'}`}>
                    {t.amount < 0 ? '' : '+'}{formatCurrency(t.amount)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {showTopUp && <TopUpModal onClose={() => setShowTopUp(false)} onSuccess={onTopUp} />}
    </div>
  );
}
