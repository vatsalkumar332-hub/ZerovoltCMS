import express from 'express';
import { db, makeId } from '../db.js';
import { requireAuth } from '../auth.js';
import { MODE, publicKeyId, createOrder, verifyCheckoutSignature, paymentsConfigured } from '../payments/provider.js';

const router = express.Router();
const round2 = (n) => Math.round(n * 100) / 100;

// GET /api/wallet  — balance + transaction ledger (most recent first)
router.get('/', requireAuth, (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const transactions = db
    .filter('transactions', (t) => t.userId === user.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ balance: user.walletBalance, transactions });
});

// POST /api/wallet/topup/order — create a Razorpay order for a wallet top-up.
router.post('/topup/order', requireAuth, async (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 10) return res.status(400).json({ error: 'Minimum top-up is ₹10.' });
  if (amount > 100000) return res.status(400).json({ error: 'Amount is too large.' });
  if (!paymentsConfigured()) return res.status(503).json({ error: 'Payments are not configured yet.' });
  try {
    const order = await createOrder(amount, { type: 'wallet_topup', userId: user.id });
    res.json({ orderId: order.id, amountPaise: order.amountPaise, mode: MODE, keyId: publicKeyId, amount, name: user.name, email: user.email });
  } catch (e) {
    res.status(e.code === 'PAYMENTS_DISABLED' ? 503 : 500).json({ error: e.message });
  }
});

// POST /api/wallet/topup/verify — verify the payment signature, then credit the wallet.
router.post('/topup/verify', requireAuth, (req, res) => {
  const user = db.find('users', (u) => u.id === req.userId);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, amount } = req.body || {};
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt < 10 || amt > 100000) return res.status(400).json({ error: 'Invalid amount.' });

  const ok = verifyCheckoutSignature({ orderId: razorpay_order_id, paymentId: razorpay_payment_id, signature: razorpay_signature });
  if (!ok) return res.status(400).json({ error: 'Payment verification failed.' });

  // Prevent double-credit for the same payment.
  if (razorpay_payment_id && db.find('transactions', (t) => t.razorpayPaymentId === razorpay_payment_id)) {
    return res.json({ balance: user.walletBalance, duplicate: true });
  }

  const newBalance = round2(user.walletBalance + amt);
  db.update('users', user.id, { walletBalance: newBalance });
  const txn = {
    id: makeId('txn'),
    userId: user.id,
    type: 'topup',
    amount: round2(amt),
    balanceAfter: newBalance,
    description: MODE === 'mock' ? 'Wallet top-up (test)' : 'Wallet top-up (Razorpay)',
    razorpayPaymentId: razorpay_payment_id || null,
    razorpayOrderId: razorpay_order_id || null,
    createdAt: new Date().toISOString(),
  };
  db.insert('transactions', txn);
  res.status(201).json({ balance: newBalance, transaction: txn });
});

export default router;
