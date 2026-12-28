import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'wa_admin_session';

export function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyPassword(candidate, expected) {
  if (!expected) return true;
  if (!candidate) return false;
  return safeEqualStrings(String(candidate), String(expected));
}

export function createSessionToken(secret) {
  const issuedAt = String(Date.now());
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`admin:${issuedAt}`)
    .digest('hex');
  return `${issuedAt}.${sig}`;
}

export function verifySessionToken(token, secret, maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
  if (!token || !secret || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [issuedAt, sig] = parts;
  if (!/^\d+$/.test(issuedAt) || !/^[0-9a-f]{64}$/.test(sig)) return false;

  const age = Date.now() - Number(issuedAt);
  if (age < 0 || age > maxAgeMs) return false;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`admin:${issuedAt}`)
    .digest('hex');

  return safeEqualStrings(sig, expectedSig);
}

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;

  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function isRequestAuthorized(req, adminPassword) {
  if (!adminPassword) return true;

  const headerPassword = req.get('x-admin-password');
  if (headerPassword && verifyPassword(headerPassword, adminPassword)) {
    return true;
  }

  const authHeader = req.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (verifyPassword(token, adminPassword)) {
      return true;
    }
  } else if (authHeader.startsWith('Basic ')) {
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    const pwd = sep === -1 ? decoded : decoded.slice(sep + 1);
    if (verifyPassword(pwd, adminPassword)) {
      return true;
    }
  }

  const cookies = parseCookies(req.get('cookie'));
  const sessionToken = cookies[SESSION_COOKIE_NAME];
  if (sessionToken && verifySessionToken(sessionToken, adminPassword)) {
    return true;
  }

  return false;
}

export function createAuthMiddleware(config) {
  return function adminAuth(req, res, next) {
    if (!config.ADMIN_PASSWORD) {
      return next();
    }
    if (isRequestAuthorized(req, config.ADMIN_PASSWORD)) {
      return next();
    }
    return res.status(401).json({
      error: 'Authentication required',
      code: 'AUTH_REQUIRED',
    });
  };
}
