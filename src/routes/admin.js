// src/routes/admin.js
// Admin-only endpoints — protected by ADMIN_SECRET header
// Only YOU can call these. Never expose ADMIN_SECRET to merchants.

const express   = require('express');
const router    = express.Router();
const crypto    = require('crypto');
const supabase  = require('../lib/supabase');
const adminAuth = require('../middleware/adminAuth');
const { hashPassword } = require('../lib/password');

function getApiBaseUrl() {
  return (process.env.API_BASE_URL || 'https://api.ontarget-egy.com/v1').replace(/\/$/, '');
}

function normalizePath(path) {
  return path.startsWith('/') ? path : `/${path}`;
}

function stripBasePath(baseUrl, path) {
  const normalizedPath = normalizePath(path);

  try {
    const pathname = new URL(baseUrl).pathname.replace(/\/$/, '');

    if (!pathname || pathname === '/') return normalizedPath;
    if (normalizedPath === pathname) return '/';
    if (normalizedPath.startsWith(`${pathname}/`)) return normalizedPath.slice(pathname.length) || '/';
  } catch (_error) {
    return normalizedPath;
  }

  return normalizedPath;
}

function buildApiUrl(path) {
  const baseUrl = getApiBaseUrl();
  return `${baseUrl}${stripBasePath(baseUrl, path)}`;
}

function pick(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function buildWebhookConfig(callbackUrl) {
  return {
    endpoint: callbackUrl || null,
    callback_url: callbackUrl || null,
    callbackUrl: callbackUrl || null,
    signature_header: 'X-Signature',
    signatureHeader: 'X-Signature',
    event_header: 'X-OnTarget-Event',
    eventHeader: 'X-OnTarget-Event'
  };
}

// Apply admin guard to ALL routes in this file
router.use(adminAuth);

// ── POST /admin/merchant/create ──────────────────────────────────────
// You call this to onboard a new merchant
// Returns credentials to send to the merchant
router.post('/merchant/create', async (req, res) => {
  const {
    name,
    username,
    password,       // optional — auto-generated if not provided
    callback_url,
    callbackUrl
  } = req.body;
  const resolvedCallbackUrl = pick(callback_url, callbackUrl);

  if (!name || !username) {
    return res.status(400).json({
      success: false,
      error: { code: 'MISSING_FIELDS', message: 'name and username are required' }
    });
  }

  // Check username availability
  const { data: existing } = await supabase
    .from('merchant_accounts')
    .select('id')
    .eq('username', username.toLowerCase().trim())
    .single();

  if (existing) {
    return res.status(409).json({
      success: false,
      error: { code: 'USERNAME_TAKEN', message: `Username "${username}" is already taken` }
    });
  }

  // Auto-generate password if not provided
  const rawPassword = password || generateStrongPassword();
  const passwordHash = await hashPassword(rawPassword);

  // Generate API key + secret key
  const apiKey    = 'ot_live_'   + crypto.randomBytes(20).toString('hex');
  const secretKey = 'ot_secret_' + crypto.randomBytes(20).toString('hex');

  // Generate MID
  const { data: mid } = await supabase.rpc('generate_mid');

  // Create merchant row
  const { data: merchant, error: mErr } = await supabase
    .from('merchants')
    .insert({
      name,
      api_key:      apiKey,
      secret_key:   secretKey,
      callback_url: resolvedCallbackUrl || null,
      is_active:    true
    })
    .select('id, name')
    .single();

  if (mErr) {
    return res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to create merchant: ' + mErr.message }
    });
  }

  // Create merchant_account row
  const { data: account, error: aErr } = await supabase
    .from('merchant_accounts')
    .insert({
      mid,
      merchant_id:   merchant.id,
      username:      username.toLowerCase().trim(),
      password_hash: passwordHash
    })
    .select('id, mid, username')
    .single();

  if (aErr) {
    // Rollback merchant
    await supabase.from('merchants').delete().eq('id', merchant.id);
    return res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to create account: ' + aErr.message }
    });
  }

  // Return full credentials — send these to the merchant
  return res.status(201).json({
    success: true,
    message: 'Merchant created successfully. Send these credentials to the merchant.',
    credentials: {
      mid,
      username:      account.username,
      password:      rawPassword,     // plain — show once, then only hash is stored
      api_key:       apiKey,          // for direct API calls (legacy)
      secret_key:    secretKey,       // for webhook signature verification
      apiKey,
      secretKey,
      login_url:     buildApiUrl('/auth/merchant/login'),
      loginUrl:      buildApiUrl('/auth/merchant/login'),
      webhook_signature_header: 'X-Signature',
      webhookSignatureHeader: 'X-Signature',
      webhook_event_header: 'X-OnTarget-Event',
      webhookEventHeader: 'X-OnTarget-Event'
    },
    merchant: {
      id:           merchant.id,
      name:         merchant.name,
      callback_url: resolvedCallbackUrl || null,
      callbackUrl:  resolvedCallbackUrl || null,
      webhook:      buildWebhookConfig(resolvedCallbackUrl),
      created_at:   new Date().toISOString(),
      createdAt:    new Date().toISOString()
    }
  });
});

