// src/lib/tokens.js
// Access + Refresh JWT system with session binding

const crypto  = require('crypto');
const jwt     = require('jsonwebtoken');

const ACCESS_SECRET  = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET;

const ACCESS_TTL_SECONDS  = 30 * 24 * 60 * 60;  // 30 days
const REFRESH_TTL_SECONDS = 90 * 24 * 60 * 60;  // 90 days

// ── Generate tokens ────────────────────────────────────────────────
function generateAccessToken(payload) {
  return jwt.sign(
    { ...payload, type: 'access' },
    ACCESS_SECRET,
    { expiresIn: ACCESS_TTL_SECONDS, algorithm: 'HS256' }
  );
}

function generateRefreshToken(payload) {
  return jwt.sign(
    { ...payload, type: 'refresh', jti: crypto.randomUUID() },
    REFRESH_SECRET,
    { expiresIn: REFRESH_TTL_SECONDS, algorithm: 'HS256' }
  );
}

// ── Verify tokens ──────────────────────────────────────────────────
function verifyAccessToken(token) {
  return jwt.verify(token, ACCESS_SECRET);  // throws on invalid/expired
}

function verifyRefreshToken(token) {
  return jwt.verify(token, REFRESH_SECRET);
}

// ── Hash token for DB storage (never store raw JWT) ────────────────
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// ── Expiry helpers ─────────────────────────────────────────────────
function accessExpiresAt() {
  return new Date(Date.now() + ACCESS_TTL_SECONDS * 1000).toISOString();
}

function refreshExpiresAt() {
  return new Date(Date.now() + REFRESH_TTL_SECONDS * 1000).toISOString();
}

module.exports = {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  accessExpiresAt,
  refreshExpiresAt,
  ACCESS_TTL_SECONDS,
  REFRESH_TTL_SECONDS
};
