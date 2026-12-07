
// Thin fetch wrapper around the Zerovolt API.
// Connects the deployed Client frontend to the Zerovolt backend.
// Attaches JWT and normalises errors.

const API_BASE_URL = 'https://zerovoltcms.onrender.com';
const TOKEN_KEY = 'zerovolt_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = {
    'Content-Type': 'application/json',
  };

  const token = getToken();

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE_URL}/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = null;

  try {
    data = await res.json();
  } catch {
    // Response has no JSON body
  }

  if (!res.ok) {
    const message =
      (data && data.error) || `Request failed (${res.status})`;

    throw new Error(message);
  }

  return data;
}

export const api = {
  // Authentication
  register: (payload) =>
    request('/auth/register', {
      method: 'POST',
      body: payload,
    }),

  login: (payload) =>
    request('/auth/login', {
      method: 'POST',
      body: payload,
    }),

  otpStart: (phone) =>
    request('/auth/otp/start', {
      method: 'POST',
      body: { phone },
    }),

  otpVerify: (phone, code, name) =>
    request('/auth/otp/verify', {
      method: 'POST',
      body: { phone, code, name },
    }),

  me: () => request('/auth/me'),

  updateProfile: (payload) =>
    request('/profile', {
      method: 'PATCH',
      body: payload,
    }),

  // Chargers
  chargers: () => request('/chargers'),

  charger: (id) =>
    request(`/chargers/${id}`),

  // Wallet
  wallet: () => request('/wallet'),

  topupOrder: (amount) =>
    request('/wallet/topup/order', {
      method: 'POST',
      body: { amount },
    }),

  topupVerify: (payload) =>
    request('/wallet/topup/verify', {
      method: 'POST',
      body: payload,
    }),

  // Charging sessions
  activeSession: () => request('/sessions/active'),

  sessionHistory: () => request('/sessions'),

  startSession: (chargerId, connectorId) =>
    request('/sessions/start', {
      method: 'POST',
      body: { chargerId, connectorId },
    }),

  stopSession: (id) =>
    request(`/sessions/${id}/stop`, {
      method: 'POST',
    }),
};
