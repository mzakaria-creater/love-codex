// src/middleware/auth.js
const supabase = require('../lib/supabase');

async function authMiddleware(req, res, next) {
  const authHeader = req.headers['authorization'];
  const directApiKey = req.headers['x-api-key'];

  const apiKey = directApiKey || (authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.replace('Bearer ', '').trim()
    : null);

  if (!apiKey) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Missing Authorization Bearer token or X-API-Key header' }
    });
  }

  const { data: merchant, error } = await supabase
    .from('merchants')
    .select('id, name, api_key, secret_key, callback_url, is_active')
    .eq('api_key', apiKey)
    .single();

  if (error || !merchant) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Invalid API key' }
    });
  }

  if (!merchant.is_active) {
    return res.status(403).json({
      success: false,
      error: { code: 'MERCHANT_INACTIVE', message: 'Merchant account is inactive' }
    });
  }

  req.merchant = merchant;
  next();
}

module.exports = authMiddleware;
