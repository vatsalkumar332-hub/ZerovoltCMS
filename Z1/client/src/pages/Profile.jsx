import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDateTime } from '../utils.js';
import BackBar from '../components/BackBar.jsx';

const CONNECTORS = ['CCS2', 'CHAdeMO', 'Type 2 AC'];

export default function Profile() {
  const { user, patchUser } = useAuth();
  const [form, setForm] = useState({
    name: '',
    make: '',
    model: '',
    year: '',
    connector: 'CCS2',
    rfidTag: '',
  });
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);

  useEffect(() => {
    if (user) {
      setForm({
        name: user.name || '',
        make: user.vehicle?.make || '',
        model: user.vehicle?.model || '',
        year: user.vehicle?.year || '',
        connector: user.vehicle?.connector || 'CCS2',
        rfidTag: user.rfidTag || '',
      });
    }
    api.sessionHistory().then((d) => setHistory(d.sessions)).catch(() => {});
  }, [user]);

  function update(field) {
    return (e) => {
      setForm((f) => ({ ...f, [field]: e.target.value }));
      setSaved(false);
    };
  }

  async function handleSave(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user: updated } = await api.updateProfile({
        name: form.name,
        rfidTag: form.rfidTag,
        vehicle: {
          make: form.make,
          model: form.model,
          year: form.year ? Number(form.year) : null,
          connector: form.connector,
        },
      });
      patchUser(updated);
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <BackBar />
      <header className="page-head">
        <div>
          <h1>Profile</h1>
          <p className="muted">Your account and vehicle details.</p>
        </div>
      </header>

      <div className="grid-2">
        <form className="card" onSubmit={handleSave}>
          <div className="card-head"><h3>Account</h3></div>
          <label className="field">
            <span>Full name</span>
            <input type="text" value={form.name} onChange={update('name')} required />
          </label>
          <label className="field">
            <span>{user?.phone ? 'Mobile number' : 'Email'}</span>
            <input type="text" value={user?.phone || user?.email || ''} disabled />
          </label>

          <div className="card-head" style={{ marginTop: 8 }}><h3>Vehicle</h3></div>
          <div className="grid-2 tight">
            <label className="field">
              <span>Make</span>
              <input type="text" value={form.make} onChange={update('make')} placeholder="Tata" />
            </label>
            <label className="field">
              <span>Model</span>
              <input type="text" value={form.model} onChange={update('model')} placeholder="Nexon EV" />
            </label>
          </div>
          <div className="grid-2 tight">
            <label className="field">
              <span>Year</span>
              <input type="number" value={form.year} onChange={update('year')} placeholder="2024" />
            </label>
            <label className="field">
              <span>Preferred connector</span>
              <select value={form.connector} onChange={update('connector')}>
                {CONNECTORS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          </div>

          <div className="card-head" style={{ marginTop: 8 }}><h3>Charging card</h3></div>
          <label className="field">
            <span>RFID / charge tag (idTag)</span>
            <input type="text" value={form.rfidTag} onChange={update('rfidTag')} placeholder="e.g. the ID on your RFID card" />
          </label>
          <p className="muted small">Used to authorize you at a physical charger over OCPP. Must match the tag your card/app presents.</p>

          {error && <div className="alert error">{error}</div>}
          {saved && <div className="alert success">Profile saved.</div>}

          <button className="btn primary" disabled={busy} type="submit">
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </form>

        <div className="card">
          <div className="card-head"><h3>Charging history</h3></div>
          {history.length === 0 ? (
            <p className="muted">No completed sessions yet.</p>
          ) : (
            <ul className="clean-list">
              {history.map((s) => (
                <li key={s.id} className="list-item static">
                  <div>
                    <div className="list-title">{s.charger?.name || 'Station'}</div>
                    <div className="muted small">{formatDateTime(s.endedAt)} • {s.energyKwh} kWh</div>
                  </div>
                  <div className="amount debit">₹{s.cost.toFixed(2)}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
