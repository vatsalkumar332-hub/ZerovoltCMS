
// API wrapper for the Zerovolt CMS.
// Connects CMS to the deployed Zerovolt backend.

const API_BASE_URL = 'https://zerovoltcms.onrender.com';
const TOKEN_KEY = 'zerovolt_cms_token';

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

// Common API request function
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
    throw new Error(
      (data && data.error) || `Request failed (${res.status})`
    );
  }

  return data;
}

export const api = {
  // Authentication
  login: (payload) =>
    request('/auth/login', {
      method: 'POST',
      body: payload,
    }),

  me: () => request('/auth/me'),

  // Dashboard
  stats: () => request('/admin/stats'),

  // Chargers
  chargers: () => request('/chargers'),

  createCharger: (payload) =>
    request('/admin/chargers', {
      method: 'POST',
      body: payload,
    }),

  updateCharger: (id, payload) =>
    request(`/admin/chargers/${id}`, {
      method: 'PATCH',
      body: payload,
    }),

  deleteCharger: (id) =>
    request(`/admin/chargers/${id}`, {
      method: 'DELETE',
    }),

  // Users and wallet
  users: () => request('/admin/users'),

  adjustWallet: (id, amount, note) =>
    request(`/admin/users/${id}/adjust`, {
      method: 'POST',
      body: { amount, note },
    }),

  // Sessions and transactions
  sessions: () => request('/admin/sessions'),

  transactions: (type) =>
    request(`/admin/transactions${type ? `?type=${type}` : ''}`),

  // OCPP 1.6J
  ocppChargePoints: () =>
    request('/admin/ocpp/chargepoints'),

  ocppChargePoint: (id) =>
    request(`/admin/ocpp/chargepoints/${encodeURIComponent(id)}`),

  ocppTelemetry: (id, limit = 40) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/telemetry?limit=${limit}`
    ),

  ocppProfile: (id) =>
    request(`/admin/ocpp/chargepoints/${encodeURIComponent(id)}/profile`),

  ocppLogs: (id, limit = 100) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/logs?limit=${limit}`
    ),

  // OCPP report download
  ocppReportBlob: async (id) => {
    const res = await fetch(
      `${API_BASE_URL}/api/admin/ocpp/chargepoints/${encodeURIComponent(id)}/report`,
      {
        headers: {
          Authorization: `Bearer ${getToken()}`,
        },
      }
    );

    if (!res.ok) {
      throw new Error('Could not generate report');
    }

    return res.blob();
  },

  ocppLink: (id, chargerId) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/link`,
      {
        method: 'POST',
        body: { chargerId },
      }
    ),

  ocppRemoteStop: (id, transactionId) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/remote-stop`,
      {
        method: 'POST',
        body: { transactionId },
      }
    ),

  ocppReset: (id, type = 'Soft') =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/reset`,
      {
        method: 'POST',
        body: { type },
      }
    ),

  ocppAvailability: (id, connectorId, type) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/availability`,
      {
        method: 'POST',
        body: { connectorId, type },
      }
    ),

  ocppTrigger: (id, requestedMessage, connectorId) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/trigger`,
      {
        method: 'POST',
        body: { requestedMessage, connectorId },
      }
    ),

  ocppUnlock: (id, connectorId) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/unlock`,
      {
        method: 'POST',
        body: { connectorId },
      }
    ),

  ocppGetConfig: (id) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/get-configuration`,
      {
        method: 'POST',
        body: {},
      }
    ),

  ocppClearProfile: (id) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/clear-charging-profile`,
      {
        method: 'POST',
        body: {},
      }
    ),

  ocppCommands: (id) =>
    request(
      `/admin/ocpp/chargepoints/${encodeURIComponent(id)}/commands`
    ),

  authLogs: () => request('/admin/authlogs'),

  // Team / operator management
  team: () => request('/admin/team'),

  addMember: (payload) =>
    request('/admin/team', {
      method: 'POST',
      body: payload,
    }),

  updateMember: (id, payload) =>
    request(`/admin/team/${id}`, {
      method: 'PATCH',
      body: payload,
    }),

  resetMemberPassword: (id, password) =>
    request(`/admin/team/${id}/reset-password`, {
      method: 'POST',
      body: { password },
    }),

  // Customer support
  tickets: (status) =>
    request(`/admin/tickets${status ? `?status=${status}` : ''}`),

  createTicket: (payload) =>
    request('/admin/tickets', {
      method: 'POST',
      body: payload,
    }),

  updateTicket: (id, payload) =>
    request(`/admin/tickets/${id}`, {
      method: 'PATCH',
      body: payload,
    }),

  alerts: () =>
    request('/admin/alerts'),

  markAlertsRead: (id) =>
    request('/admin/alerts/read', {
      method: 'POST',
      body: id ? { id } : {},
    }),

  // UPI customers and payments
  customers: () =>
    request('/admin/customers'),

  payments: () =>
    request('/admin/payments'),

  payLink: (stationId) =>
    request(`/pay/link/${stationId}`),

  qrUrl: (stationId) =>
    `${API_BASE_URL}/api/pay/qr/${stationId}`,

  // Direct UPI QR
  upiQrs: (chargerId) =>
    request(`/qr/list${chargerId ? `?chargerId=${chargerId}` : ''}`),

  generateUpiQr: (chargerId, connectorId, force = false) =>
    request('/qr/generate', {
      method: 'POST',
      body: { chargerId, connectorId, force },
    }),

  // Charger kiosk
  kiosk: (stationId) =>
    request(`/admin/chargers/${stationId}/kiosk`, {
      method: 'POST',
    }),

  kioskRotate: (stationId) =>
    request(`/admin/chargers/${stationId}/kiosk/rotate`, {
      method: 'POST',
    }),
};

