export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'http://localhost:4000';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: 'PASSENGER' | 'DRIVER' | 'ADMIN' | 'ORG_ADMIN';
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('kinroute_access_token');
}

export function getSessionUser(): SessionUser | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('kinroute_user');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
}

export function saveSession(accessToken: string, refreshToken: string, user: SessionUser) {
  localStorage.setItem('kinroute_access_token', accessToken);
  localStorage.setItem('kinroute_refresh_token', refreshToken);
  localStorage.setItem('kinroute_user', JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem('kinroute_access_token');
  localStorage.removeItem('kinroute_refresh_token');
  localStorage.removeItem('kinroute_user');
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_URL}${path}`, { ...options, headers });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    throw new Error(data?.message || `Request failed (${res.status})`);
  }
  return data as T;
}
