// src/routes/auth/merchant.js
// Merchant auth — Login + Refresh only
// Registration is handled by admin (/admin/merchant/create)

const express  = require('express');
const router   = express.Router();
const supabase = require('../../lib/supabase');
const { verifyPassword } = require('../../lib/password');
const { createSession, refreshSession, revokeSession, revokeAllSessions } = require('../../services/session');
const { merchantOnly } = require('../../middleware/jwtAuth');

function buildSessionPayload(accessToken, refreshToken) {
  return {
    access_token: accessToken,
    accessToken,
    refresh_token: refreshToken,
    refreshToken,
    access_expires_in: 2592000,
    accessExpiresIn: 2592000,
    refresh_expires_in: 7776000,
    refreshExpiresIn: 7776000,
    token_type: 'Bearer',
    tokenType: 'Bearer'
  };
}

router.get('/', (_req, res) => {
  return res.status(200).json({
    service: 'merchant_auth',
    endpoints: {
      login: '/v1/auth/merchant/login',
      refresh: '/v1/auth/merchant/refresh',
      logout: '/v1/auth/merchant/logout'
    }
  });
});

router.get('/login', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/auth/merchant/login',
    method: 'POST',
    required_fields: ['username', 'password']
  });
});

router.get('/refresh', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/auth/merchant/refresh',
    method: 'POST',
    required_fields: ['refresh_token']
  });
});

router.get('/logout', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/auth/merchant/logout',
    method: 'POST',
    required_headers: ['Authorization: Bearer <access_token>']
  });
});

// ── POST /auth/merchant/login ────────────────────────────────────────
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({
      success: false,
      error: { code: 'MISSING_FIELDS', message: 'username and password are required' }
    });
  }

  const { data: account } = await supabase
    .from('merchant_accounts')
    .select('id, mid, merchant_id, username, password_hash, is_active')
    .eq('username', username.toLowerCase().trim())
    .single();

  if (!account) {
    return res.status(401).json({
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' }
    });
  }

  if (!account.is_active) {
    return res.status(403).json({
      success: false,
      error: { code: 'ACCOUNT_INACTIVE', message: 'Account is deactivated — contact support' }
    });
  }

  const valid = await verifyPassword(password, account.password_hash);
  if (!valid) {
    return res.status(401).json({
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' }
    });
  }

  // Update last_login_at
  await supabase
    .from('merchant_accounts')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', account.id);

  const { accessToken, refreshToken, sessionId } = await createSession({
    entityType: 'merchant',
    entityId:   account.id,
    mid:        account.mid,
    username:   account.username,
    role:       'merchant',
    ip:         req.ip,
    userAgent:  req.headers['user-agent']
  });

  return res.status(200).json({
    success: true,
    session: buildSessionPayload(accessToken, refreshToken),
    merchant: {
      mid:        account.mid,
      username:   account.username,
      session_id: sessionId,
      sessionId
    }
  });
});

// ── POST /auth/merchant/refresh ──────────────────────────────────────
router.post('/refresh', async (req, res) => {
  const { refresh_token } = req.body;

  if (!refresh_token) {
    return res.status(400).json({
      success: false,
      error: { code: 'MISSING_TOKEN', message: 'refresh_token is required' }
    });
  }

  const result = await refreshSession(refresh_token, req.ip, req.headers['user-agent']);

  if (!result) {
    return res.status(401).json({
      success: false,
      error: { code: 'TOKEN_INVALID', message: 'Refresh token is invalid, expired, or already used' }
    });
  }

  return res.status(200).json({
    success: true,
    session: buildSessionPayload(result.accessToken, result.refreshToken)
  });
});

// ── POST /auth/merchant/logout ───────────────────────────────────────
router.post('/logout', merchantOnly, async (req, res) => {
  await revokeSession(req.rawToken);
  return res.status(200).json({ success: true, message: 'Logged out successfully' });
});

module.exports = router;
