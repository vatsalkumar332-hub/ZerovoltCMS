import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatCurrency, formatDateTime } from '../utils.js';
import Modal from '../components/Modal.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export default function Users() {
  const { canManage } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [adjust, setAdjust] = useState(null);

  async function load() {
    const { users } = await api.users();
    setUsers(users);
    setLoading(false);
  }
  useEffect(() => { load().catch(() => setLoading(false)); }, []);

  const visible = users.filter(
    (u) => !query || u.name.toLowerCase().includes(query.toLowerCase()) || u.email.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Drivers</h1>
          <p className="muted">{users.length} registered drivers</p>
        </div>
      </header>

      <input className="search" placeholder="Search drivers by name or email…" value={query} onChange={(e) => setQuery(e.target.value)} />

      <div className="card no-pad">
        {loading ? (
          <div className="pad"><div className="spinner" /></div>
        ) : visible.length === 0 ? (
          <div className="pad muted">No drivers found.</div>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Driver</th><th>Vehicle</th><th>Sessions</th><th>Total spent</th><th>Wallet</th><th>Joined</th><th></th></tr>
            </thead>
            <tbody>
              {visible.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="cell-title">{u.name}</div>
                    <div className="muted small">{u.email}</div>
                  </td>
                  <td>
                    {u.vehicle?.make || u.vehicle?.model
                      ? `${u.vehicle.make} ${u.vehicle.model}`.trim()
                      : <span className="muted">—</span>}
                    <div className="muted small">{u.vehicle?.connector}</div>
                  </td>
                  <td>{u.sessions}</td>
                  <td>{formatCurrency(u.totalSpent)}</td>
                  <td><strong>{formatCurrency(u.walletBalance)}</strong></td>
                  <td className="muted">{formatDateTime(u.createdAt)}</td>
                  <td>{canManage ? <button className="link" onClick={() => setAdjust(u)}>Adjust wallet</button> : <span className="muted small">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {adjust && <AdjustModal user={adjust} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); load(); }} />}
    </div>
  );
}

function AdjustModal({ user, onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function apply(sign) {
    const value = Number(amount) * sign;
    if (!value) { setError('Enter an amount.'); return; }
    setError('');
    setBusy(true);
    try {
      await api.adjustWallet(user.id, value, note);
      onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`Adjust wallet — ${user.name}`} onClose={onClose}>
      <div className="wallet-inline">
        <span className="muted">Current balance</span>
        <strong>{formatCurrency(user.walletBalance)}</strong>
      </div>
      <label className="field">
        <span>Amount (₹)</span>
        <input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="100" />
      </label>
      <label className="field">
        <span>Note (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Goodwill refund" />
      </label>
      {error && <div className="alert error">{error}</div>}
      <div className="modal-actions">
        <button className="btn danger" disabled={busy} onClick={() => apply(-1)}>− Debit</button>
        <button className="btn primary" disabled={busy} onClick={() => apply(1)}>+ Credit</button>
      </div>
    </Modal>
  );
}
