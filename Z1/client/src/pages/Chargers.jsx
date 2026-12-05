import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { formatCurrency, STATUS_LABELS } from '../utils.js';
import BackBar from '../components/BackBar.jsx';

export default function Chargers() {
  const [chargers, setChargers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    api
      .chargers()
      .then((d) => setChargers(d.chargers))
      .finally(() => setLoading(false));
  }, []);

  const connectors = useMemo(
    () => ['all', ...Array.from(new Set(chargers.map((c) => c.connector)))],
    [chargers]
  );

  const visible = chargers.filter((c) => {
    const matchesQuery =
      !query ||
      c.name.toLowerCase().includes(query.toLowerCase()) ||
      c.address.toLowerCase().includes(query.toLowerCase());
    const matchesFilter = filter === 'all' || c.connector === filter;
    return matchesQuery && matchesFilter;
  });

  return (
    <div className="page">
      <BackBar />
      <header className="page-head">
        <div>
          <h1>Charging stations</h1>
          <p className="muted">{chargers.length} stations on the Zerovolt network</p>
        </div>
      </header>

      <div className="toolbar">
        <input
          className="search"
          placeholder="Search by name or area…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="filter-chips">
          {connectors.map((c) => (
            <button
              key={c}
              className={`filter-chip ${filter === c ? 'active' : ''}`}
              onClick={() => setFilter(c)}
            >
              {c === 'all' ? 'All connectors' : c}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="charger-grid">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card skeleton-card" />
          ))}
        </div>
      ) : chargers.length === 0 ? (
        <div className="empty">No charging stations are available yet. Please check back soon.</div>
      ) : visible.length === 0 ? (
        <div className="empty">No chargers match your search.</div>
      ) : (
        <div className="charger-grid">
          {visible.map((c) => (
            <Link key={c.id} to={`/chargers/${c.id}`} className="card charger-card">
              <div className="charger-card-head">
                <span className={`status-pill ${c.status}`}>
                  <span className={`status-dot ${c.status}`} />
                  {STATUS_LABELS[c.status]}
                </span>
                <span className="power-badge">{c.powerKw} kW</span>
              </div>
              <h3 className="charger-name">{c.name}</h3>
              <p className="muted small">{c.address}</p>
              <div className="charger-meta">
                <span>🔌 {c.connector}</span>
                <span>▮ {c.stalls} stalls</span>
              </div>
              <div className="charger-card-foot">
                <span className="price">{formatCurrency(c.pricePerKwh)}<span className="per">/kWh</span></span>
                <span className="link">Details →</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
