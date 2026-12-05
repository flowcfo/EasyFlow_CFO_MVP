/** Absolute backend URL, or a path prefix (e.g. /backend) resolved to same-origin on Netlify via proxy */
function resolveApiBase() {
  const raw = (import.meta.env.VITE_API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
  if (/^https?:\/\//i.test(raw)) return raw;
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${path}`;
  }
  return 'http://localhost:3001';
}

const API_BASE = resolveApiBase();

/**
 * JWT from login only. Strip CR/LF (invalid in Fetch headers). Reject Supabase dashboard keys
 * (sb_secret_ / sb_publishable_) — those belong in Railway env, never as Bearer in the browser.
 */
function getBearerToken() {
  const raw = localStorage.getItem('access_token');
  if (raw == null || raw === '') return null;
  let t = String(raw).trim().replace(/\r|\n|\0/g, '');
  if (/^bearer\s+/i.test(t)) t = t.replace(/^bearer\s+/i, '').trim();
  if (!t || /[\r\n\0]/.test(t)) return null;
  if (t.startsWith('sb_secret_') || t.startsWith('sb_publishable_')) {
    console.warn(
      'Removed invalid access_token from storage. Log in again — do not paste Supabase API keys into the app; use email/password login.',
    );
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    return null;
  }
  return t;
}

function isBrowserNetworkError(err) {
  if (err?.name !== 'TypeError') return false;
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('fetch') || msg.includes('load failed') || msg.includes('networkerror');
}

function wrapNetworkError(err) {
  if (!isBrowserNetworkError(err)) return null;
  if (import.meta.env.PROD) {
    return new Error(
      `Cannot reach the API at ${API_BASE}. Production should use same-origin /backend (see netlify.toml proxy) or a full https API URL in VITE_API_URL.`,
    );
  }
  return new Error(
    `Cannot reach the API at ${API_BASE}. Start the server in /server (e.g. npm run dev) or set VITE_API_URL in client/.env.`,
  );
}

async function fetchApi(path, options) {
  try {
    return await fetch(`${API_BASE}${path}`, options);
  } catch (err) {
    const wrapped = wrapNetworkError(err);
    throw wrapped || err;
  }
}

/**
 * "Keep me signed in on this computer for 30 days" (ticked on the code screen).
 * The date is counted from when the box was ticked; the server also refuses after 30 days.
 */
const STAY_KEY = 'stay_signed_in_until';
const STAY_DAYS = 30;
export function setStaySignedIn(on) {
  if (on) localStorage.setItem(STAY_KEY, String(Date.now() + STAY_DAYS * 86400000));
  else localStorage.removeItem(STAY_KEY);
}

let renewing = null;
/** Swap the refresh token for a fresh session, only on a computer the person chose to trust. One at a time. */
function renewIfTrusted() {
  const until = Number(localStorage.getItem(STAY_KEY) || 0);
  const refreshToken = localStorage.getItem('refresh_token');
  if (!refreshToken || until < Date.now()) return Promise.resolve(false);
  if (!renewing) {
    renewing = fetchApi('/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    })
      .then(async (res) => {
        if (!res.ok) {
          if (res.status === 401) localStorage.removeItem(STAY_KEY);
          return false;
        }
        const s = await res.json();
        localStorage.setItem('access_token', String(s.access_token || '').trim());
        localStorage.setItem('refresh_token', String(s.refresh_token || '').trim());
        return true;
      })
      .catch(() => false)
      .finally(() => { renewing = null; });
  }
  return renewing;
}

async function request(path, options = {}, renewed = false) {
  const token = getBearerToken();
  const headers = { ...options.headers };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let body = options.body;
  if (!(body instanceof FormData) && body && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  const res = await fetchApi(path, { ...options, headers, body });

  // An hour-old session on a trusted computer: renew it once and try again.
  if (res.status === 401 && !renewed && path !== '/auth/refresh' && (await renewIfTrusted())) {
    return request(path, options, true);
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    // A CFO account that has only given its password goes to the code screen.
    if (data.code === 'two_step_required' && typeof window !== 'undefined' && window.location.pathname !== '/two-step') {
      window.location.assign('/two-step');
    }
    throw new Error(data.error || `Request failed: ${res.status}`);
  }

  if (res.headers.get('Content-Type')?.includes('application/pdf')) {
    return res.blob();
  }

  return res.json();
}

export const api = {
  get: (path) => request(path),
  post: (path, body) => request(path, { method: 'POST', body }),
  put: (path, body) => request(path, { method: 'PUT', body }),
  delete: (path) => request(path, { method: 'DELETE' }),

  postRaw: async (path, body) => {
    const token = getBearerToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetchApi(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed: ${res.status}`);
    }
    return res;
  },

  upload: async (path, buffer, filename, extraHeaders = {}) => {
    const token = getBearerToken();
    const headers = { 'Content-Type': 'application/octet-stream', 'X-Filename': filename, ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetchApi(path, {
      method: 'POST',
      headers,
      body: buffer,
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Upload failed: ${res.status}`);
    }
    return res.json();
  },

  stream: async function* (path, body) {
    const token = getBearerToken();
    const res = await fetchApi(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const text = decoder.decode(value);
      const lines = text.split('\n').filter((l) => l.startsWith('data: '));

      for (const line of lines) {
        const data = line.slice(6);
        if (data === '[DONE]') return;
        try {
          yield JSON.parse(data);
        } catch {
          // skip malformed chunks
        }
      }
    }
  },
};
