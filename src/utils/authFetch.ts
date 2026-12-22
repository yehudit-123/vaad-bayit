/**
 * Attaches the signed-in user's Firebase ID token to every same-origin /api request.
 *
 * The server derives identity and role ONLY from this verified token (never from emails,
 * roles or account ids in the body or query), and every non-public /api route requires it.
 * Installing it once at startup covers apiFetch, authApiFetch, plain fetch calls and uploads.
 * An explicit Authorization header set by the caller is never overwritten.
 * Same-origin requests also carry the HttpOnly admin TOTP session cookie (browser default).
 */
import { auth } from '../firebase';

export function isSameOriginApiUrl(rawUrl: string, origin: string): boolean {
  try {
    const url = new URL(rawUrl, origin);
    return url.origin === origin && url.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/** Dispatched on window when the server answers 403 { error: 'totp_required' }. */
export const TOTP_REQUIRED_EVENT = 'vaad:totp-required';

async function notifyIfTotpRequired(response: Response): Promise<void> {
  if (response.status !== 403) return;
  try {
    const body = await response.clone().json();
    if (body?.error === 'totp_required') window.dispatchEvent(new Event(TOTP_REQUIRED_EVENT));
  } catch {
    // Not JSON: nothing to do.
  }
}

let installed = false;

export function installAuthFetch(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const user = auth.currentUser;

    if (!user || !isSameOriginApiUrl(rawUrl, window.location.origin)) {
      return originalFetch(input, init);
    }

    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    if (headers.has('Authorization')) {
      return originalFetch(input, init);
    }

    headers.set('Authorization', `Bearer ${await user.getIdToken()}`);
    const response = await originalFetch(input, { ...init, headers });
    void notifyIfTotpRequired(response);
    return response;
  };
}
