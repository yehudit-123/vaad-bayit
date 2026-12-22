import type { Request, Response, NextFunction } from 'express';
import {
  verifyRequestIdentity,
  isAuthFailure,
  resolveBuildingUser,
  type AuthenticatedRequest
} from './authMiddleware';
import { isProductionEnv } from './runtimeEnv';
import { scrubJsonResponses } from './responseScrubber';
import { hasValidAdminSession } from './adminSession';

/**
 * Central access policy for every /api route (deny by default).
 *
 * - public    : no token. Kept to a short, explicit allowlist.
 * - signedIn  : any verified Firebase user (even one not registered in the building).
 * - member    : a user of this building (owner or admin). Owner handlers scope data to the
 *               caller's own account (owners can never read another owner's data).
 * - adminPreTotp: the admin before the TOTP step (sign-in bootstrap, TOTP enrollment/verification).
 * - admin     : the committee admin only.
 *
 * Every request of an admin (admin, devAdmin, and member routes used in the owner preview)
 * also needs a valid server-side TOTP session (server/lib/adminSession.ts), except
 * adminPreTotp routes. There is no bypass, in any mode.
 * - devAdmin  : admin only, and the route does not exist when NODE_ENV=production.
 *
 * Any /api path that matches no rule is treated as `admin`.
 * tests/apiAccess.test.ts fails if a registered route has no explicit rule here.
 */
export type AccessLevel = 'public' | 'signedIn' | 'adminPreTotp' | 'member' | 'admin' | 'devAdmin';

export interface AccessRule {
  /** Express-style path; ':param' matches one segment, a trailing '/*' matches any sub-path. */
  path: string;
  /** Upper-case HTTP methods; omitted = all methods. */
  methods?: string[];
  level: AccessLevel;
}

export const ACCESS_RULES: AccessRule[] = [
  // ---- Public allowlist (keep short) ----
  { path: '/api/health', methods: ['GET'], level: 'public' }, // { ok: true } only; details for the admin
  { path: '/api/public/verify/:token', methods: ['GET'], level: 'public' }, // QR document verification
  { path: '/api/webhooks/whatsapp', methods: ['GET', 'POST'], level: 'public' }, // verify token / HMAC signature
  { path: '/api/jobs/dispatch-notifications', methods: ['POST'], level: 'public' }, // X-Scheduler-Secret header
  { path: '/api/webhooks/payments/:provider', methods: ['POST'], level: 'public' }, // card provider: signature verified in the handler
  { path: '/api/payments/mock/checkout/:intentId', methods: ['GET'], level: 'public' }, // fake hosted page; 404 in production
  { path: '/api/payments/mock/checkout/:intentId/complete', methods: ['POST'], level: 'public' }, // fake hosted page; 404 in production

  // ---- Any signed-in user (role resolution of the caller's own token; sign-out) ----
  { path: '/api/auth/resolve-role', methods: ['POST'], level: 'signedIn' },
  { path: '/api/auth/logout', methods: ['POST'], level: 'signedIn' },

  // ---- Admin before the TOTP step ----
  { path: '/api/auth/bootstrap-admin', methods: ['POST'], level: 'adminPreTotp' },
  { path: '/api/auth/admin-status', methods: ['POST'], level: 'adminPreTotp' },
  { path: '/api/auth/enroll-totp', methods: ['POST'], level: 'adminPreTotp' }, // first enrollment only (handler)
  { path: '/api/auth/verify-totp', methods: ['POST'], level: 'adminPreTotp' },

  // ---- Development-only (admin, disabled in production) ----
  { path: '/api/dev/*', level: 'devAdmin' },
  { path: '/api/admin/demo-data', level: 'devAdmin' },
  { path: '/api/admin/seed/*', level: 'devAdmin' },
  { path: '/api/admin/seed-building-data', level: 'devAdmin' },
  { path: '/api/admin/pdf-samples/*', level: 'devAdmin' },

  // ---- Building members (owner or admin; owners scoped to their own account) ----
  { path: '/api/owner/*', level: 'member' },
  { path: '/api/receipts', methods: ['GET'], level: 'member' },
  { path: '/api/receipts/:receiptId/file', methods: ['GET'], level: 'member' },
  { path: '/api/receipts/:receiptId/pdf', methods: ['GET'], level: 'member' },
  { path: '/api/receipts/generate-for-payment', methods: ['POST'], level: 'member' },
  // /api/owner/debt-documents and /api/owner/documents/:kind/:docId/file are covered by /api/owner/*.
  { path: '/api/service-calls', methods: ['GET', 'POST'], level: 'member' },
  { path: '/api/service-calls/:id/me-too', methods: ['POST'], level: 'member' },
  { path: '/api/announcements', methods: ['GET'], level: 'member' },
  { path: '/api/building/config', methods: ['GET'], level: 'member' },
  { path: '/api/building/transparency', methods: ['GET'], level: 'member' },
  { path: '/api/storage/service-calls/:filename', methods: ['GET'], level: 'member' },
  { path: '/api/storage/invoices/:filename', methods: ['GET'], level: 'member' },
  { path: '/api/storage/documents/:filename', methods: ['GET'], level: 'member' },
  { path: '/api/uploads/service-call-photo', methods: ['POST'], level: 'member' },

  // ---- Admin ----
  { path: '/api/auth/*', level: 'admin' }, // any other auth path: admin with a TOTP session
  { path: '/api/admin/*', level: 'admin' },
  { path: '/api/ledger/*', level: 'admin' },
  { path: '/api/bank/*', level: 'admin' },
  { path: '/api/expenses', level: 'admin' },
  { path: '/api/expenses/*', level: 'admin' },
  { path: '/api/recurring-expenses', level: 'admin' },
  { path: '/api/recurring-expenses/*', level: 'admin' },
  { path: '/api/documents', level: 'admin' },
  { path: '/api/documents/*', level: 'admin' },
  { path: '/api/certificates', level: 'admin' },
  { path: '/api/certificates/*', level: 'admin' },
  { path: '/api/debt-documents', level: 'admin' },
  { path: '/api/debt-statements', level: 'admin' },
  { path: '/api/debt-statements/*', level: 'admin' },
  { path: '/api/uploads/document', level: 'admin' },
  { path: '/api/uploads/expense-invoice', level: 'admin' },
  { path: '/api/system/*', level: 'admin' }
];

