import crypto from 'crypto';

const TOKEN_ID_BYTES = 16; // 32 hex chars
const HMAC_PREFIX_LEN = 32; // 128-bit truncated HMAC-SHA256 hex signature
const TOKEN_FORMAT_REGEX = /^[a-f0-9]{32}\.[a-f0-9]{32}$/;

// In-memory ephemeral dev fallback secret (never hardcoded; regenerated per process if env var not set)
let ephemeralFallbackSecret: Buffer | null = null;

function resolveSigningSecret(explicitSecret?: string): Buffer {
  const envSecret =
    explicitSecret ||
    process.env.DOCUMENT_VERIFY_SECRET ||
    process.env.ADMIN_SECRET_KEY ||
    '';
  const trimmed = envSecret.trim();
  if (trimmed.length >= 16) {
    return Buffer.from(trimmed, 'utf8');
  }
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32);
    if (process.env.NODE_ENV === 'production') {
      console.warn(
        '[VerifyTokens] WARNING: DOCUMENT_VERIFY_SECRET is not configured in production; using ephemeral runtime secret.'
      );
    }
  }
  return ephemeralFallbackSecret;
}

export interface SignedVerificationToken {
  tokenId: string;
  token: string;
}

/**
 * Generates a random unguessable tokenId and signs it with HMAC-SHA256.
 * Returns { tokenId, token } where token = `${tokenId}.${hmacHex}`.
 */
export function signVerificationToken(
  tokenId?: string,
  explicitSecret?: string
): SignedVerificationToken {
  const id =
    tokenId && /^[a-f0-9]{32}$/.test(tokenId)
      ? tokenId
      : crypto.randomBytes(TOKEN_ID_BYTES).toString('hex');
  const secret = resolveSigningSecret(explicitSecret);
  const sig = crypto
    .createHmac('sha256', secret)
    .update(id)
    .digest('hex')
    .slice(0, HMAC_PREFIX_LEN);
  return { tokenId: id, token: `${id}.${sig}` };
}

/**
 * Verifies format and HMAC-SHA256 signature in constant time (timingSafeEqual).
 * Rejects tampered or malformed tokens purely in memory (0 Firestore reads).
 */
export function verifyVerificationToken(
  token: string,
  explicitSecret?: string
): { valid: true; tokenId: string } | { valid: false; reason: 'MALFORMED' | 'INVALID_SIGNATURE' } {
  const normalized = String(token || '').trim().toLowerCase();
  if (!TOKEN_FORMAT_REGEX.test(normalized)) {
    return { valid: false, reason: 'MALFORMED' };
  }

  const [tokenId, providedSig] = normalized.split('.');
  const secret = resolveSigningSecret(explicitSecret);
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(tokenId)
    .digest('hex')
    .slice(0, HMAC_PREFIX_LEN);

  const providedBuf = Buffer.from(providedSig, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  return { valid: true, tokenId };
}

// Rate limiting moved to server/lib/rateLimit.ts.
export { SlidingWindowRateLimiter } from './rateLimit';
