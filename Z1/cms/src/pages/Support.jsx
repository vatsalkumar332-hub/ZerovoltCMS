import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { formatDateTime } from '../utils.js';
import Modal from '../components/Modal.jsx';

const STATUS_FILTERS = [
  { key: '', label: 'All' },
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'resolved', label: 'Resolved' },
];

const TYPE_LABEL = { fault: 'Charger fault', failed_session: 'Failed session', manual: 'Manual' };
const SEV_CLASS = { critical: 'offline', warning: 'busy', info: 'available' };

export default function Support() {
  const [tickets, setTickets] = useState([]);
  const [counts, setCounts] = useState({ total: 0, open: 0, in_progress: 0, resolved: 0 });
  const [alerts, setAlerts] = useState([]);
  const [unread, setUnread] = useState(0);
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    const [tk, al] = await Promise.all([api.tickets(filter || undefined), api.alerts()]);
    setTickets(tk.tickets);
    setCounts(tk.counts);
    setAlerts(al.alerts);
    setUnread(al.unread);
    setLoading(false);
  }

  useEffect(() => {
    setLoading(true);
    load().catch(() => setLoading(false));
    const id = setInterval(() => load().catch(() => {}), 6000); // live refresh
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function markRead() {
    await api.markAlertsRead().catch(() => {});
    load().catch(() => {});
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Customer Support</h1>
          <p className="muted">Auto-generated tickets and operator alerts • faults and failed sessions raise a ticket instantly</p>
        </div>
        <span className="live-pill"><span className="pulse-dot" /> Live</span>
      </header>

      <div className="stat-grid">
        <div className="mini-stat"><div className="mini-stat-value">{counts.open}</div><div className="mini-stat-label">Open tickets</div></div>
        <div className="mini-stat"><div className="mini-stat-value">{counts.in_progress}</div><div className="mini-stat-label">In progress</div></div>
        <div className="mini-stat"><div className="mini-stat-value">{counts.resolved}</div><div className="mini-stat-label">Resolved</div></div>
        <div className="mini-stat"><div className="mini-stat-value">{unread}</div><div className="mini-stat-label">Unread alerts</div></div>
      </div>

      <div className="grid-3-2">
        <div className="card">
          <div className="card-head">
            <h3>Tickets</h3>
            <div className="seg-tabs">
              {STATUS_FILTERS.map((f) => (
                <button key={f.key} className={`seg-tab ${filter === f.key ? 'active' : ''}`} onClick={() => setFilter(f.key)}>{f.label}</button>
              ))}
            </div>
          </div>
          {loading ? (
            <div className="spinner" />
          ) : tickets.length === 0 ? (
            <p className="muted">No tickets{filter ? ` in "${filter.replace('_', ' ')}"` : ''}. Faults and failed sessions will appear here automatically.</p>
          ) : (
            <table className="table">
              <thead>
                <tr><th>Ref</th><th>Issue</th><th>Customer</th><th>Priority</th><th>Status</th><th>Raised</th></tr>
              </thead>
              <tbody>
                {tickets.map((tk) => (
                  <tr key={tk.id} className="clickable" onClick={() => setActive(tk)}>
                    <td className="mono">{tk.ref}</td>
                    <td>
                      <div>{tk.title}</div>
                      <div className="muted small">{TYPE_LABEL[tk.type] || tk.type}{tk.stationName ? ` · ${tk.stationName}` : ''}</div>
                    </td>
                    <td>{tk.customer ? `${tk.customer.name || '—'} ${tk.customer.phone || ''}`.trim() : '—'}</td>
                    <td><span className={`badge ${tk.priority === 'high' ? 'danger' : tk.priority === 'low' ? '' : 'live'}`}>{tk.priority}</span></td>
                    <td><span className={`badge ${tk.status === 'resolved' ? 'ok' : tk.status === 'in_progress' ? 'live' : 'danger'}`}>{tk.status.replace('_', ' ')}</span></td>
                    <td className="muted">{formatDateTime(tk.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <div className="card-head">
            <h3>Operator alerts</h3>
            {unread > 0 && <button className="btn ghost small" onClick={markRead}>Mark all read</button>}
          </div>
          {alerts.length === 0 ? (
            <p className="muted">No alerts. You'll be notified here (and by email, if SMTP is configured) on any fault, failed session, or abnormal activity.</p>
          ) : (
            <div className="alert-feed">
              {alerts.slice(0, 40).map((a) => (
                <div key={a.id} className={`alert-item ${a.read ? '' : 'unread'}`}>
                  <span className={`status-dot ${SEV_CLASS[a.severity] || 'available'}`} />
                  <div className="alert-body">
                    <div className="alert-title">{a.title}</div>
                    <div className="muted small">{a.detail}</div>
                    <div className="muted small">{formatDateTime(a.at)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {active && <TicketModal ticket={active} onClose={() => setActive(null)} onSaved={() => { setActive(null); load().catch(() => {}); }} />}
    </div>
  );
}

function TicketModal({ ticket, onClose, onSaved }) {
  const [status, setStatus] = useState(ticket.status);
  const [assignee, setAssignee] = useState(ticket.assignee || '');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  async function save() {
    setSaving(true);
    setErr('');
    try {
      await api.updateTicket(ticket.id, { status, assignee, note: note.trim() || undefined });
      onSaved();
    } catch (e) {
      setErr(e.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`Ticket ${ticket.ref}`} onClose={onClose} wide>
      <div className="modal-body">
        <h3 style={{ marginTop: 0 }}>{ticket.title}</h3>
        <p className="muted">{ticket.detail}</p>
        <div className="detail-grid">
          <div><span className="muted small">Type</span><div>{TYPE_LABEL[ticket.type] || ticket.type}</div></div>
          <div><span className="muted small">Station</span><div>{ticket.stationName || '—'}</div></div>
          <div><span className="muted small">Charger / connector</span><div>{ticket.cpId || '—'}{ticket.connectorId != null ? ` · #${ticket.connectorId}` : ''}</div></div>
          <div><span className="muted small">Customer</span><div>{ticket.customer ? `${ticket.customer.name || '—'} ${ticket.customer.phone || ''}` : '—'}</div></div>
          <div><span className="muted small">Raised</span><div>{formatDateTime(ticket.createdAt)}</div></div>
        </div>

        {ticket.notes && ticket.notes.length > 0 && (
          <div className="notes">
            <span className="muted small">Notes</span>
            {ticket.notes.map((n, i) => (
              <div key={i} className="note-item"><strong>{n.by}</strong> <span className="muted small">{formatDateTime(n.at)}</span><div>{n.text}</div></div>
            ))}
          </div>
        )}

        <label>Status</label>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="resolved">Resolved</option>
        </select>

        <label>Assignee</label>
        <input value={assignee} onChange={(e) => setAssignee(e.target.value)} placeholder="Who's handling this?" />

        <label>Add a note</label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} placeholder="Update, resolution steps, customer contact…" />

        {err && <div className="form-err">{err}</div>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Modal>
  );
}
