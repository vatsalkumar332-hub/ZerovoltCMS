import { useEffect, useState, useCallback } from 'react';
import { api } from '../api.js';
import { formatDateTime, ocppUrl, ocppBaseUrl, copyText } from '../utils.js';
import { useAuth } from '../context/AuthContext.jsx';

const TILES = [
  { key: 'energyWh', label: 'Energy', unit: 'kWh', fmt: (v) => (v != null ? (v / 1000).toFixed(2) : '—') },
  { key: 'powerW', label: 'Power', unit: 'kW', fmt: (v) => (v != null ? (v / 1000).toFixed(1) : '—') },
  { key: 'voltageV', label: 'Voltage', unit: 'V', fmt: (v) => (v != null ? v.toFixed(0) : '—') },
  { key: 'currentA', label: 'Current', unit: 'A', fmt: (v) => (v != null ? v.toFixed(1) : '—') },
  { key: 'temperatureC', label: 'Temp', unit: '°C', fmt: (v) => (v != null ? v.toFixed(0) : '—') },
  { key: 'soc', label: 'Battery SoC', unit: '%', fmt: (v) => (v != null ? v.toFixed(0) : '—') },
];
const TABS = ['Overview', 'Sessions', 'Faults', 'Firmware', 'Comm logs'];

export default function LiveChargers() {
  const { canManage } = useAuth();
  const [chargePoints, setChargePoints] = useState([]);
  const [stations, setStations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [profile, setProfile] = useState(null);
  const [telemetry, setTelemetry] = useState([]);
  const [logs, setLogs] = useState([]);
  const [tab, setTab] = useState('Overview');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');

  const loadList = useCallback(async () => {
    const [{ chargePoints }, { chargers }] = await Promise.all([api.ocppChargePoints(), api.chargers()]);
    setChargePoints(chargePoints);
    setStations(chargers);
    setLoading(false);
    setSelectedId((cur) => cur || (chargePoints[0] && chargePoints[0].id) || null);
  }, []);

  const loadDetail = useCallback(async (id) => {
    if (!id) return;
    const [prof, tel, lg] = await Promise.all([
      api.ocppProfile(id),
      api.ocppTelemetry(id, 40),
      api.ocppLogs(id, 120),
    ]);
    setProfile(prof);
    setTelemetry(tel.telemetry);
    setLogs(lg.logs);
  }, []);

  useEffect(() => {
    loadList().catch(() => setLoading(false));
    const t = setInterval(() => loadList().catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) return;
    loadDetail(selectedId).catch(() => {});
    const t = setInterval(() => loadDetail(selectedId).catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [selectedId, loadDetail]);

  async function act(fn, label) {
    setMsg('');
    try { await fn(); setMsg(`✓ ${label} sent`); loadDetail(selectedId); }
    catch (e) { setMsg(`✗ ${label}: ${e.message}`); }
  }
  async function link(chargerId) {
    await api.ocppLink(selectedId, chargerId || null);
    loadList(); loadDetail(selectedId);
  }
  async function downloadReport() {
    try {
      const blob = await api.ocppReportBlob(selectedId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `zerovolt-charger-report-${selectedId}.html`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } catch (e) { setMsg(`✗ ${e.message}`); }
  }

  const detail = profile?.chargePoint;
  const online = chargePoints.filter((c) => c.online).length;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Live Chargers</h1>
          <p className="muted">OCPP 1.6J · {online}/{chargePoints.length} online · refreshes live</p>
        </div>
        <span className="live-pill"><span className="pulse-dot" /> Live</span>
      </header>

      {loading ? (
        <div className="card"><div className="spinner" /></div>
      ) : chargePoints.length === 0 ? (
        <div className="card">
          <h3 style={{ marginBottom: 6 }}>No chargers connected yet</h3>
          <p className="muted">Configure your OCPP 1.6J charger's Central System URL to point here, then it will appear with a live profile. Use this endpoint (replace <code>&lt;id&gt;</code> with the OCPP ID you set on the station):</p>
          <div className="ocpp-url-box" style={{ marginTop: 12 }}>
            <code>{ocppBaseUrl()}/&lt;id&gt;</code>
            <button className="btn ghost" onClick={async () => setMsg((await copyText(`${ocppBaseUrl()}/`)) ? '✓ Base URL copied' : '')}>Copy base</button>
          </div>
          <p className="muted small" style={{ marginTop: 10 }}>
            Subprotocol <code>ocpp1.6</code> (JSON). Tip: open <b>Stations</b>, edit a station, set its <b>OCPP charger ID</b>, and copy the full URL from there — the charger auto-links to that station on connect.
          </p>
          {msg && <div className="control-msg">{msg}</div>}
        </div>
      ) : (
        <div className="ocpp-layout">
          <div className="ocpp-list">
            {chargePoints.map((cp) => (
              <button key={cp.id} className={`ocpp-cp ${cp.id === selectedId ? 'active' : ''}`}
                onClick={() => { setSelectedId(cp.id); setTab('Overview'); }}>
                <div className="ocpp-cp-top">
                  <span className={`conn-dot ${cp.online ? 'on' : 'off'}`} />
                  <span className="ocpp-cp-id">{cp.id}</span>
                </div>
                <div className="muted small">{cp.model || 'Unknown model'} · {cp.stationName || 'Unlinked'}</div>
                <div className="ocpp-cp-latest">
                  {cp.latest?.powerW != null ? `${(cp.latest.powerW / 1000).toFixed(1)} kW` : 'idle'}
                  {cp.activeTransactionId ? <span className="badge live">charging</span> : null}
                </div>
              </button>
            ))}
          </div>

          {detail && profile && (
            <div className="ocpp-detail">
              <div className="card">
                <div className="detail-head">
                  <div>
                    <h2>{detail.id}</h2>
                    <p className="muted small">
                      {detail.vendor} {detail.model} · fw {detail.firmwareVersion || '—'} ·
                      {detail.online ? ' online' : ' offline'} · last seen {formatDateTime(detail.lastHeartbeatAt)}
                    </p>
                    <div className="ocpp-url-box" style={{ marginTop: 8, maxWidth: 460 }}>
                      <code>{ocppUrl(detail.id)}</code>
                      <button className="btn ghost" onClick={async () => { const ok = await copyText(ocppUrl(detail.id)); setMsg(ok ? '✓ OCPP URL copied' : ''); setTimeout(() => setMsg(''), 1500); }}>Copy</button>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button className="btn ghost" onClick={downloadReport}>⬇ Report</button>
                    <span className={`status-pill ${detail.online ? 'available' : 'offline'}`}>
                      <span className={`conn-dot ${detail.online ? 'on' : 'off'}`} />
                      {detail.online ? 'Online' : 'Offline'}
                    </span>
                  </div>
                </div>

                <div className="link-row">
                  <span className="muted small">Mapped station</span>
                  <select value={detail.chargerId || ''} disabled={!canManage} onChange={(e) => link(e.target.value)}>
                    <option value="">— not linked —</option>
                    {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>

                {/* profile stat tiles */}
                <div className="tele-grid" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
                  <div className="tele-tile"><span className="tele-label">Total sessions</span><span className="tele-value">{profile.stats.totalSessions}</span></div>
                  <div className="tele-tile"><span className="tele-label">Energy delivered</span><span className="tele-value">{profile.stats.totalEnergyKwh}<span className="tele-unit">kWh</span></span></div>
                  <div className="tele-tile"><span className="tele-label">Faults</span><span className="tele-value">{profile.stats.faultCount}</span></div>
                </div>

                {/* tabs */}
                <div className="tabs inline" style={{ marginTop: 16 }}>
                  {TABS.map((t) => (
                    <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>{t}</button>
                  ))}
                </div>

                {tab === 'Overview' && (
                  <div style={{ marginTop: 14 }}>
                    <div className="tele-grid">
                      {TILES.map((t) => (
                        <div key={t.key} className="tele-tile">
                          <span className="tele-label">{t.label}</span>
                          <span className="tele-value">{t.fmt(detail.latest?.[t.key])}<span className="tele-unit">{t.unit}</span></span>
                        </div>
                      ))}
                    </div>
                    {detail.connectors && Object.keys(detail.connectors).length > 0 && (
                      <div className="connectors">
                        {Object.entries(detail.connectors).map(([cid, c]) => (
                          <div key={cid} className="connector-chip">
                            <strong>#{cid}</strong> {c.status}
                            {c.errorCode && c.errorCode !== 'NoError' && <span className="fault">⚠ {c.errorCode}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                    {!canManage ? (
                      <div className="control-msg muted" style={{ marginTop: 16 }}>Viewer access — remote control is disabled.</div>
                    ) : (
                      <div className="control-bar">
                        <button className="btn ghost" disabled={!detail.online} onClick={() => act(() => api.ocppTrigger(detail.id, 'MeterValues', 1), 'Trigger MeterValues')}>⟳ Request telemetry</button>
                        <button className="btn ghost" disabled={!detail.online || !detail.activeTransactionId} onClick={() => act(() => api.ocppRemoteStop(detail.id, detail.activeTransactionId), 'Remote stop')}>■ Stop session</button>
                        <button className="btn ghost" disabled={!detail.online} onClick={() => act(() => api.ocppAvailability(detail.id, 0, 'Inoperative'), 'Take offline')}>Take offline</button>
                        <button className="btn ghost" disabled={!detail.online} onClick={() => act(() => api.ocppAvailability(detail.id, 0, 'Operative'), 'Bring online')}>Bring online</button>
                        <button className="btn ghost" disabled={!detail.online} onClick={() => act(() => api.ocppUnlock(detail.id, 1), 'Unlock connector 1')}>🔓 Unlock #1</button>
                        <button className="btn ghost" disabled={!detail.online} onClick={() => act(() => api.ocppGetConfig(detail.id), 'Get configuration')}>⚙ Get config</button>
                        <button className="btn ghost" disabled={!detail.online} onClick={() => act(() => api.ocppClearProfile(detail.id), 'Clear charging profile')}>Clear profile</button>
                        <button className="btn danger" disabled={!detail.online} onClick={() => act(() => api.ocppReset(detail.id, 'Soft'), 'Reset')}>⟲ Reset</button>
                      </div>
                    )}
                    {msg && <div className="control-msg">{msg}</div>}
                  </div>
                )}

                {tab === 'Sessions' && (
                  <ProfileTable
                    empty="No sessions yet."
                    head={['Txn', 'Who', 'Energy', 'Started', 'Ended', 'Status']}
                    rows={profile.sessions.map((s) => [s.id, s.who, `${s.energyKwh} kWh`, formatDateTime(s.startedAt), formatDateTime(s.stoppedAt), <span className={`badge ${s.status === 'completed' ? 'type-charge' : 'live'}`}>{s.status}</span>])}
                  />
                )}
                {tab === 'Faults' && (
                  <ProfileTable
                    empty="No faults recorded — healthy."
                    head={['When', 'Connector', 'Status', 'Error', 'Info']}
                    rows={profile.faults.map((f) => [formatDateTime(f.at), `#${f.connectorId}`, f.status, <span className="fault">{f.errorCode}</span>, f.info || '—'])}
                  />
                )}
                {tab === 'Firmware' && (
                  <ProfileTable
                    empty="No firmware changes recorded."
                    head={['Version', 'Reported']}
                    rows={(profile.firmware || []).map((f) => [f.version, formatDateTime(f.at)])}
                  />
                )}
                {tab === 'Comm logs' && (
                  <div className="table-scroll" style={{ marginTop: 12 }}>
                    <table className="table logtable">
                      <thead><tr><th>Time</th><th>Dir</th><th>Type</th><th>Action</th><th>Payload</th></tr></thead>
                      <tbody>
                        {logs.length === 0 ? <tr><td colSpan={5} className="muted">No messages yet.</td></tr> :
                          logs.map((l) => (
                            <tr key={l.id}>
                              <td className="muted">{formatDateTime(l.at)}</td>
                              <td><span className={`badge ${l.direction === 'in' ? 'type-topup' : 'type-charge'}`}>{l.direction === 'in' ? '▼ in' : '▲ out'}</span></td>
                              <td>{l.messageType}</td>
                              <td>{l.action || '—'}</td>
                              <td className="logbody">{l.body}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ProfileTable({ head, rows, empty }) {
  return (
    <div className="table-scroll" style={{ marginTop: 12 }}>
      <table className="table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={head.length} className="muted">{empty}</td></tr> :
            rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
