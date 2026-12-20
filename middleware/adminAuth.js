const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');

const sessions = new Map();
const failedLoginAttempts = new Map();
const sessionDurationMs = 8 * 60 * 60 * 1000;
const loginWindowMs = 15 * 60 * 1000;
const maxFailedLoginAttempts = 5;
const maxActiveSessions = 1000;
const maxTrackedIps = 5000;
const sessionCookieName = 'admin_session';
let lastPruneAt = Date.now();
const pruneIntervalMs = 60 * 1000;

function isSecureRequest(req) {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(req?.secure) ||
    req?.headers?.['x-forwarded-proto'] === 'https'
  );
}

function hashValue(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest();
}

function compareSecret(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) {
    return false;
  }
  return timingSafeEqual(hashValue(provided), hashValue(expected));
}

function getSessionToken(req) {
  const cookies = req.headers.cookie || '';
  for (const cookie of cookies.split(';')) {
    const [name, ...valueParts] = cookie.trim().split('=');
    if (name === sessionCookieName) {
      return valueParts.join('=');
    }
  }
  return '';
}

function resolveSameSitePolicy() {
  const raw = String(process.env.COOKIE_SAME_SITE || 'Strict').trim().toLowerCase();
  if (raw === 'none') {
    return 'None';
  }
  if (raw === 'lax') {
    return 'Lax';
  }
  return 'Strict';
}

function cookieOptions(req) {
  const sameSite = resolveSameSitePolicy();
  const requireSecure = sameSite === 'None' || isSecureRequest(req);
  return `Path=/api/admin; HttpOnly; SameSite=${sameSite}${requireSecure ? '; Secure' : ''}`;
}

function pruneExpired(map, now, force = false) {
  if (!force && now - lastPruneAt < pruneIntervalMs) {
    return;
  }
  lastPruneAt = now;
  for (const [key, entry] of map) {
    if (entry.expiresAt <= now) {
      map.delete(key);
    }
  }
}

function login(req, res) {
  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const expectedUsername = process.env.ADMIN_USERNAME || '';
  const expectedPassword = process.env.ADMIN_PASSWORD || '';

  if (!expectedUsername || !expectedPassword) {
    return res.status(503).json({
      error: 'Admin access is not configured. Set ADMIN_USERNAME and ADMIN_PASSWORD in backend/.env, then restart the backend.',
    });
  }

  const now = Date.now();
  const clientIp = req.ip || 'unknown';
  pruneExpired(failedLoginAttempts, now, failedLoginAttempts.size >= maxTrackedIps);
  const rawAttempts = failedLoginAttempts.get(clientIp);
  if (rawAttempts && rawAttempts.expiresAt <= now) {
    failedLoginAttempts.delete(clientIp);
  }
  const previousAttempts = rawAttempts && rawAttempts.expiresAt > now ? rawAttempts : null;

  if (previousAttempts && previousAttempts.count >= maxFailedLoginAttempts) {
    return res.status(429).json({
      error: 'Too many unsuccessful sign-in attempts. Try again in 15 minutes.',
    });
  }

  const validUsername = compareSecret(username, expectedUsername);
  const validPassword = compareSecret(password, expectedPassword);
  if (!validUsername || !validPassword) {
    const attempts = failedLoginAttempts.get(clientIp);
    if (!attempts && failedLoginAttempts.size >= maxTrackedIps) {
      const oldestIp = failedLoginAttempts.keys().next().value;
      if (oldestIp) {
        failedLoginAttempts.delete(oldestIp);
      }
    }
    failedLoginAttempts.set(clientIp, {
      count: attempts?.expiresAt > now ? attempts.count + 1 : 1,
      expiresAt: attempts?.expiresAt > now ? attempts.expiresAt : now + loginWindowMs,
    });
    return res.status(401).json({ error: 'Invalid admin username or password.' });
  }

  failedLoginAttempts.delete(clientIp);
  pruneExpired(sessions, now, sessions.size >= maxActiveSessions);
  if (sessions.size >= maxActiveSessions) {
    const oldestToken = sessions.keys().next().value;
    if (oldestToken) {
      sessions.delete(oldestToken);
    }
  }

  const token = randomBytes(32).toString('hex');
  sessions.set(token, { expiresAt: now + sessionDurationMs });
  res.setHeader(
    'Set-Cookie',
    `${sessionCookieName}=${token}; ${cookieOptions(req)}; Max-Age=${sessionDurationMs / 1000}`,
  );
  return res.json({ authenticated: true, username: expectedUsername });
}

function requireAdmin(req, res, next) {
  const token = getSessionToken(req);
  const session = sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (token) {
      sessions.delete(token);
    }
    return res.status(401).json({ error: 'Admin sign-in is required or has expired.' });
  }

  req.adminUsername = process.env.ADMIN_USERNAME;
  return next();
}

function getSession(req, res) {
  return res.json({ authenticated: true, username: req.adminUsername });
}

function logout(req, res) {
  const token = getSessionToken(req);
  if (token) {
    sessions.delete(token);
  }
  res.setHeader(
    'Set-Cookie',
    `${sessionCookieName}=; ${cookieOptions(req)}; Max-Age=0`,
  );
  return res.json({ authenticated: false });
}

module.exports = { getSession, login, logout, requireAdmin };
