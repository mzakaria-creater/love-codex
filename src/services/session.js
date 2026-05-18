// src/services/session.js
// All session DB operations — create, validate, refresh, revoke

const supabase = require('../lib/supabase');
const {
  generateAccessToken, generateRefreshToken,
  verifyRefreshToken, hashToken,
  accessExpiresAt, refreshExpiresAt
} = require('../lib/tokens');

// ── Create brand-new session (on login) ────────────────────────────
async function createSession({ entityType, entityId, mid, username, role, ip, userAgent }) {
  const payload = { entity_type: entityType, entity_id: entityId, mid, username, role };

  const accessToken  = generateAccessToken(payload);
  const refreshToken = generateRefreshToken(payload);

  const { data, error } = await supabase
    .from('sessions')
    .insert({
      entity_type:        entityType,
      entity_id:          entityId,
      access_token_hash:  hashToken(accessToken),
      refresh_token_hash: hashToken(refreshToken),
      access_expires_at:  accessExpiresAt(),
      refresh_expires_at: refreshExpiresAt(),
      ip_address:         ip,
      user_agent:         userAgent,
      is_revoked:         false
    })
    .select('id')
    .single();

  if (error) throw new Error('Failed to create session: ' + error.message);

  return { accessToken, refreshToken, sessionId: data.id };
}

// ── Validate access token + check session in DB ────────────────────
async function validateAccessToken(rawToken) {
  const { verifyAccessToken } = require('../lib/tokens');

  let decoded;
  try {
    decoded = verifyAccessToken(rawToken);
  } catch {
    return null;  // expired or invalid JWT
  }

  const tokenHash = hashToken(rawToken);

  const { data: session } = await supabase
    .from('sessions')
    .select('id, is_revoked, access_expires_at')
    .eq('access_token_hash', tokenHash)
    .single();

  if (!session || session.is_revoked) return null;
  if (new Date(session.access_expires_at) < new Date()) return null;

  // Touch last_used_at (non-blocking)
  supabase
    .from('sessions')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', session.id)
    .then(() => {})
    .catch(() => {});

  return decoded;
}

// ── Refresh: swap refresh token → new access + refresh tokens ──────
async function refreshSession(rawRefreshToken, ip, userAgent) {
  let decoded;
  try {
    decoded = verifyRefreshToken(rawRefreshToken);
  } catch {
    return null;
  }

  const tokenHash = hashToken(rawRefreshToken);

  const { data: session } = await supabase
    .from('sessions')
    .select('*')
    .eq('refresh_token_hash', tokenHash)
    .single();

  if (!session || session.is_revoked) return null;
  if (new Date(session.refresh_expires_at) < new Date()) return null;

  // Revoke old session (rotation — one-time use refresh tokens)
  await supabase
    .from('sessions')
    .update({ is_revoked: true })
    .eq('id', session.id);

  // Issue new session
  const payload = {
    entityType: decoded.entity_type,
    entityId:   decoded.entity_id,
    mid:        decoded.mid,
    username:   decoded.username,
    role:       decoded.role
  };

  return createSession({ ...payload, ip, userAgent });
}

// ── Revoke single session (logout) ────────────────────────────────
async function revokeSession(rawAccessToken) {
  const tokenHash = hashToken(rawAccessToken);
  await supabase
    .from('sessions')
    .update({ is_revoked: true })
    .eq('access_token_hash', tokenHash);
}

// ── Revoke ALL sessions for an entity (logout everywhere) ─────────
async function revokeAllSessions(entityId) {
  await supabase
    .from('sessions')
    .update({ is_revoked: true })
    .eq('entity_id', entityId)
    .eq('is_revoked', false);
}

// ── Clean expired sessions (run periodically) ─────────────────────
async function purgeExpiredSessions() {
  const { count } = await supabase
    .from('sessions')
    .delete({ count: 'exact' })
    .lt('refresh_expires_at', new Date().toISOString());
  return count;
}

module.exports = {
  createSession,
  validateAccessToken,
  refreshSession,
  revokeSession,
  revokeAllSessions,
  purgeExpiredSessions
};
