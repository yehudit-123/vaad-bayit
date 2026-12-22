/**
 * Safe API client utility.
 * Enforces response.ok validation and Content-Type verification (application/json).
 * Every thrown error is a plain Hebrew sentence (src/utils/errorMessages.ts): never an HTTP
 * status, an API path or a technical exception text.
 */

import { recordClientRead } from './devReadCounter';
import { apiErrorMessage, NETWORK_ERROR_MESSAGE, SERVER_ERROR_MESSAGE } from './errorMessages';

export interface ApiErrorResponse {
  error?: string;
  message?: string;
  path?: string;
  [key: string]: any;
}

/** An error the API returned: `message` is for the user; `status` for code that needs it. */
export class ApiError extends Error {
  status: number;
  details?: any;
  constructor(message: string, status: number, details?: any) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** The server or a proxy answered with a web page instead of data (server down or route missing). */
export function htmlInsteadOfJsonMessage(_endpoint?: string, _status?: number): string {
  return 'השרת החזיר דף אינטרנט במקום נתונים. ייתכן שהשרת אינו פועל כרגע. נסו לרענן את הדף; אם הבעיה חוזרת, פנו למנהל המערכת.';
}

export async function apiFetch<T = any>(
  endpoint: string,
  options?: RequestInit
): Promise<T> {
  let response: Response;

  try {
    response = await fetch(endpoint, options);
  } catch {
    throw new ApiError(NETWORK_ERROR_MESSAGE, 0);
  }

  if (import.meta.env?.DEV) {
    const serverReadsHeader = response.headers.get('X-Firestore-Reads');
    if (serverReadsHeader) {
      const parsedReads = Number(serverReadsHeader);
      if (Number.isFinite(parsedReads) && parsedReads > 0) {
        recordClientRead(endpoint.split('?')[0], 'api', parsedReads);
      }
    }
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json');

  // An HTML page (SPA fallback index.html, proxy/error page) instead of JSON always means the
  // request did not reach a working API route. Show one clear Hebrew message for this case.
  if (contentType.includes('text/html')) {
    throw new ApiError(htmlInsteadOfJsonMessage(), response.status);
  }

  if (!response.ok) {
    let body: ApiErrorResponse | null = null;
    if (isJson) {
      try {
        body = (await response.json()) as ApiErrorResponse;
      } catch {
        body = null;
      }
    }
    if (body) console.warn(`[api] ${response.status} ${endpoint.split('?')[0]}`, body.error || body.message);
    throw new ApiError(apiErrorMessage(response.status, body), response.status, body?.details);
  }

  if (!isJson) {
    throw new ApiError(SERVER_ERROR_MESSAGE, response.status);
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(SERVER_ERROR_MESSAGE, response.status);
  }
}

export async function authApiFetch<T = any>(
  endpoint: string,
  options?: RequestInit
): Promise<T> {
  const { auth } = await import('../firebase');
  const user = auth.currentUser;
  const headers = new Headers(options?.headers || {});
  if (user) {
    const token = await user.getIdToken();
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (typeof options?.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return apiFetch<T>(endpoint, {
    ...options,
    headers
  });
}
