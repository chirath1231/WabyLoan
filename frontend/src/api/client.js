/** Thin fetch wrapper for the backend in ../backend. */
// Resolved at build time in vite.config.js from VITE_API_URL / VITE_BACKEND_URL (defaults to same-origin /api).
const BASE = __WABY_API_BASE__;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(path, { method = 'GET', body, token, form, bearer } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-Unlock-Token'] = token;
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: form || (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the WabyLoan server. Check your connection and try again.');
  }
  const data = (res.headers.get('content-type') || '').includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error || data?.message || `Request failed (${res.status})`);
  return data;
}

export const api = {
  masterData: () => request('/master-data'),
  banks: () => request('/banks'),
  evaluate: (body, token) => request('/eligibility/evaluate', { method: 'POST', body, token }),
  extractPayslip: (file) => {
    const form = new FormData();
    form.append('payslip', file);
    return request('/ocr/extract-payslip', { method: 'POST', form });
  },
  unlockConfig: () => request('/leads/unlock/config'),
  sendOtp: (phone) => request('/leads/unlock/otp/send', { method: 'POST', body: { phone } }),
  verifyOtp: (payload) => request('/leads/unlock/otp/verify', { method: 'POST', body: payload }),
  saveOffer: (payload, token) => request('/leads/me/offer', { method: 'POST', body: payload, token }),
  reportDownload: (payload, token) => request('/leads/me/report-download', { method: 'POST', body: payload, token }),
  requestConsultant: (payload, token) => request('/leads/me/consultant-request', { method: 'POST', body: payload, token }),

  // Customer (website) accounts
  customerConfig: () => request('/customers/config'),
  customerRegister: (body) => request('/customers/register', { method: 'POST', body }),
  customerLogin: (body) => request('/customers/login', { method: 'POST', body }),
  customerGoogle: (credential) => request('/customers/google', { method: 'POST', body: { credential } }),
  customerMe: (bearer) => request('/customers/me', { bearer }),
};
