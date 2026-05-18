// src/middleware/jwtAuth.js
// Replaces the old API-key-only auth for merchant/customer routes

const { validateAccessToken } = require('../services/session');

// ── Generic JWT guard ─────────────────────────────────────────────
async function jwtAuth(req, res, next) {
  const authHeader = req.headers['authorization'];

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Missing or malformed Authorization header' }
    });
  }

  const rawToken = authHeader.replace('Bearer ', '').trim();
  const decoded  = await validateAccessToken(rawToken);

  if (!decoded) {
    return res.status(401).json({
      success: false,
      error: { code: 'TOKEN_INVALID', message: 'Token is invalid, expired, or revoked' }
    });
  }

  req.auth = decoded;   // { entity_type, entity_id, mid, username, role }
  req.rawToken = rawToken;
  next();
}

// ── Merchant-only guard ───────────────────────────────────────────
async function merchantOnly(req, res, next) {
  await jwtAuth(req, res, async () => {
    if (req.auth.entity_type !== 'merchant') {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Merchant access required' }
      });
    }
    next();
  });
}

// ── Customer-only guard ───────────────────────────────────────────
async function customerOnly(req, res, next) {
  await jwtAuth(req, res, async () => {
    if (req.auth.entity_type !== 'customer') {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Customer access required' }
      });
    }
    next();
  });
}

module.exports = { jwtAuth, merchantOnly, customerOnly };
