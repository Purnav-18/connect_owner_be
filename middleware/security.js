const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_RATE_LIMIT_BUCKETS = 10000;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasUnsafeKey(value, depth = 0) {
  if (depth > 10 || value === null || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeKey(item, depth + 1));
  }
  for (const [key, nested] of Object.entries(value)) {
    if (DANGEROUS_KEYS.has(key) || key.startsWith('$') || key.includes('.')) {
      return true;
    }
    if (hasUnsafeKey(nested, depth + 1)) {
      return true;
    }
  }
  return false;
}

function securityHeaders(req, res, next) {
  res.removeHeader('X-Powered-By');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
}

function sanitizeRequestInput(req, res, next) {
  if (req.body !== undefined) {
    if (!isPlainObject(req.body)) {
      return res.status(400).json({ error: 'Request payload must be a JSON object.' });
    }
    if (hasUnsafeKey(req.body)) {
      return res.status(400).json({ error: 'Request payload contains disallowed field names.' });
    }
  }

  if (req.query && typeof req.query === 'object') {
    for (const [key, value] of Object.entries(req.query)) {
      if (DANGEROUS_KEYS.has(key) || key.startsWith('$') || key.includes('.')) {
        return res.status(400).json({ error: 'Query contains disallowed parameter names.' });
      }
      if (Array.isArray(value) || (value && typeof value === 'object')) {
        return res.status(400).json({ error: 'Query parameters must be single string values.' });
      }
    }
  }

  return next();
}

function createRateLimiter({ windowMs, maxRequests, keyPrefix, message }) {
  const buckets = new Map();
  let lastSweepAt = Date.now();
  const sweepIntervalMs = Math.max(windowMs, 60 * 1000);

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    if (now - lastSweepAt >= sweepIntervalMs || buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
      lastSweepAt = now;
      for (const [key, entry] of buckets) {
        if (entry.resetAt <= now) {
          buckets.delete(key);
        }
      }
    }

    const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
    const bucketKey = `${keyPrefix}:${clientIp}`;
    const existing = buckets.get(bucketKey);

    if (!existing || existing.resetAt <= now) {
      if (!existing && buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey) {
          buckets.delete(oldestKey);
        }
      }
      buckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (existing.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        error: message || 'Too many requests. Please wait a moment and try again.',
      });
    }

    existing.count += 1;
    return next();
  };
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function extractHostname(hostHeader) {
  const raw = typeof hostHeader === 'string' ? hostHeader.trim().toLowerCase() : '';
  if (!raw) {
    return '';
  }
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end !== -1 ? raw.slice(0, end + 1) : raw;
  }
  return raw.split(':')[0];
}

function isLoopbackIp(address) {
  const raw = typeof address === 'string' ? address.trim().toLowerCase() : '';
  return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1';
}

function getConfiguredOrigins() {
  const origins = new Set();
  const raw = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  for (const item of raw) {
    try {
      origins.add(new URL(item).origin.toLowerCase());
    } catch {
      // Ignore invalid origin URLs
    }
  }
  return origins;
}

function applyAllowedCors(req, res, next) {
  const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!requestOrigin) {
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  }

  let normalizedOrigin = '';
  try {
    normalizedOrigin = new URL(requestOrigin).origin.toLowerCase();
  } catch {
    return res.status(403).json({ error: 'Invalid request origin.' });
  }

  const allowedOrigins = getConfiguredOrigins();
  if (allowedOrigins.has(normalizedOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  }

  if (req.method === 'OPTIONS') {
    return res.status(403).json({ error: 'Cross-origin request blocked.' });
  }

  return next();
}

function getAllowedHostSet(req) {
  const hosts = new Set();
  const requestHost = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
  if (requestHost) {
    hosts.add(requestHost);
  }
  const forwardedHost =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase()
      : '';
  const isLocalDevProxy =
    process.env.NODE_ENV !== 'production' && isLoopbackIp(req.socket?.remoteAddress);
  if (forwardedHost && (process.env.TRUST_PROXY === 'true' || isLocalDevProxy)) {
    hosts.add(forwardedHost);
  }

  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  for (const origin of extraOrigins) {
    try {
      hosts.add(new URL(origin).host.toLowerCase());
    } catch {
      // Ignore invalid configured origin entry
    }
  }
  return hosts;
}

function requireSameOriginForMutations(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;
  const sourceHeader = originHeader || refererHeader;
  if (!sourceHeader) {
    return next();
  }

  try {
    const parsed = new URL(sourceHeader);
    const allowedHosts = getAllowedHostSet(req);
    const sourceHost = parsed.host.toLowerCase();
    if (allowedHosts.has(sourceHost)) {
      return next();
    }

    if (process.env.NODE_ENV !== 'production') {
      const sourceHostname = parsed.hostname.toLowerCase();
      const requestHostname = extractHostname(req.headers.host);
      if (LOOPBACK_HOSTS.has(sourceHostname) && LOOPBACK_HOSTS.has(requestHostname)) {
        return next();
      }
    }

    return res.status(403).json({ error: 'Cross-origin request blocked.' });
  } catch {
    return res.status(403).json({ error: 'Invalid request origin.' });
  }
}

module.exports = {
  applyAllowedCors,
  createRateLimiter,
  requireSameOriginForMutations,
  sanitizeRequestInput,
  securityHeaders,
};
