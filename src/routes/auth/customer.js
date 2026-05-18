// src/routes/auth/customer.js
const express  = require('express');
const router   = express.Router();
const supabase = require('../../lib/supabase');
const { hashPassword, verifyPassword, validatePasswordStrength } = require('../../lib/password');
const { createSession, refreshSession, revokeSession, revokeAllSessions } = require('../../services/session');
const { customerOnly } = require('../../middleware/jwtAuth');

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
    service: 'customer_auth',
    endpoints: {
      register: '/v1/auth/customer/register',
      login: '/v1/auth/customer/login',
      refresh: '/v1/auth/customer/refresh',
      logout: '/v1/auth/customer/logout',
      me: '/v1/auth/customer/me'
    }
  });
});

router.get('/register', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/auth/customer/register',
    method: 'POST',
    required_fields: ['username', 'password']
  });
});

router.get('/login', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/auth/customer/login',
    method: 'POST',
    required_fields: ['username', 'password']
  });
});

router.get('/refresh', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/auth/customer/refresh',
    method: 'POST',
    required_fields: ['refresh_token']
  });
});

router.get('/logout', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/auth/customer/logout',
    method: 'POST',
    required_headers: ['Authorization: Bearer <access_token>']
  });
});

// ── POST /auth/customer/register ────────────────────────────────────
router.post('/register', async (req, res) => {
  const { username, password, full_name, phone } = req.body;

  if (!username || !password) {
    return res.status(400).json({
      success: false,
      error: { code: 'MISSING_FIELDS', message: 'username and password are required' }
    });
  }

  const pwErrors = validatePasswordStrength(password);
  if (pwErrors.length > 0) {
    return res.status(400).json({
      success: false,
      error: { code: 'WEAK_PASSWORD', message: 'Password must include: ' + pwErrors.join(', ') }
    });
  }

  const { data: existing } = await supabase
    .from('customer_accounts')
    .select('id')
    .eq('username', username.toLowerCase().trim())
    .single();

  if (existing) {
    return res.status(409).json({
      success: false,
      error: { code: 'USERNAME_TAKEN', message: 'Username already exists' }
    });
  }

  const passwordHash = await hashPassword(password);

  const { data: account, error } = await supabase
    .from('customer_accounts')
    .insert({
      username:      username.toLowerCase().trim(),
      password_hash: passwordHash,
      full_name:     full_name || null,
      phone:         phone || null
    })
    .select('id, username, full_name, created_at')
    .single();

  if (error) {
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Failed to create account' } });
  }

  return res.status(201).json({
    success: true,
    customer: {
      username:   account.username,
      full_name:  account.full_name,
      fullName:   account.full_name,
      created_at: account.created_at,
      createdAt:  account.created_at
    }
  });
});

// ── POST /auth/customer/login ────────────────────────────────────────
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({
      success: false,
      error: { code: 'MISSING_FIELDS', message: 'username and password are required' }
    });
  }

  const { data: account } = await supabase
    .from('customer_accounts')
    .select('id, username, full_name, password_hash, is_active')
    .eq('username', username.toLowerCase().trim())
    .single();

  if (!account || !(await verifyPassword(password, account.password_hash))) {
    return res.status(401).json({
      success: false,
      error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' }
    });
  }

  if (!account.is_active) {
    return res.status(403).json({
      success: false,
      error: { code: 'ACCOUNT_INACTIVE', message: 'Account is deactivated' }
    });
  }

  await supabase
    .from('customer_accounts')
    .update({ last_login_at: new Date().toISOString() })
    .eq('id', account.id);

  const { accessToken, refreshToken, sessionId } = await createSession({
    entityType: 'customer',
    entityId:   account.id,
    mid:        null,
    username:   account.username,
    role:       'customer',
    ip:         req.ip,
    userAgent:  req.headers['user-agent']
  });

  return res.status(200).json({
    success: true,
    session: buildSessionPayload(accessToken, refreshToken),
    customer: {
      username:   account.username,
      full_name:  account.full_name,
      fullName:   account.full_name,
      session_id: sessionId,
      sessionId
    }
  });
});

// ── POST /auth/customer/refresh ──────────────────────────────────────
router.post('/refresh', async (req, res) => {
  const { refresh_token } = req.body;
  if (!refresh_token) {
    return res.status(400).json({ success: false, error: { code: 'MISSING_TOKEN', message: 'refresh_token is required' } });
  }

  const result = await refreshSession(refresh_token, req.ip, req.headers['user-agent']);
  if (!result) {
    return res.status(401).json({ success: false, error: { code: 'TOKEN_INVALID', message: 'Refresh token is invalid, expired, or already used' } });
  }

  return res.status(200).json({
    success: true,
    session: buildSessionPayload(result.accessToken, result.refreshToken)
  });
});

// ── POST /auth/customer/logout ───────────────────────────────────────
router.post('/logout', customerOnly, async (req, res) => {
  await revokeSession(req.rawToken);
  return res.status(200).json({ success: true, message: 'Logged out successfully' });
});

// ── GET /auth/customer/me ────────────────────────────────────────────
router.get('/me', customerOnly, async (req, res) => {
  const { data: account } = await supabase
    .from('customer_accounts')
    .select('id, username, full_name, phone, last_login_at, created_at')
    .eq('id', req.auth.entity_id)
    .single();

  if (!account) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Account not found' } });
  }

  // Count transactions linked to this customer
  const { count } = await supabase
    .from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('customer_account_id', account.id);

  return res.status(200).json({
    success: true,
    customer: {
      username:          account.username,
      full_name:         account.full_name,
      fullName:          account.full_name,
      phone:             account.phone,
      total_transactions: count || 0,
      totalTransactions: count || 0,
      last_login_at:     account.last_login_at,
      lastLoginAt:       account.last_login_at,
      member_since:      account.created_at,
      memberSince:       account.created_at
    }
  });
});

module.exports = router;
