import { useState } from 'react';
import { api } from '../api.js';
import { formatCurrency } from '../utils.js';

const PRESETS = [200, 500, 1000, 2000];

export default function TopUpModal({ onClose, onSuccess }) {
  const [amount, setAmount] = useState(500);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleTopUp() {
    const value = Number(amount);
    if (!value || value < 10) {
      setError('Minimum top-up is ₹10.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const order = await api.topupOrder(value); // creates a Razorpay order (or mock)
      if (order.mode === 'mock') {
        // Development mode: no real gateway — complete via the verify endpoint.
        const { balance } = await api.topupVerify({
          amount: value,
          razorpay_order_id: order.orderId,
          razorpay_payment_id: `mock_${order.orderId}`,
          razorpay_signature: 'mock',
        });
        onSuccess(balance);
        onClose();
        return;
      }
      if (!window.Razorpay) {
        setError('Payment gateway failed to load. Check your connection and retry.');
        setBusy(false);
        return;
      }
      const rz = new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amountPaise,
        currency: 'INR',
        name: 'Zerovolt',
        description: 'Wallet top-up',
        prefill: { name: order.name, email: order.email },
        theme: { color: '#16a34a' },
        handler: async (resp) => {
          try {
            const { balance } = await api.topupVerify({ amount: value, ...resp });
            onSuccess(balance);
            onClose();
          } catch (e) {
            setError(e.message);
            setBusy(false);
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.open();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Top up wallet</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="preset-grid">
          {PRESETS.map((p) => (
            <button
              key={p}
              className={`preset ${Number(amount) === p ? 'active' : ''}`}
              onClick={() => setAmount(p)}
              type="button"
            >
              {formatCurrency(p)}
            </button>
          ))}
        </div>

        <label className="field">
          <span>Or enter an amount</span>
          <input
            type="number"
            min="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>

        {error && <div className="alert error">{error}</div>}

        <p className="muted small">
          Secured by Razorpay — UPI, cards, net banking & wallets.
        </p>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose} type="button">Cancel</button>
          <button className="btn primary" onClick={handleTopUp} disabled={busy} type="button">
            {busy ? 'Adding…' : `Add ${formatCurrency(Number(amount) || 0)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
