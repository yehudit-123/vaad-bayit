import type { Request, Response, NextFunction } from 'express';

/**
 * Server errors (5xx) never send exception text to the browser (SPEC A11, and no internals
 * such as bucket names, paths or stack details). Many handlers build their message as
 * "<Hebrew sentence>: " + err.message; this keeps the Hebrew sentence, drops the rest, and
 * adds what to do. The original text is logged on the server.
 */
export const GENERIC_SERVER_ERROR = 'אירעה תקלה בשרת. נסו שוב בעוד כמה דקות, ואם התקלה חוזרת פנו לוועד הבית.';
const RETRY_HINT = 'נסו שוב בעוד כמה דקות.';
const HEBREW = /[\u0590-\u05FF]/;

export function sanitizeServerErrorMessage(message: unknown): string {
  if (typeof message !== 'string' || !message.trim()) return GENERIC_SERVER_ERROR;
  const text = message.trim();
  const cut = text.indexOf(':');
  const head = (cut >= 0 ? text.slice(0, cut) : text).trim();
  // Keep a Hebrew sentence only when it is all the message holds before any detail.
  if (!head || !HEBREW.test(head) || /[A-Za-z]{3,}/.test(head)) return GENERIC_SERVER_ERROR;
  const sentence = head.replace(/[.\s]+$/, '');
  return cut >= 0 || !/נסו שוב/.test(sentence) ? `${sentence}. ${RETRY_HINT}` : `${sentence}.`;
}

export function sanitizeServerErrors(req: Request, res: Response, next: NextFunction): void {
  const originalJson = res.json.bind(res);
  res.json = ((body: any) => {
    if (res.statusCode >= 500 && body && typeof body === 'object' && !Array.isArray(body)) {
      const safe: Record<string, unknown> = {};
      if (typeof body.error === 'string' && HEBREW.test(body.error)) {
        safe.error = sanitizeServerErrorMessage(body.error);
      } else {
        // Machine-readable codes (e.g. "verification_error") stay; their Hebrew message is sanitized.
        if (typeof body.error === 'string' && /^[a-z_]+$/.test(body.error)) safe.error = body.error;
        safe.message = sanitizeServerErrorMessage(body.message);
        if (!safe.error) safe.error = safe.message;
      }
      if (JSON.stringify(body) !== JSON.stringify(safe)) {
        console.error(`[ServerError] ${req.method} ${req.originalUrl || req.path} ->`, res.statusCode, body.error ?? body.message);
      }
      return originalJson(safe);
    }
    return originalJson(body);
  }) as Response['json'];
  next();
}
