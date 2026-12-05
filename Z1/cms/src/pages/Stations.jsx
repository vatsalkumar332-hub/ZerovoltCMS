import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatCurrency, STATUS_LABELS, ocppUrl, copyText } from '../utils.js';
import Modal from '../components/Modal.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const CONNECTORS = ['CCS2', 'CHAdeMO', 'Type 2 AC'];
const STATUSES = ['available', 'busy', 'offline'];
const EMPTY = { name: '', address: '', connector: 'CCS2', powerKw: 60, pricePerKwh: 18, stalls: 2, status: 'available', ocppId: '' };

export default function Stations() {
  const { canManage } = useAuth();
  const [chargers, setChargers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // charger object or {} for new
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [qrStation, setQrStation] = useState(null);
  const [kioskStation, setKioskStation] = useState(null);
  const [kioskData, setKioskData] = useState(null);
  const [kioskBusy, setKioskBusy] = useState(false);
  const [kioskCopied, setKioskCopied] = useState(false);
  const [error, setError] = useState('');

  async function openKiosk(c) {
    setError('');
    setKioskStation(c);
    setKioskData(null);
    setKioskCopied(false);
    try {
      setKioskData(await api.kiosk(c.id));
    } catch (e) {
      setError(e.message);
      setKioskStation(null);
    }
  }
  async function rotateKiosk() {
    if (!kioskStation) return;
    setKioskBusy(true);
    try {
      setKioskData(await api.kioskRotate(kioskStation.id));
    } catch (e) {
      setError(e.message);
    }
    setKioskBusy(false);
  }

  async function load() {
    const { chargers } = await api.chargers();
    setChargers(chargers);
    setLoading(false);
  }
  useEffect(() => { load().catch(() => setLoading(false)); }, []);

  async function handleSave(form) {
    setError('');
    try {
      if (editing.id) await api.updateCharger(editing.id, form);
      else await api.createCharger(form);
      setEditing(null);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function toggleStatus(c) {
    const next = c.status === 'available' ? 'offline' : 'available';
    await api.updateCharger(c.id, { status: next });
    load();
  }

  async function doDelete() {
    setError('');
    try {
      await api.deleteCharger(confirmDelete.id);
      setConfirmDelete(null);
      load();
    } catch (e) {
      setError(e.message);
      setConfirmDelete(null);
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Stations</h1>
          <p className="muted">{chargers.length} charging stations • changes go live to drivers instantly</p>
        </div>
        {canManage && <button className="btn primary" onClick={() => { setError(''); setEditing({ ...EMPTY }); }}>+ Add station</button>}
      </header>

      {error && <div className="alert error">{error}</div>}

      <div className="card no-pad">
        {loading ? (
          <div className="pad"><div className="spinner" /></div>
        ) : chargers.length === 0 ? (
          <div className="pad muted">No stations yet. {canManage ? 'Click “Add station” to create your first one.' : 'Ask an Owner or Manager to add stations.'}</div>
        ) : (
          <table className="table">
            <thead>
              <tr><th>Station</th><th>Connector</th><th>Power</th><th>Price</th><th>Stalls</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {chargers.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div className="cell-title">{c.name}</div>
                    <div className="muted small">{c.address}</div>
                    {c.ocppId
                      ? <div className="muted small">OCPP ID: <code>{c.ocppId}</code></div>
                      : <div className="muted small" style={{ color: 'var(--amber)' }}>No OCPP ID — set one to connect a charger</div>}
                  </td>
                  <td>{c.connector}</td>
                  <td>{c.powerKw} kW</td>
                  <td>{formatCurrency(c.pricePerKwh)}/kWh</td>
                  <td>{c.stalls}</td>
                  <td>
                    <span className={`status-pill ${c.status}`}>
                      <span className={`status-dot ${c.status}`} />{STATUS_LABELS[c.status]}
                    </span>
                  </td>
                  <td className="row-actions">
                    {canManage && (
                      <button className="link" onClick={() => toggleStatus(c)} title="Toggle availability">
                        {c.status === 'offline' ? 'Bring online' : 'Take offline'}
                      </button>
                    )}
                    <button className="link" onClick={() => setQrStation(c)}>QR</button>
                    {canManage && <button className="link" onClick={() => openKiosk(c)}>Kiosk</button>}
                    {canManage && <button className="link" onClick={() => { setError(''); setEditing(c); }}>Edit</button>}
                    {canManage && <button className="link danger" onClick={() => setConfirmDelete(c)}>Delete</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <StationForm
          initial={editing}
          isNew={!editing.id}
          error={error}
          onCancel={() => setEditing(null)}
          onSave={handleSave}
        />
      )}

      {qrStation && (
        <QrModal station={qrStation} canManage={canManage} onClose={() => setQrStation(null)} />
      )}

      {kioskStation && (
        <Modal title={`Kiosk — ${kioskStation.name}`} onClose={() => setKioskStation(null)} wide>
          {!kioskData ? (
            <div className="pad"><div className="spinner" /></div>
          ) : (
            <>
              <p className="muted small">
                Open this on the tablet fixed to the charger, in a locked-down kiosk browser (Fully Kiosk, or an Android TWA).
                The customer pays by scanning an on-screen UPI QR — no app or phone setup on their side. Charging auto-starts on
                payment and refunds any unused balance.
              </p>
              <div className="qr-grid">
                <div className="qr-card" style={{ maxWidth: 260 }}>
                  <div className="qr-card-title">Scan to open on the tablet</div>
                  <img src={kioskData.provisionQr} alt="Kiosk provisioning QR" />
                </div>
              </div>
              <label className="field">
                <span>Kiosk URL</span>
                <div className="ocpp-url-box">
                  <code>{kioskData.url}</code>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={async () => { const ok = await copyText(kioskData.url); setKioskCopied(ok); setTimeout(() => setKioskCopied(false), 1500); }}
                  >
                    {kioskCopied ? '✓ Copied' : 'Copy'}
                  </button>
                </div>
              </label>
              <p className="muted small">
                Keep this URL private — anyone with it can operate this charger's kiosk. Rotating the token disables the old URL immediately.
              </p>
              <div className="modal-actions">
                <button className="btn ghost" onClick={rotateKiosk} disabled={kioskBusy}>{kioskBusy ? 'Rotating…' : 'Rotate token'}</button>
                <a className="btn primary" href={kioskData.url} target="_blank" rel="noreferrer">Open kiosk ↗</a>
              </div>
            </>
          )}
        </Modal>
      )}

      {confirmDelete && (
        <Modal title="Delete station" onClose={() => setConfirmDelete(null)}>
          <p>Delete <strong>{confirmDelete.name}</strong>? Drivers will no longer see it. This can't be undone.</p>
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => setConfirmDelete(null)}>Cancel</button>
            <button className="btn danger" onClick={doDelete}>Delete station</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// Per-connector QR manager: a direct-pay Razorpay UPI QR to paste on each gun,
// plus the scan-to-pay-page QR as a fallback.
function QrModal({ station, canManage, onClose }) {
  const connectors = station.connectors && station.connectors.length
    ? station.connectors
    : [{ connectorId: 1, type: station.connector }];
  const [qrs, setQrs] = useState([]); // existing UPI QRs for this station
  const [loading, setLoading] = useState(true);
  const [busyConn, setBusyConn] = useState(null);
  const [error, setError] = useState('');

  async function load() {
    try {
      const { qrCodes } = await api.upiQrs(station.id);
      setQrs(qrCodes);
    } catch {
      /* listing is best-effort */
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load().catch(() => setLoading(false)); /* eslint-disable-next-line */ }, []);

  async function generate(connectorId, force = false) {
    setError('');
    setBusyConn(connectorId);
    try {
      await api.generateUpiQr(station.id, connectorId, force);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyConn(null);
    }
  }

  const qrFor = (cid) => qrs.find((q) => q.connectorId === cid);
  const imgSrc = (q) => q.imageUrl || `/api/qr/${q.id}/image.png`;

  return (
    <Modal title={`Payment QR codes — ${station.name}`} onClose={onClose} wide>
      <p className="muted small">
        <strong>Direct UPI QR</strong> — generate one per connector, print it, and stick it on that gun.
        Customers pay it with any UPI app; charging starts on that connector automatically and any unused
        amount is refunded. (Requires Razorpay with QR Codes enabled.)
      </p>
      {error && <div className="alert error">{error}</div>}
      {loading ? (
        <div className="spinner" />
      ) : (
        <div className="qr-grid">
          {connectors.map((c) => {
            const q = qrFor(c.connectorId);
            return (
              <div key={c.connectorId} className="qr-card">
                <div className="qr-card-title">Gun #{c.connectorId} <span className="muted">· {c.type}</span></div>
                {q ? (
                  <>
                    <img src={imgSrc(q)} alt={`UPI QR connector ${c.connectorId}`} />
                    {q.mode === 'mock' && <div className="muted small">Demo QR (Razorpay not live yet)</div>}
                    <div className="qr-actions">
                      <a className="btn ghost small" href={imgSrc(q)} target="_blank" rel="noopener" download={`zerovolt-upi-${station.id}-gun${c.connectorId}.png`}>Download / Print</a>
                      {canManage && (
                        <button className="btn ghost small" disabled={busyConn === c.connectorId} onClick={() => generate(c.connectorId, true)} title="Replace this QR (e.g. after switching Razorpay to live)">
                          {busyConn === c.connectorId ? '…' : 'Regenerate'}
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="qr-empty">
                    <p className="muted small">No UPI QR yet.</p>
                    {canManage ? (
                      <button className="btn primary small" disabled={busyConn === c.connectorId} onClick={() => generate(c.connectorId)}>
                        {busyConn === c.connectorId ? 'Generating…' : 'Generate UPI QR'}
                      </button>
                    ) : (
                      <p className="muted small">Ask a Manager to generate it.</p>
                    )}
                  </div>
                )}
                <a className="link small" href={`/api/pay/qr/${station.id}?connector=${c.connectorId}`} target="_blank" rel="noopener">or scan-to-pay-page QR</a>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

function StationForm({ initial, isNew, error, onCancel, onSave }) {
  const [form, setForm] = useState({
    name: initial.name || '',
    address: initial.address || '',
    connector: initial.connector || 'CCS2',
    powerKw: initial.powerKw ?? 60,
    pricePerKwh: initial.pricePerKwh ?? 18,
    stalls: initial.stalls ?? 2,
    status: initial.status || 'available',
    ocppId: initial.ocppId || '',
    connectors:
      initial.connectors && initial.connectors.length
        ? initial.connectors.map((c) => ({ connectorId: c.connectorId, type: c.type, powerKw: c.powerKw }))
        : [{ connectorId: 1, type: initial.connector || 'CCS2', powerKw: initial.powerKw ?? 60 }],
  });
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  function update(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }
  function updConn(i, field) {
    return (e) => setForm((f) => { const cs = [...f.connectors]; cs[i] = { ...cs[i], [field]: e.target.value }; return { ...f, connectors: cs }; });
  }
  function addConn() {
    setForm((f) => ({ ...f, connectors: [...f.connectors, { connectorId: f.connectors.length + 1, type: 'CCS2', powerKw: 60 }] }));
  }
  function rmConn(i) {
    setForm((f) => ({ ...f, connectors: f.connectors.filter((_, x) => x !== i).map((c, x) => ({ ...c, connectorId: x + 1 })) }));
  }

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    await onSave({
      ...form,
      powerKw: Number(form.powerKw),
      pricePerKwh: Number(form.pricePerKwh),
      stalls: Number(form.stalls),
    });
    setBusy(false);
  }

  return (
    <Modal title={isNew ? 'Add station' : 'Edit station'} onClose={onCancel} wide>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>Station name</span>
          <input value={form.name} onChange={update('name')} placeholder="Zerovolt Hub — MG Road" required />
        </label>
        <label className="field">
          <span>Address</span>
          <input value={form.address} onChange={update('address')} placeholder="12 MG Road, Bengaluru" required />
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Connector</span>
            <select value={form.connector} onChange={update('connector')}>
              {CONNECTORS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Status</span>
            <select value={form.status} onChange={update('status')}>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
            </select>
          </label>
        </div>
        <div className="grid-3">
          <label className="field">
            <span>Power (kW)</span>
            <input type="number" min="1" value={form.powerKw} onChange={update('powerKw')} required />
          </label>
          <label className="field">
            <span>Price (₹/kWh)</span>
            <input type="number" min="0" step="0.5" value={form.pricePerKwh} onChange={update('pricePerKwh')} required />
          </label>
          <label className="field">
            <span>Stalls</span>
            <input type="number" min="1" value={form.stalls} onChange={update('stalls')} required />
          </label>
        </div>

        <div className="card-head" style={{ margin: '4px 0 0' }}>
          <h3>Connectors (guns)</h3>
          <button type="button" className="link" onClick={addConn}>+ Add connector</button>
        </div>
        {form.connectors.map((c, i) => (
          <div key={i} className="grid-3" style={{ alignItems: 'end' }}>
            <label className="field"><span>Connector #{c.connectorId}</span>
              <select value={c.type} onChange={updConn(i, 'type')}>{CONNECTORS.map((t) => <option key={t}>{t}</option>)}</select>
            </label>
            <label className="field"><span>Power (kW)</span>
              <input type="number" min="1" value={c.powerKw} onChange={updConn(i, 'powerKw')} />
            </label>
            <div className="field">
              {form.connectors.length > 1 && <button type="button" className="link danger" onClick={() => rmConn(i)}>Remove</button>}
            </div>
          </div>
        ))}

        <div className="card-head" style={{ margin: '4px 0 0' }}><h3>OCPP connection</h3></div>
        <label className="field">
          <span>OCPP charger ID</span>
          <input value={form.ocppId} onChange={update('ocppId')} placeholder="e.g. ZV-MGROAD-01 (set this same ID in the charger)" />
        </label>
        <div className="field">
          <span>Connection URL — paste into your charger's Central System / OCPP setting</span>
          <div className="ocpp-url-box">
            <code>{ocppUrl(form.ocppId)}</code>
            <button type="button" className="btn ghost" onClick={async () => { const ok = await copyText(ocppUrl(form.ocppId)); setCopied(ok); setTimeout(() => setCopied(false), 1500); }}>
              {copied ? '✓ Copied' : 'Copy'}
            </button>
          </div>
          <p className="muted small">Use OCPP 1.6J (JSON) and subprotocol <code>ocpp1.6</code>. When the charger connects with this ID it links to this station automatically.</p>
        </div>

        {error && <div className="alert error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? 'Saving…' : isNew ? 'Create station' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
