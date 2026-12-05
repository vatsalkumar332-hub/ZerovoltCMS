import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDateTime } from '../utils.js';
import Modal from '../components/Modal.jsx';

const ROLES = [
  { value: 'owner', label: 'Owner', desc: 'Full access + manage the team' },
  { value: 'manager', label: 'Manager', desc: 'Full access, cannot manage the team' },
  { value: 'viewer', label: 'Viewer', desc: 'Read-only access' },
];
const ROLE_BADGE = { owner: 'type-adjustment', manager: 'type-charge', viewer: 'type-topup' };

export default function Team() {
  const { isOwner, admin } = useAuth();
  const [team, setTeam] = useState([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    const { team } = await api.team();
    setTeam(team);
    setLoading(false);
  }
  useEffect(() => { load().catch(() => setLoading(false)); }, []);

  async function changeRole(m, role) {
    setError('');
    try { await api.updateMember(m.id, { role }); load(); }
    catch (e) { setError(e.message); }
  }
  async function toggleActive(m) {
    setError('');
    try { await api.updateMember(m.id, { active: !m.active }); load(); }
    catch (e) { setError(e.message); }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Team</h1>
          <p className="muted">Operator accounts and their access levels{isOwner ? '' : ' (Owner access needed to make changes)'}</p>
        </div>
        {isOwner && <button className="btn primary" onClick={() => { setError(''); setAdding(true); }}>+ Add member</button>}
      </header>

      {error && <div className="alert error">{error}</div>}

      <div className="card no-pad">
        {loading ? <div className="pad"><div className="spinner" /></div> : (
          <table className="table">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Added</th>{isOwner && <th></th>}</tr></thead>
            <tbody>
              {team.map((m) => (
                <tr key={m.id}>
                  <td className="cell-title">{m.name}{m.id === admin.id && <span className="muted small"> (you)</span>}</td>
                  <td>{m.email}</td>
                  <td>
                    {isOwner ? (
                      <select value={m.role} onChange={(e) => changeRole(m, e.target.value)} disabled={m.id === admin.id}>
                        {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
                    ) : (
                      <span className={`badge ${ROLE_BADGE[m.role] || ''}`}>{m.role}</span>
                    )}
                  </td>
                  <td>
                    <span className={`status-pill ${m.active ? 'available' : 'offline'}`}>
                      <span className={`status-dot ${m.active ? 'available' : 'offline'}`} />{m.active ? 'Active' : 'Deactivated'}
                    </span>
                  </td>
                  <td className="muted">{formatDateTime(m.createdAt)}</td>
                  {isOwner && (
                    <td className="row-actions">
                      <button className="link" onClick={() => setResetFor(m)}>Reset password</button>
                      {m.id !== admin.id && (
                        <button className={`link ${m.active ? 'danger' : ''}`} onClick={() => toggleActive(m)}>
                          {m.active ? 'Deactivate' : 'Activate'}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <div className="card-head"><h3>Roles</h3></div>
        <div className="clean-list">
          {ROLES.map((r) => (
            <div key={r.value} className="list-item static">
              <div><div className="list-title" style={{ textTransform: 'capitalize' }}>{r.label}</div><div className="muted small">{r.desc}</div></div>
            </div>
          ))}
        </div>
      </div>

      {adding && <AddMemberModal onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
      {resetFor && <ResetModal member={resetFor} onClose={() => setResetFor(null)} />}
    </div>
  );
}

function AddMemberModal({ onClose, onDone }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'manager' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const upd = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await api.addMember(form); onDone(); }
    catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <Modal title="Add team member" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field"><span>Full name</span><input value={form.name} onChange={upd('name')} required /></label>
        <label className="field"><span>Email</span><input type="email" value={form.email} onChange={upd('email')} required /></label>
        <label className="field"><span>Temporary password</span><input type="text" value={form.password} onChange={upd('password')} placeholder="At least 6 characters" required /></label>
        <label className="field"><span>Role</span>
          <select value={form.role} onChange={upd('role')}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label} — {r.desc}</option>)}</select>
        </label>
        {error && <div className="alert error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Adding…' : 'Add member'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ResetModal({ member, onClose }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function submit() {
    if (password.length < 6) { setError('At least 6 characters.'); return; }
    setBusy(true); setError('');
    try { await api.resetMemberPassword(member.id, password); setDone(true); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  return (
    <Modal title={`Reset password — ${member.name}`} onClose={onClose}>
      {done ? (
        <>
          <div className="alert success">Password updated. Share it securely with {member.name}.</div>
          <div className="modal-actions"><button className="btn primary" onClick={onClose}>Done</button></div>
        </>
      ) : (
        <>
          <label className="field"><span>New password</span><input type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" /></label>
          {error && <div className="alert error">{error}</div>}
          <div className="modal-actions">
            <button className="btn ghost" onClick={onClose}>Cancel</button>
            <button className="btn primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Set password'}</button>
          </div>
        </>
      )}
    </Modal>
  );
}
