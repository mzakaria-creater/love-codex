// src/routes/checkout.js
const express = require('express');
const router = express.Router();
const supabase = require('../lib/supabase');
const auth = require('../middleware/auth');
const { generateTransactionId, getExpiry } = require('../lib/helpers');
const { sendWebhook } = require('../services/webhook');

function pick(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function toTrimmedString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function buildCheckoutDescriptor() {
  return {
    service: 'checkout',
    endpoints: {
      create: {
        path: '/v1/checkout/create',
        method: 'POST',
        auth: 'X-API-Key or Authorization: Bearer <api_key>'
      },
      sessions: {
        path: '/v1/checkout/sessions',
        method: 'POST',
        auth: 'X-API-Key or Authorization: Bearer <api_key>'
      },
      session_lookup: {
        path: '/v1/checkout/sessions/:id',
        method: 'GET',
        auth: 'X-API-Key or Authorization: Bearer <api_key>'
      }
    }
  };
}

function buildMerchantRef(req, merchant, metadata) {
  const rawIdempotencyKey = req.headers['x-idempotency-key'];
  const idempotencyKey = Array.isArray(rawIdempotencyKey) ? rawIdempotencyKey[0] : rawIdempotencyKey;
  const derived = pick(
    req.body.merchant_ref,
    req.body.merchantRef,
    req.body.reference,
    req.body.order_id,
    req.body.orderId,
    req.body.invoice_id,
    req.body.invoiceId,
    metadata.merchant_ref,
    metadata.merchantRef,
    metadata.reference,
    metadata.order_id,
    metadata.orderId,
    metadata.payment_link_slug,
    metadata.payment_link_id,
    idempotencyKey
  );

  if (typeof derived === 'string' && derived.trim()) {
    return derived.trim().slice(0, 120);
  }

  return `${merchant.id || 'merchant'}-${Date.now()}`;
}

function formatCheckoutResponse(transaction, compatibilityMode = false) {
  const publicId = transaction.transaction_id;
  const effectiveStatus =
    compatibilityMode && String(transaction.status || '').toLowerCase() === 'pending'
      ? 'created'
      : transaction.status;

  return {
    success: true,
    id: publicId,
    session_id: publicId,
    sessionId: publicId,
    checkout_token: publicId,
    checkoutToken: publicId,
    transaction_id: publicId,
    transactionId: publicId,
    merchant_ref: transaction.merchant_ref,
    merchantRef: transaction.merchant_ref,
    status: effectiveStatus,
    transaction_status: transaction.status,
    transactionStatus: transaction.status,
    amount: Number(transaction.amount),
    currency: transaction.currency,
    checkout_url: transaction.checkout_url,
    checkoutUrl: transaction.checkout_url,
    payment_url: transaction.checkout_url,
    paymentUrl: transaction.checkout_url,
    redirect_url: transaction.checkout_url,
    redirectUrl: transaction.checkout_url,
    iframe_url: transaction.iframe_url || null,
    iframeUrl: transaction.iframe_url || null,
    callback_url: transaction.callback_url || null,
    callbackUrl: transaction.callback_url || null,
    return_url: transaction.return_url || null,
    returnUrl: transaction.return_url || null,
    expires_at: transaction.expires_at,
    expiresAt: transaction.expires_at,
    created_at: transaction.created_at,
    createdAt: transaction.created_at
  };
}

function normalizeCreatePayload(req, merchant, compatibilityMode) {
  const customer = req.body.customer && typeof req.body.customer === 'object' && !Array.isArray(req.body.customer)
    ? req.body.customer
    : {};
  const metadata = req.body.metadata && typeof req.body.metadata === 'object' && !Array.isArray(req.body.metadata)
    ? req.body.metadata
    : req.body.metaData && typeof req.body.metaData === 'object' && !Array.isArray(req.body.metaData)
      ? req.body.metaData
      : {};

  const merchantRef = compatibilityMode
    ? buildMerchantRef(req, merchant, metadata)
    : toTrimmedString(pick(req.body.merchant_ref, req.body.merchantRef));

  return {
    merchantRef,
    amount: pick(req.body.amount, req.body.Amount),
    currency: pick(req.body.currency, req.body.Currency, 'EGP'),
    callbackUrl: pick(req.body.callback_url, req.body.callbackUrl, req.body.webhook_url, req.body.webhookUrl),
    returnUrl: pick(req.body.return_url, req.body.returnUrl, req.body.success_url, req.body.successUrl),
    cancelUrl: pick(req.body.cancel_url, req.body.cancelUrl),
    customerPhone: pick(req.body.customer_phone, req.body.customerPhone, customer.phone),
    customerName: pick(req.body.customer_name, req.body.customerName, customer.name),
    customerEmail: pick(req.body.customer_email, req.body.customerEmail, customer.email),
    description: pick(req.body.description, req.body.Description, req.body.title),
    metadata,
    locale: pick(req.body.locale, metadata.locale),
    paymentMethods: Array.isArray(req.body.payment_methods)
      ? req.body.payment_methods
      : Array.isArray(metadata.payment_methods)
        ? metadata.payment_methods
        : []
  };
}

async function createCheckout(req, res, compatibilityMode = false) {
  const merchant = req.merchant;
  const payload = normalizeCreatePayload(req, merchant, compatibilityMode);
  const {
    merchantRef,
    amount,
    currency,
    callbackUrl,
    returnUrl,
    cancelUrl,
    customerPhone,
    customerName,
    customerEmail,
    description,
    metadata,
    locale,
    paymentMethods
  } = payload;

  if (!merchantRef) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_REFERENCE', message: 'merchant_ref is required', field: 'merchant_ref' }
    });
  }

  if (!amount || isNaN(amount) || Number(amount) <= 0) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_AMOUNT', message: 'amount must be a positive number', field: 'amount' }
    });
  }

  const supportedCurrencies = ['EGP', 'USD', 'EUR'];
  if (!supportedCurrencies.includes(currency)) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_CURRENCY', message: `Unsupported currency. Use: ${supportedCurrencies.join(', ')}`, field: 'currency' }
    });
  }

  const { data: existing } = await supabase
    .from('transactions')
    .select('transaction_id, merchant_ref, amount, currency, status, checkout_url, iframe_url, callback_url, return_url, expires_at, created_at')
    .eq('merchant_id', merchant.id)
    .eq('merchant_ref', merchantRef)
    .maybeSingle();

  if (existing) {
    if (compatibilityMode) {
      return res.status(200).json(formatCheckoutResponse(existing, true));
    }

    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_REFERENCE', message: 'merchant_ref already exists', field: 'merchant_ref' }
    });
  }

  const transactionId = generateTransactionId();
  const expiresAt = getExpiry(60);
  const checkoutUrl = `${process.env.CHECKOUT_BASE_URL}/checkout/${transactionId}`;
  const iframeUrl = `${process.env.CHECKOUT_BASE_URL}/embed/${transactionId}`;

  const { data: transaction, error } = await supabase
    .from('transactions')
    .insert({
      transaction_id: transactionId,
      merchant_id: merchant.id,
      merchant_ref: merchantRef,
      amount: Number(amount),
      currency,
      callback_url: callbackUrl || merchant.callback_url,
      return_url: returnUrl,
      customer_phone: customerPhone,
      description,
      checkout_url: checkoutUrl,
      iframe_url: iframeUrl,
      expires_at: expiresAt,
      status: 'pending',
      raw_payload: {
        original_request: req.body,
        merchant_name: merchant.name,
        metadata: metadata || null,
        customer: {
          name: customerName || null,
          email: customerEmail || null,
          phone: customerPhone || null
        },
        payment_methods: paymentMethods,
        locale: locale || null,
        success_url: returnUrl || null,
        cancel_url: cancelUrl || null,
        ip: req.ip,
        user_agent: req.headers['user-agent']
      }
    })
    .select('transaction_id, merchant_ref, amount, currency, status, checkout_url, iframe_url, callback_url, return_url, expires_at, created_at')
    .single();

  if (error) {
    console.error('Create transaction error:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to create transaction' }
    });
  }

  sendWebhook(merchant, transaction).catch(console.error);

  return res.status(201).json(formatCheckoutResponse(transaction, compatibilityMode));
}