// ── GET /admin/merchants ─────────────────────────────────────────────
// List all merchants with their status
router.get('/merchants', async (req, res) => {
  const { data, error } = await supabase
    .from('merchant_accounts')
    .select(`
      mid, username, is_active, last_login_at, created_at,
      merchants ( name, api_key, callback_url, is_active )
    `)
    .order('created_at', { ascending: false });

  if (error) {
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: error.message } });
  }

  return res.status(200).json({
    success: true,
    count: data.length,
    merchants: data.map(m => ({
      mid:          m.mid,
      username:     m.username,
      name:         m.merchants?.name,
      api_key:      m.merchants?.api_key,
      apiKey:       m.merchants?.api_key,
      callback_url: m.merchants?.callback_url,
      callbackUrl:  m.merchants?.callback_url,
      webhook:      buildWebhookConfig(m.merchants?.callback_url),
      is_active:    m.merchants?.is_active,
      isActive:     m.merchants?.is_active,
      last_login_at: m.last_login_at,
      lastLoginAt:  m.last_login_at,
      created_at:   m.created_at,
      createdAt:    m.created_at
    }))
  });
});

// ── GET /admin/merchant/:mid ─────────────────────────────────────────
// Get single merchant details + their transactions summary
router.get('/merchant/:mid', async (req, res) => {
  const { mid } = req.params;

  const { data: account } = await supabase
    .from('merchant_accounts')
    .select(`mid, username, is_active, last_login_at, created_at, merchant_id,
             merchants ( name, api_key, secret_key, callback_url, is_active )`)
    .eq('mid', mid)
    .single();

  if (!account) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `MID ${mid} not found` } });
  }

  // Transaction summary
  const { data: txStats } = await supabase
    .from('transactions')
    .select('status')
    .eq('merchant_id', account.merchant_id);

  const summary = { total: 0, pending: 0, processing: 0, approved: 0, declined: 0, expired: 0 };
  (txStats || []).forEach(t => {
    summary.total++;
    summary[t.status] = (summary[t.status] || 0) + 1;
  });

  return res.status(200).json({
    success: true,
    merchant: {
      mid:          account.mid,
      username:     account.username,
      name:         account.merchants?.name,
      api_key:      account.merchants?.api_key,
      apiKey:       account.merchants?.api_key,
      secret_key:   account.merchants?.secret_key,
      secretKey:    account.merchants?.secret_key,
      callback_url: account.merchants?.callback_url,
      callbackUrl:  account.merchants?.callback_url,
      webhook:      buildWebhookConfig(account.merchants?.callback_url),
      is_active:    account.merchants?.is_active,
      isActive:     account.merchants?.is_active,
      last_login_at: account.last_login_at,
      lastLoginAt:  account.last_login_at,
      created_at:   account.created_at,
      createdAt:    account.created_at,
      transactions: summary
    }
  });
});

