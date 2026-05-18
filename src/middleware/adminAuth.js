// src/middleware/adminAuth.js
// Protects admin endpoints — only YOU know the ADMIN_SECRET
// Uses timing-safe comparison to prevent timing attacks

const crypto = require('crypto');
const { readEnv } = require('../lib/config');

// Simple in-memory rate limiter for admin endpoint (max 10 attempts / 15 min per IP)
const attempts = new Map();

function adminAuth(req, res, next) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;  // 15 minutes
  const maxAttempts = 10;

  // Clean old entries
  const entry = attempts.get(ip) || { count: 0, resetAt: now + windowMs };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + windowMs;
  }

  // Check rate limit before even reading the secret
  if (entry.count >= maxAttempts) {
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
    return res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: `Too many failed attempts. Try again in ${Math.ceil(retryAfter / 60)} minutes.`
      }
    });
  }

  const provided = req.headers['x-admin-secret'] || '';
  const expected = readEnv('ADMIN_SECRET');

  if (!expected) {
    return res.status(503).json({
      success: false,
      error: {
        code: 'SERVICE_CONFIG_ERROR',
        message: 'Admin access is disabled until ADMIN_SECRET is configured'
      }
    });
  }

  // Timing-safe comparison — prevents timing attacks
  let valid = false;
  if (provided.length === expected.length) {
    try {
      valid = crypto.timingSafeEqual(
        Buffer.from(provided, 'utf8'),
        Buffer.from(expected, 'utf8')
      );
    } catch {
      valid = false;
    }
  }

  if (!valid) {
    entry.count++;
    attempts.set(ip, entry);
    return res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Admin access denied' }
    });
  }

  // Success — reset attempt counter
  attempts.delete(ip);
  next();
}

module.exports = adminAuth;
