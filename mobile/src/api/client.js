import Constants from 'expo-constants';

/**
 * Where the backend lives. EXPO_PUBLIC_API_URL wins; otherwise, in development, the machine running `expo start`
 * (its LAN address, taken from the Metro host) on port 4000 — so a phone on the same Wi-Fi reaches ../backend.
 */
function resolveBase() {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const host = (Constants.expoConfig?.hostUri || '').split(':')[0];
  return `http://${host || 'localhost'}:4000/api`;
}
export const API_BASE = resolveBase();

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(path, { method = 'GET', body, token, form } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-Unlock-Token'] = token;
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, body: form || (body !== undefined ? JSON.stringify(body) : undefined) });
  } catch {
    throw new ApiError(0, `Could not reach the WabyLoan server (${API_BASE}). Check your connection and try again.`);
  }
  const data = (res.headers.get('content-type') || '').includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error || data?.message || `Request failed (${res.status})`);
  return data;
}

export const api = {
  masterData: () => request('/master-data'),
  banks: () => request('/banks'),
  evaluate: (body, token) => request('/eligibility/evaluate', { method: 'POST', body, token }),
  /** asset: an expo-image-picker asset ({ uri, mimeType, fileName }). */
  extractPayslip: (asset) => {
    const form = new FormData();
    form.append('payslip', { uri: asset.uri, name: asset.fileName || 'payslip.jpg', type: asset.mimeType || 'image/jpeg' });
    return request('/ocr/extract-payslip', { method: 'POST', form });
  },
  sendOtp: (phone) => request('/leads/unlock/otp/send', { method: 'POST', body: { phone } }),
  verifyOtp: (payload) => request('/leads/unlock/otp/verify', { method: 'POST', body: payload }),
  saveOffer: (payload, token) => request('/leads/me/offer', { method: 'POST', body: payload, token }),
  requestConsultant: (payload, token) => request('/leads/me/consultant-request', { method: 'POST', body: payload, token }),
};
