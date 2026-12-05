import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: '▦', end: true },
  { to: '/stations', label: 'Stations', icon: '⚡' },
  { to: '/live', label: 'Live Chargers', icon: '📡' },
  { to: '/sessions', label: 'Sessions', icon: '⏱' },
  { to: '/support', label: 'Support', icon: '🎧' },
  { to: '/customers', label: 'Customers & UPI', icon: '₹' },
  { to: '/users', label: 'Drivers', icon: '◍' },
  { to: '/transactions', label: 'Transactions', icon: '❖' },
  { to: '/team', label: 'Team', icon: '⛭' },
];

export default function Layout({ children }) {
  const { admin, logout, role } = useAuth();
  const navigate = useNavigate();

  function handleLogout() {
    logout();
    navigate('/login');
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">⚡</span>
          <div>
            <div className="brand-name">Zerovolt</div>
            <div className="brand-sub">Operator Console</div>
          </div>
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
            <div className="avatar">OP</div>
            <div className="mini-user-info">
              <div className="mini-user-name">{admin?.name}</div>
              <div className="mini-user-email" style={{ textTransform: 'capitalize' }}>{role} · {admin?.email}</div>
            </div>
          </div>
          <button className="btn ghost full" onClick={handleLogout}>Log out</button>
        </div>
      </aside>
      <main className="content">
        <div className="content-inner">{children}</div>
      </main>
    </div>
  );
}
