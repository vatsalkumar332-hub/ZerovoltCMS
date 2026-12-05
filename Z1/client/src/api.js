// Thin fetch wrapper around the Zerovolt API. Attaches the JWT and normalises errors.
const TOKEN_KEY = 'zerovolt_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  if (!res.ok) {
    const message = (data && data.error) || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data;
}

export const api = {
  register: (payload) => request('/auth/register', { method: 'POST', body: payload }),
  login: (payload) => request('/auth/login', { method: 'POST', body: payload }),
  otpStart: (phone) => request('/auth/otp/start', { method: 'POST', body: { phone } }),
  otpVerify: (phone, code, name) => request('/auth/otp/verify', { method: 'POST', body: { phone, code, name } }),
  me: () => request('/auth/me'),
  updateProfile: (payload) => request('/profile', { method: 'PATCH', body: payload }),

  chargers: () => request('/chargers'),
  charger: (id) => request(`/chargers/${id}`),

  wallet: () => request('/wallet'),
  topupOrder: (amount) => request('/wallet/topup/order', { method: 'POST', body: { amount } }),
  topupVerify: (payload) => request('/wallet/topup/verify', { method: 'POST', body: payload }),

  activeSession: () => request('/sessions/active'),
  sessionHistory: () => request('/sessions'),
  startSession: (chargerId, connectorId) => request('/sessions/start', { method: 'POST', body: { chargerId, connectorId } }),
  stopSession: (id) => request(`/sessions/${id}/stop`, { method: 'POST' }),
};
