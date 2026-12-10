import axios from 'axios';

export const api = axios.create({
  baseURL: '/api/v1',
  timeout: 20000,
});

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('itam_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !window.location.pathname.includes('/login')) {
      sessionStorage.removeItem('itam_token');
      sessionStorage.removeItem('itam_user');
      sessionStorage.removeItem('itam_last_activity');
      localStorage.removeItem('itam_token');
      localStorage.removeItem('itam_user');
      localStorage.removeItem('itam_last_activity');
      window.location.href = '/login';
    }
    return Promise.reject(err);
  },
);

export async function downloadAuthorizedFile(urlPath: string, fallbackName: string) {
  const res = await api.get(urlPath, { responseType: 'blob' });
  const blobUrl = window.URL.createObjectURL(new Blob([res.data]));
  const a = document.createElement('a');
  a.href = blobUrl;
  const cd = res.headers['content-disposition'];
  let fileName = fallbackName;
  if (cd) {
    const match = cd.match(/filename="?([^"]+)"?/);
    if (match) fileName = decodeURIComponent(match[1]);
  }
  a.setAttribute('download', fileName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(blobUrl);
}

export async function previewAuthorizedFile(urlPath: string, mimeTypeHint?: string) {
  const sep = urlPath.includes('?') ? '&' : '?';
  const res = await api.get(`${urlPath}${sep}inline=1`, { responseType: 'blob' });
  const headerMime = typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : '';
  const contentType = mimeTypeHint || headerMime || 'application/octet-stream';
  const blobUrl = window.URL.createObjectURL(new Blob([res.data], { type: contentType }));
  window.open(blobUrl, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => {
    window.URL.revokeObjectURL(blobUrl);
  }, 120_000);
}

export async function parseApiError(err: any, fallbackMessage: string): Promise<{ message: string; payload?: any }> {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      const msg = Array.isArray(parsed?.message) ? parsed.message.join(', ') : parsed?.message;
      return { message: msg || fallbackMessage, payload: parsed };
    } catch {
      return { message: fallbackMessage };
    }
  }
  const msg = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
  return { message: msg || fallbackMessage, payload: data };
}