const DEFAULT_LEVEL: AccessLevel = 'admin';

function compile(path: string): RegExp {
  const prefix = path.endsWith('/*');
  const base = prefix ? path.slice(0, -2) : path;
  const body = base
    .split('/')
    .map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(prefix ? `^${body}/.+$` : `^${body}/?$`);
}

const COMPILED = ACCESS_RULES.map((rule) => ({ rule, regex: compile(rule.path) }));

/** Returns the first matching rule, or null when the path has no explicit rule (treated as admin). */
export function findAccessRule(method: string, path: string): AccessRule | null {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  for (const { rule, regex } of COMPILED) {
    if (rule.methods && !rule.methods.includes(m)) continue;
    if (regex.test(path)) return rule;
  }
  return null;
}

export function accessLevelFor(method: string, path: string): AccessLevel {
  return findAccessRule(method, path)?.level ?? DEFAULT_LEVEL;
}

/**
 * Global middleware mounted before every /api router. Deny by default.
 */
export async function apiAccessControl(req: Request, res: Response, next: NextFunction): Promise<void> {
  const fullPath = req.baseUrl + req.path;
  if (!fullPath.startsWith('/api/') && fullPath !== '/api') {
    next();
    return;
  }

  const level = accessLevelFor(req.method, fullPath);
  if (level === 'public') {
    // Public responses never reveal the admin's identity.
    scrubJsonResponses(res);
    next();
    return;
  }

  if (level === 'devAdmin' && isProductionEnv()) {
    res.status(404).json({ error: 'not_found', message: 'נתיב פיתוח אינו זמין בסביבת הייצור' });
    return;
  }

  const identity = await verifyRequestIdentity(req);
  if (isAuthFailure(identity)) {
    res.status(identity.status).json({ error: identity.error });
    return;
  }

  if (level === 'signedIn') {
    // Responds only about the caller's own token, so nothing to scrub.
    (req as any).verifiedIdentity = identity;
    next();
    return;
  }

  let user;
  try {
    user = await resolveBuildingUser(identity);
  } catch (err: any) {
    console.error('[AccessControl] Role resolution failed:', err?.message);
    res.status(500).json({ error: 'שגיאה בבדיקת הרשאות המשתמש' });
    return;
  }
  if (!user) {
    res.status(403).json({ error: 'הגישה שמורה למשתמשים רשומים של בניין זה בלבד' });
    return;
  }
  const needsAdmin = level === 'admin' || level === 'devAdmin' || level === 'adminPreTotp';
  if (needsAdmin && !user.isAdmin) {
    res.status(403).json({ error: 'פעולה זו שמורה למנהל הוועד בלבד' });
    return;
  }

  // Server-side second factor: an admin's Google token alone is not enough.
  if (user.isAdmin && level !== 'adminPreTotp' && !(await hasValidAdminSession(req, user.uid))) {
    res.status(403).json({
      error: 'totp_required',
      message: 'נדרש אימות דו-שלבי (TOTP). יש להזין את הקוד מאפליקציית האימות.'
    });
    return;
  }

  // An owner must be linked to an owner account: every owner handler scopes data by it, and
  // a missing link must never compare equal to a record that has no account either.
  if (!user.isAdmin && !user.ownerAccountId) {
    res.status(403).json({ error: 'החשבון שלך עדיין לא שויך לדירה בבניין. יש לפנות לוועד הבית.' });
    return;
  }

  (req as AuthenticatedRequest).buildingUser = user;
  if (!user.isAdmin) {
    // Owners never receive admin attribution (emails, uids) in any response.
    scrubJsonResponses(res);
  }
  next();
}