router.get('/', (_req, res) => {
  return res.status(200).json(buildCheckoutDescriptor());
});

router.get('/create', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/checkout/create',
    method: 'POST',
    required_headers: ['X-API-Key or Authorization: Bearer <api_key>'],
    required_fields: ['merchant_ref', 'amount', 'currency']
  });
});

router.get('/sessions', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/checkout/sessions',
    method: 'POST',
    required_headers: ['X-API-Key or Authorization: Bearer <api_key>'],
    accepted_fields: [
      'amount',
      'currency',
      'description',
      'customer',
      'payment_methods',
      'success_url',
      'cancel_url',
      'metadata'
    ]
  });
});

// ============================================
// POST /checkout/create
// ============================================
router.post('/create', auth, async (req, res) => createCheckout(req, res, false));
router.post('/sessions', auth, async (req, res) => createCheckout(req, res, true));

router.get('/sessions/:id', auth, async (req, res) => {
  const sessionId = toTrimmedString(req.params.id);

  if (!sessionId) {
    return res.status(400).json({
      success: false,
      error: { code: 'MISSING_PARAM', message: 'id is required' }
    });
  }

  const { data: transaction, error } = await supabase
    .from('transactions')
    .select('transaction_id, merchant_ref, amount, currency, status, checkout_url, iframe_url, callback_url, return_url, expires_at, created_at')
    .eq('merchant_id', req.merchant.id)
    .eq('transaction_id', sessionId)
    .maybeSingle();

  if (error || !transaction) {
    return res.status(404).json({
      success: false,
      error: { code: 'TRANSACTION_NOT_FOUND', message: 'Transaction not found' }
    });
  }

  return res.status(200).json(formatCheckoutResponse(transaction, true));
});

module.exports = router;
