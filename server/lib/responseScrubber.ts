import type { Response } from 'express';
import { ADMIN_EMAILS } from './firebase';

/**
 * Responses to anyone who is not the admin (public callers and owners) must never reveal
 * the admin's identity. Admin attribution fields are dropped, and any string containing an
 * admin email is blanked, at any depth of the JSON payload.
 */
export const ADMIN_ATTRIBUTION_KEYS = new Set([
  'adminEmail',
  'adminUid',
  'createdByAdmin',
  'approvedByAdmin',
  'createdAdminEmail',
  'uploadedByAdmin',
  'updatedBy',
  'changedBy',
  'cancelledBy',
  'createdBy',
  'savedBy',
  'seededBy',
  'performedByEmail',
  'performedByUid'
]);

function containsAdminEmail(value: string): boolean {
  const lower = value.toLowerCase();
  return ADMIN_EMAILS.some((email) => email && lower.includes(email));
}

export function scrubAdminIdentity(value: any, depth = 0): any {
  if (depth > 40 || value === null || value === undefined) return value;
  if (typeof value === 'string') return containsAdminEmail(value) ? '' : value;
  if (Array.isArray(value)) return value.map((item) => scrubAdminIdentity(item, depth + 1));
  if (typeof value === 'object') {
    if (value instanceof Date || Buffer.isBuffer(value)) return value;
    if (typeof value.toJSON === 'function') return scrubAdminIdentity(value.toJSON(), depth + 1);
    const out: Record<string, any> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (ADMIN_ATTRIBUTION_KEYS.has(key)) continue;
      out[key] = scrubAdminIdentity(inner, depth + 1);
    }
    return out;
  }
  return value;
}

/** Wraps res.json so every JSON body sent on this response is scrubbed. */
export function scrubJsonResponses(res: Response): void {
  const originalJson = res.json.bind(res);
  res.json = ((body: any) => originalJson(scrubAdminIdentity(body))) as Response['json'];
}
