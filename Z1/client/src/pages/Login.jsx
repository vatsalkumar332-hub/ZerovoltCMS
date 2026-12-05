import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

export default function Login() {
  const { startOtp, verifyOtp } = useAuth();
  const [step, setStep] = useState('phone'); // 'phone' | 'otp'
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef(null);

  // Resend countdown.
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  async function sendCode(e) {
    if (e) e.preventDefault();
    setError('');
    setInfo('');
    const clean = phone.replace(/\D/g, '');
    if (clean.length < 10) return setError('Enter a valid 10-digit mobile number.');
    setBusy(true);
    try {
      const r = await startOtp(phone);
      setStep('otp');
      setResendIn(30);
      // In dev (no Twilio configured) the server returns the code so testing is easy.
      setInfo(r.devCode ? `Demo mode — your code is ${r.devCode}` : `We sent a 6-digit code to ${phone}.`);
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e) {
    e.preventDefault();
    setError('');
    const clean = code.replace(/\D/g, '');
    if (clean.length < 4) return setError('Enter the code we sent you.');
    setBusy(true);
    try {
      await verifyOtp(phone, clean, name.trim());
      // On success the app re-renders into the authenticated view.
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-hero">
        <div className="brand big">
          <span className="brand-mark">⚡</span>
          <span className="brand-name">Zerovolt</span>
        </div>
        <h1>Charge smarter.</h1>
        <p>
          Find fast chargers near you, start a session in a tap, and pay from a
          prepaid wallet — no fumbling for cards at the plug.
        </p>
        <ul className="hero-points">
          <li>⚡ Live charging sessions with real-time cost</li>
          <li>❖ Prepaid wallet linked to your mobile number</li>
          <li>◍ Save your vehicle and preferred connector</li>
        </ul>
      </div>

      <div className="auth-card">
        {step === 'phone' ? (
          <>
            <h2 className="auth-title">Log in or sign up</h2>
            <p className="auth-sub">We'll text you a one-time code — no password needed.</p>
            <form onSubmit={sendCode} className="form">
              <label className="field">
                <span>Mobile number</span>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile"
                  maxLength={14}
                  autoFocus
                  required
                />
              </label>
              <label className="field">
                <span>Name <span className="muted">(optional, first time only)</span></span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Sharma"
                />
              </label>

              {error && <div className="alert error">{error}</div>}

              <button className="btn primary full" disabled={busy} type="submit">
                {busy ? 'Sending…' : 'Send code'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h2 className="auth-title">Enter the code</h2>
            <p className="auth-sub">
              Sent to {phone}.{' '}
              <button type="button" className="link" onClick={() => { setStep('phone'); setCode(''); setError(''); setInfo(''); }}>
                Change
              </button>
            </p>
            <form onSubmit={submitCode} className="form">
              <label className="field">
                <span>6-digit code</span>
                <input
                  ref={codeRef}
                  type="tel"
                  inputMode="numeric"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="••••••"
                  maxLength={8}
                  style={{ letterSpacing: '0.4em', fontSize: 20, textAlign: 'center' }}
                  required
                />
              </label>

              {info && <div className="alert info">{info}</div>}
              {error && <div className="alert error">{error}</div>}

              <button className="btn primary full" disabled={busy} type="submit">
                {busy ? 'Verifying…' : 'Verify & continue'}
              </button>
            </form>
            <p className="auth-switch">
              Didn't get it?{' '}
              {resendIn > 0 ? (
                <span className="muted">Resend in {resendIn}s</span>
              ) : (
                <button type="button" className="link" onClick={() => sendCode()}>Resend code</button>
              )}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
