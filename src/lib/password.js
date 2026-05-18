// src/lib/password.js
const bcrypt = require('bcrypt');

const ROUNDS = 12;

async function hashPassword(plain) {
  return bcrypt.hash(plain, ROUNDS);
}

async function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

// Validate password strength
function validatePasswordStrength(password) {
  const errors = [];
  if (!password || password.length < 8)          errors.push('8 characters minimum');
  if (!/[A-Z]/.test(password))                   errors.push('at least one uppercase letter');
  if (!/[a-z]/.test(password))                   errors.push('at least one lowercase letter');
  if (!/[0-9]/.test(password))                   errors.push('at least one number');
  if (!/[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/.test(password))
                                                  errors.push('at least one special character');
  return errors;
}

module.exports = { hashPassword, verifyPassword, validatePasswordStrength };
