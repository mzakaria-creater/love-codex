// src/lib/helpers.js
const crypto = require('crypto');

/**
 * Generate a unique transaction ID
 * Format: TRX-YYYYMMDD-XXXXXXXX
 */
function generateTransactionId() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.random().toString(36).substring(2, 10).toUpperCase();
  return `TRX-${date}-${random}`;
}

/**
 * Generate SHA-256 signature for webhook payload
 * Fields: transaction_id|status|amount|secret_key
 */
function generateWebhookSignature(transactionId, status, amount, secretKey) {
  const payload = `${transactionId}|${status}|${amount}|${secretKey}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Verify incoming webhook signature (for testing)
 */
function verifySignature(transactionId, status, amount, secretKey, receivedSig) {
  const expected = generateWebhookSignature(transactionId, status, amount, secretKey);
  return crypto.timingSafeEqual(
    Buffer.from(expected, 'hex'),
    Buffer.from(receivedSig, 'hex')
  );
}

/**
 * Calculate expiry (default: 1 hour from now)
 */
function getExpiry(minutes = 60) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

module.exports = {
  generateTransactionId,
  generateWebhookSignature,
  verifySignature,
  getExpiry
};