// ── POST /admin/merchant/:mid/reset-password ─────────────────────────
// Reset a merchant's password (you tell them the new one)
router.post('/merchant/:mid/reset-password', async (req, res) => {
  const { mid } = req.params;
  const new_password = pick(req.body.new_password, req.body.newPassword);

  const rawPassword = new_password || generateStrongPassword();
  const passwordHash = await hashPassword(rawPassword);

  const { data, error } = await supabase
    .from('merchant_accounts')
    .update({ password_hash: passwordHash, updated_at: new Date().toISOString() })
    .eq('mid', mid)
    .select('mid, username')
    .single();

  if (error || !data) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `MID ${mid} not found` } });
  }

  // Revoke all sessions for this merchant
  await supabase
    .from('sessions')
    .update({ is_revoked: true })
    .eq('entity_id', data.id);

  return res.status(200).json({
    success: true,
    message: 'Password reset. All sessions revoked. Send new password to merchant.',
    mid:          data.mid,
    username:     data.username,
    new_password: rawPassword,
    newPassword:  rawPassword
  });
});

// ── PATCH /admin/merchant/:mid/toggle ───────────────────────────────
// Activate or deactivate a merchant
router.patch('/merchant/:mid/toggle', async (req, res) => {
  const { mid } = req.params;
  const is_active = pick(req.body.is_active, req.body.isActive);

  if (typeof is_active !== 'boolean') {
    return res.status(400).json({ success: false, error: { code: 'MISSING_FIELDS', message: 'is_active (boolean) required' } });
  }

  const { data: account } = await supabase
    .from('merchant_accounts')
    .select('id, merchant_id')
    .eq('mid', mid)
    .single();

  if (!account) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `MID ${mid} not found` } });
  }

  // Update both merchant and merchant_accounts
  await supabase.from('merchants').update({ is_active }).eq('id', account.merchant_id);
  await supabase.from('merchant_accounts').update({ is_active }).eq('mid', mid);

  // Revoke all sessions if deactivating
  if (!is_active) {
    await supabase.from('sessions').update({ is_revoked: true }).eq('entity_id', account.id);
  }

  return res.status(200).json({
    success: true,
    mid,
    is_active,
    isActive: is_active,
    message: is_active ? 'Merchant activated' : 'Merchant deactivated and all sessions revoked'
  });
});

// ── GET /admin/transactions ──────────────────────────────────────────
// View all transactions across all merchants
router.get('/transactions', async (req, res) => {
  const { status, mid, limit = 50 } = req.query;

  let query = supabase
    .from('transactions')
    .select(`
      transaction_id, merchant_ref, amount, currency, status,
      created_at, updated_at, expires_at,
      merchants ( name ),
      payment_details ( customer_name, customer_account, customer_proof_url, submitted_by )
    `)
    .order('created_at', { ascending: false })
    .limit(Number(limit));

  if (status) query = query.eq('status', status);

  if (mid) {
    const { data: acc } = await supabase
      .from('merchant_accounts')
      .select('merchant_id')
      .eq('mid', mid)
      .single();
    if (acc) query = query.eq('merchant_id', acc.merchant_id);
  }

  const { data, error } = await query;

  if (error) {
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: error.message } });
  }

  return res.status(200).json({
    success: true,
    count: data.length,
    transactions: data
  });
});

// ── Helper: generate strong random password ──────────────────────────
function generateStrongPassword() {
  const upper   = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower   = 'abcdefghjkmnpqrstuvwxyz';
  const digits  = '23456789';
  const special = '!@#$%&*';
  const all     = upper + lower + digits + special;

  let pwd = '';
  pwd += upper[Math.floor(Math.random() * upper.length)];
  pwd += lower[Math.floor(Math.random() * lower.length)];
  pwd += digits[Math.floor(Math.random() * digits.length)];
  pwd += special[Math.floor(Math.random() * special.length)];

  for (let i = 4; i < 12; i++) {
    pwd += all[Math.floor(Math.random() * all.length)];
  }

  // Shuffle
  return pwd.split('').sort(() => Math.random() - 0.5).join('');
}

module.exports = router;
