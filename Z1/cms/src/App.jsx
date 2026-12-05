import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Stations from './pages/Stations.jsx';
import Users from './pages/Users.jsx';
import Sessions from './pages/Sessions.jsx';
import Transactions from './pages/Transactions.jsx';
import LiveChargers from './pages/LiveChargers.jsx';
import Customers from './pages/Customers.jsx';
import Support from './pages/Support.jsx';
import Team from './pages/Team.jsx';

function Protected({ children }) {
  const { admin, loading } = useAuth();
  if (loading) return <div className="center-screen"><div className="spinner" /></div>;
  if (!admin) return <Navigate to="/login" replace />;
  return <Layout>{children}</Layout>;
}

export default function App() {
  const { admin, loading } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={loading ? null : admin ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/" element={<Protected><Dashboard /></Protected>} />
      <Route path="/stations" element={<Protected><Stations /></Protected>} />
      <Route path="/live" element={<Protected><LiveChargers /></Protected>} />
      <Route path="/customers" element={<Protected><Customers /></Protected>} />
      <Route path="/support" element={<Protected><Support /></Protected>} />
      <Route path="/team" element={<Protected><Team /></Protected>} />
      <Route path="/users" element={<Protected><Users /></Protected>} />
      <Route path="/sessions" element={<Protected><Sessions /></Protected>} />
      <Route path="/transactions" element={<Protected><Transactions /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
