import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const { login } = useAuth();
  const [form, setForm] = useState({ email: 'admin@zerovolt.com', password: 'admin123' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function update(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  } 

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(form.email, form.password);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-screen">
      <div className="login-card">
        <div className="brand center-brand">
          <span className="brand-mark">⚡</span>
          <div>
            <div className="brand-name">Zerovolt</div>
            <div className="brand-sub">Operator Console</div>
          </div>
        </div>
        <h1>Sign in to the CMS</h1>
        <p className="muted">Manage stations, monitor charging, and oversee wallets.</p>

        <form onSubmit={handleSubmit} className="form">
          <label className="field">
            <span>Operator email</span>
            <input type="email" value={form.email} onChange={update('email')} required />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" value={form.password} onChange={update('password')} placeholder="Enter password" required />
          </label>
          {error && <div className="alert error">{error}</div>}
          <button className="btn primary full large" disabled={busy} type="submit">
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="demo-hint">
          Demo operator → <strong>admin@zerovolt.com</strong> / <strong>admin123</strong>
        </div>
      </div>
    </div>
  );
}
