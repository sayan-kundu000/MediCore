export type UserRole =
  | 'patient'
  | 'receptionist'
  | 'doctor'
  | 'nurse'
  | 'lab_tech'
  | 'billing_officer'
  | 'admin';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  patientId: string | null;
  providerId: string | null;
  departmentId: string | null;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error: {
    code: string;
    message: string;
    details?: unknown;
  } | null;
  meta: {
    requestId: string;
    timestamp: string;
    pagination?: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  };
}

export class ApiClientError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: unknown
  ) {
    super(message);
  }
}

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
export const ANALYTICS_BASE = process.env.NEXT_PUBLIC_ANALYTICS_URL || 'http://localhost:8000';

const TOKEN_STORAGE_KEY = 'medicore_tokens_v1';

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: SessionUser;
}

export function loadStoredSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession | null): void {
  if (typeof window === 'undefined') return;
  if (!session) {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } else {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(session));
  }
}

async function refreshAccessToken(session: StoredSession): Promise<StoredSession | null> {
  try {
    const resp = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken })
    });
    if (!resp.ok) {
      saveStoredSession(null);
      return null;
    }
    const json = (await resp.json()) as ApiEnvelope<{ accessToken: string; refreshToken: string }>;
    const updated: StoredSession = {
      ...session,
      accessToken: json.data.accessToken,
      refreshToken: json.data.refreshToken
    };
    saveStoredSession(updated);
    return updated;
  } catch {
    return null;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<ApiEnvelope<T>> {
  const { skipAuth, headers, ...rest } = options;
  let session = skipAuth ? null : loadStoredSession();

  const doFetch = async (token?: string) => {
    return fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers
      }
    });
  };

  let resp = await doFetch(session?.accessToken);
  if (resp.status === 401 && session?.refreshToken && !skipAuth) {
    const refreshed = await refreshAccessToken(session);
    if (refreshed) {
      session = refreshed;
      resp = await doFetch(refreshed.accessToken);
    }
  }

  const text = await resp.text();
  let parsed: ApiEnvelope<T>;
  try {
    parsed = JSON.parse(text) as ApiEnvelope<T>;
  } catch {
    throw new ApiClientError(resp.status, 'INVALID_JSON', 'Server returned non-JSON response');
  }

  if (!resp.ok || !parsed.success) {
    throw new ApiClientError(
      resp.status,
      parsed.error?.code || 'API_ERROR',
      parsed.error?.message || `Request failed with status ${resp.status}`,
      parsed.meta?.requestId,
      parsed.error?.details
    );
  }

  return parsed;
}
