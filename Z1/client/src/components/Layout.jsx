import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: '▦', end: true },
  { to: '/chargers', label: 'Chargers', icon: '⚡' },
  { to: '/scan', label: 'Scan', icon: '⛶' },
  { to: '/sessions', label: 'Sessions', icon: '❖' },
  { to: '/wallet', label: 'Wallet', icon: '₹' },
  { to: '/profile', label: 'Account', icon: '◍' },
];

// Bottom tab bar (mobile) — mirrors the reference app: Home / Sessions / Scan / Wallet / Account.
const TABS = [
  { to: '/', label: 'Home', icon: '⌂', end: true },
  { to: '/sessions', label: 'Sessions', icon: '❖' },
  { to: '/scan', label: 'Scan', icon: '⛶', center: true },
  { to: '/wallet', label: 'Wallet', icon: '₹' },
  { to: '/profile', label: 'Account', icon: '◍' },
];

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate('/login');
  }

  const initials = (user?.name || '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">⚡</span>
          <span className="brand-name">Zerovolt</span>
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              <span className="nav-icon">{item.icon}</span>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="mini-user">
            <div className="avatar">{initials}</div>
            <div className="mini-user-info">
              <div className="mini-user-name">{user?.name || user?.phone}</div>
              <div className="mini-user-email">{user?.phone || user?.email}</div>
            </div>
          </div>
          <button className="btn ghost full" onClick={handleLogout}>
            Log out
          </button>
        </div>
      </aside>

      <main className="content">
        <div className="content-inner">{children}</div>
      </main>

      {/* Mobile bottom tab bar */}
      <nav className="bottom-nav">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) => `tab ${isActive ? 'active' : ''} ${t.center ? 'center' : ''}`}
          >
            <span className="tab-ic">{t.icon}</span>
            <span className="tab-label">{t.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
