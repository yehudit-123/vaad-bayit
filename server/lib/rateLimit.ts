import type { Request, Response, NextFunction } from 'express';
import { isProductionEnv } from './runtimeEnv';

/**
 * Rate limiting (SPEC A12: "Rate-limit login and verification endpoints").
 *
 * In-memory sliding windows, per server instance. Brute force on the admin's second factor is
 * additionally stopped by a lockout stored in Firestore (server/lib/totp.ts), which holds across
 * instances and restarts. Every refusal is 429 with a plain Hebrew message and Retry-After.
 */
export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly hitsByKey = new Map<string, number[]>();

  constructor(options: RateLimitOptions) {
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
  }

  /** Counts one hit for `key` (unless refused) and says whether it is allowed. */
  check(key: string, nowMs = Date.now()): RateLimitCheckResult {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.hitsByKey.get(key) || []).filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      this.hitsByKey.set(key, recent);
      const retryAfterMs = Math.max(1000, (recent[0] || nowMs) + this.windowMs - nowMs);
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
    }

    recent.push(nowMs);
    this.hitsByKey.set(key, recent);

    // Keep memory bounded.
    if (this.hitsByKey.size > 5000) {
      for (const [k, timestamps] of this.hitsByKey.entries()) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) this.hitsByKey.delete(k);
      }
    }
    return { allowed: true, remaining: Math.max(0, this.maxRequests - recent.length), retryAfterSeconds: 0 };
  }

  reset() {
    this.hitsByKey.clear();
  }
}

/**
 * The caller's IP. In production (Cloud Run) the Google front end appends the real client address
 * to X-Forwarded-For, so the entry TRUSTED_PROXY_HOPS from the right is used (default 1); anything
 * to its left was sent by the client and is ignored. Outside production the socket address is used.
 */
export function clientIp(req: Request): string {
  if (isProductionEnv()) {
    const header = req.headers['x-forwarded-for'];
    const raw = Array.isArray(header) ? header.join(',') : header || '';
    const entries = raw.split(',').map((s) => s.trim()).filter(Boolean);
    const hops = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS) || 1);
    if (entries.length >= hops) return entries[entries.length - hops];
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

export const RATE_LIMIT_MESSAGES = {
  signIn: 'בוצעו יותר מדי ניסיונות כניסה בזמן קצר. המתינו מספר דקות ונסו שוב.',
  totp: 'בוצעו יותר מדי ניסיונות להזנת קוד אימות. המתינו מספר דקות ונסו שוב.',
  recoveryCode: 'בוצעו יותר מדי ניסיונות להזנת קוד שחזור. המתינו שעה ונסו שוב.',
  enroll: 'בוצעו יותר מדי ניסיונות להגדרת אימות דו-שלבי. המתינו שעה ונסו שוב.',
  verifyPage: 'בוצעו יותר מדי בקשות אימות מסמך בזמן קצר. המתינו דקה ונסו שוב.',
  webhook: 'יותר מדי קריאות בזמן קצר.',
  ownerDocuments: 'הפקתם מסמכים רבים בזמן קצר. המתינו מספר דקות ונסו שוב.'
} as const;

/** Sends the standard 429 answer. */
export function sendRateLimited(res: Response, message: string, retryAfterSeconds: number): void {
  res.setHeader('Retry-After', String(retryAfterSeconds));
  res.status(429).json({ error: message, code: 'rate_limited', retryAfterSeconds });
}

export interface NamedLimiter {
  limiter: SlidingWindowRateLimiter;
  message: string;
  /** Counts a hit for `key`; on refusal sends 429 and returns false. */
  allow(res: Response, key: string): boolean;
}

const registry: SlidingWindowRateLimiter[] = [];

export function namedLimiter(options: RateLimitOptions, message: string): NamedLimiter {
  const limiter = new SlidingWindowRateLimiter(options);
  registry.push(limiter);
  return {
    limiter,
    message,
    allow(res, key) {
      const result = limiter.check(key);
      if (result.allowed) return true;
      sendRateLimited(res, message, result.retryAfterSeconds);
      return false;
    }
  };
}

/** Express middleware: one limiter keyed by the caller's IP. */
export function ipRateLimit(options: RateLimitOptions, message: string) {
  const named = namedLimiter(options, message);
  return (req: Request, res: Response, next: NextFunction) => {
    if (named.allow(res, `ip:${clientIp(req)}`)) next();
  };
}

const MINUTE = 60 * 1000;

/** The limits in one place (per server instance). */
export const LIMITS = {
  // Sign-in: role resolution and the admin bootstrap (each page load calls them with a verified
  // ID token). Per user, plus a looser cap per IP (several residents may share one connection).
  signInPerUser: namedLimiter({ windowMs: 10 * MINUTE, maxRequests: 60 }, RATE_LIMIT_MESSAGES.signIn),
  signInPerIp: namedLimiter({ windowMs: 10 * MINUTE, maxRequests: 300 }, RATE_LIMIT_MESSAGES.signIn),
  // TOTP codes (sign-in and re-authentication): per IP and per admin.
  totpPerIp: namedLimiter({ windowMs: 15 * MINUTE, maxRequests: 30 }, RATE_LIMIT_MESSAGES.totp),
  totpPerUser: namedLimiter({ windowMs: 15 * MINUTE, maxRequests: 15 }, RATE_LIMIT_MESSAGES.totp),
  // One-time recovery (backup) codes: per admin.
  recoveryPerUser: namedLimiter({ windowMs: 60 * MINUTE, maxRequests: 5 }, RATE_LIMIT_MESSAGES.recoveryCode),
  // First enrollment (each call creates a new secret): per admin.
  enrollPerUser: namedLimiter({ windowMs: 60 * MINUTE, maxRequests: 10 }, RATE_LIMIT_MESSAGES.enroll),
  // Owner document issuing (certificates, debt statements, receipts): per user and per IP.
  ownerDocsPerUser: namedLimiter({ windowMs: 10 * MINUTE, maxRequests: 10 }, RATE_LIMIT_MESSAGES.ownerDocuments),
  ownerDocsPerIp: namedLimiter({ windowMs: 10 * MINUTE, maxRequests: 30 }, RATE_LIMIT_MESSAGES.ownerDocuments)
};

/** Public document verification (the QR page's API), per IP. */
export const verifyPageRateLimit = ipRateLimit({ windowMs: MINUTE, maxRequests: 30 }, RATE_LIMIT_MESSAGES.verifyPage);

/** Card payment provider webhooks, per IP (the signature is still checked in the handler). */
export const paymentWebhookRateLimit = ipRateLimit({ windowMs: MINUTE, maxRequests: 60 }, RATE_LIMIT_MESSAGES.webhook);

/** Owner document issuing: per user, then per IP. On refusal sends 429 and returns false. */
export function allowOwnerDocument(req: Request, res: Response, uid: string): boolean {
  return LIMITS.ownerDocsPerUser.allow(res, `uid:${uid}`) && LIMITS.ownerDocsPerIp.allow(res, `ip:${clientIp(req)}`);
}

/** Resets every limiter (tests only call this; it has no route). */
export function resetAllRateLimits(): void {
  for (const l of registry) l.reset();
}
