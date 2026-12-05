import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, setToken, getToken } from '../api.js';

const AuthContext = createContext(null);

const OPERATOR_ROLES = ['owner', 'manager', 'viewer', 'admin'];
const isOperator = (u) => u && OPERATOR_ROLES.includes(u.role);
const canManage = (u) => u && ['owner', 'manager', 'admin'].includes(u.role);
const isOwner = (u) => u && ['owner', 'admin'].includes(u.role);
// Present the legacy 'admin' role as 'owner' in the UI.
const displayRole = (u) => (u ? (u.role === 'admin' ? 'owner' : u.role) : '');

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      if (!getToken()) {
        setLoading(false);
        return;
      }
      try {
        const { user } = await api.me();
        if (!isOperator(user)) throw new Error('not an operator');
        if (active) setAdmin(user);
      } catch {
        setToken(null);
      } finally {
        if (active) setLoading(false);
      }
    }
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email, password) => {
    const { token, user } = await api.login({ email, password });
    if (!isOperator(user)) {
      throw new Error('This account is not an operator. Use the driver app instead.');
    }
    setToken(token);
    setAdmin(user);
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setAdmin(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        admin,
        loading,
        login,
        logout,
        role: displayRole(admin),
        canManage: canManage(admin),
        isOwner: isOwner(admin),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
