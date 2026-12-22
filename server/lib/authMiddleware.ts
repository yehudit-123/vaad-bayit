import type { Request, Response, NextFunction } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { adminApp, adminDb, ADMIN_EMAILS } from './firebase';

export interface BuildingUserContext {
  uid: string;
  email: string;
  isAdmin: boolean;
  ownerAccountId?: string;
}

export interface AuthenticatedRequest extends Request {
  buildingUser?: BuildingUserContext;
}

const adminAuth = getAuth(adminApp);

export interface VerifiedIdentity {
  uid: string;
  email: string;
}

type AuthFailure = { status: 401 | 403; error: string };

function readBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token || null;
}

/**
 * Verifies the Firebase ID token from `Authorization: Bearer <token>`.
 * Identity (uid, email) comes ONLY from the verified token, never from body/query/headers.
 * The email must be verified (Google and email-link sign-in always are).
 */
export async function verifyRequestIdentity(req: Request): Promise<VerifiedIdentity | AuthFailure> {
  const idToken = readBearerToken(req);
  if (!idToken) {
    return { status: 401, error: 'נדרשת הזדהות במערכת (חסר אסימון גישה)' };
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || '').trim().toLowerCase();
    if (!email || decoded.email_verified !== true) {
      return { status: 403, error: 'חשבון המשתמש חסר כתובת דוא״ל מאומתת' };
    }
    return { uid: decoded.uid, email };
  } catch (err: any) {
    console.warn('[AuthMiddleware] Token verification failed:', err?.message);
    return { status: 401, error: 'פג תוקף ההתחברות או אסימון הגישה אינו תקין' };
  }
}

export function isAuthFailure(value: VerifiedIdentity | AuthFailure): value is AuthFailure {
  return (value as AuthFailure).status !== undefined;
}

async function findOwnerAccountByAuthorizedEmail(email: string): Promise<string | undefined> {
  const ownersSnap = await adminDb.collection('owner_accounts').get();
  for (const docSnap of ownersSnap.docs) {
    const users = docSnap.data()?.authorizedUsers;
    if (
      Array.isArray(users) &&
      users.some((u: any) => String(u?.email || '').trim().toLowerCase() === email)
    ) {
      return docSnap.id;
    }
  }
  return undefined;
}

/**
 * Resolves the building role of a verified identity from SERVER-SIDE data only:
 * ADMIN_EMAILS env, admins/{uid}, authorized_users/{email}, owner_accounts.authorizedUsers.
 * Returns null when the identity is not a user of this building.
 */
export async function resolveBuildingUser(identity: VerifiedIdentity): Promise<BuildingUserContext | null> {
  const { uid, email } = identity;

  if (ADMIN_EMAILS.includes(email)) {
    return { uid, email, isAdmin: true };
  }

  const [authSnap, adminSnap] = await Promise.all([
    adminDb.collection('authorized_users').doc(email).get(),
    adminDb.collection('admins').doc(uid).get()
  ]);

  if (adminSnap.exists) {
    const authOwnerId =
      authSnap.exists && typeof authSnap.data()?.ownerAccountId === 'string'
        ? String(authSnap.data()!.ownerAccountId)
        : undefined;
    return { uid, email, isAdmin: true, ownerAccountId: authOwnerId };
  }

  if (authSnap.exists) {
    const data = authSnap.data();
    let ownerAccountId = typeof data?.ownerAccountId === 'string' ? data.ownerAccountId : undefined;
    if (!ownerAccountId && data?.role !== 'ADMIN') {
      ownerAccountId = await findOwnerAccountByAuthorizedEmail(email);
    }
    return { uid, email, isAdmin: data?.role === 'ADMIN', ownerAccountId };
  }

  // Fallback: owner may be listed directly in owner_accounts.authorizedUsers
  const ownerAccountId = await findOwnerAccountByAuthorizedEmail(email);
  if (ownerAccountId) {
    return { uid, email, isAdmin: false, ownerAccountId };
  }
  return null;
}

/**
 * Optional authentication: returns the building user when a valid token is present, else null.
 * Never sends a response (used by public routes that show extra details to the admin).
 */
export async function getOptionalBuildingUser(req: Request): Promise<BuildingUserContext | null> {
  if (!readBearerToken(req)) return null;
  const identity = await verifyRequestIdentity(req);
  if (isAuthFailure(identity)) return null;
  return resolveBuildingUser(identity);
}

/**
 * Requires a signed-in user of this building (owner or admin).
 * Short-circuits when the global access-control middleware already resolved the user.
 */
export async function requireBuildingUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  if (req.buildingUser) {
    next();
    return;
  }
  const identity = await verifyRequestIdentity(req);
  if (isAuthFailure(identity)) {
    res.status(identity.status).json({ error: identity.error });
    return;
  }
  try {
    const user = await resolveBuildingUser(identity);
    if (!user) {
      res.status(403).json({ error: 'הגישה שמורה למשתמשים רשומים של בניין זה בלבד' });
      return;
    }
    req.buildingUser = user;
    next();
  } catch (err: any) {
    console.error('[AuthMiddleware] Role resolution failed:', err?.message);
    res.status(500).json({ error: 'שגיאה בבדיקת הרשאות המשתמש' });
  }
}

/**
 * The acting user of an authenticated request (for audit logs and attribution).
 * Always derived from the verified token, never from the request body or query.
 */
export function actorOf(req: Request): { uid: string; email: string } {
  const user = (req as AuthenticatedRequest).buildingUser;
  if (!user) {
    throw new Error('actorOf() called on an unauthenticated request');
  }
  return { uid: user.uid, email: user.email };
}

export async function requireAdminUser(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireBuildingUser(req, res, () => {
    if (!req.buildingUser?.isAdmin) {
      res.status(403).json({ error: 'פעולה זו שמורה למנהל הוועד בלבד' });
      return;
    }
    next();
  });
}
