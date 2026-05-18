// src/routes/transaction.js  (FINAL — includes public route)
const express = require('express');
const router = express.Router();
const supabase = require('../lib/supabase');
const auth = require('../middleware/auth');

function pick(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function formatPaymentDetails(details) {
  if (!details) return null;

  return {
    customer_name: details.customer_name,
    customerName: details.customer_name,
    customer_account: details.customer_account,
    customerAccount: details.customer_account,
    customer_proof_url: details.customer_proof_url,
    customerProofUrl: details.customer_proof_url,
    merchant_proof_url: details.merchant_proof_url,
    merchantProofUrl: details.merchant_proof_url,
    submitted_by: details.submitted_by,
    submittedBy: details.submitted_by,
    notes: details.notes,
    submitted_at: details.created_at,
    submittedAt: details.created_at
  };
}

function formatTransaction(transaction) {
  return {
    ...transaction,
    transactionId: transaction.transaction_id,
    merchantRef: transaction.merchant_ref,
    returnUrl: transaction.return_url || null,
    expiresAt: transaction.expires_at,
    createdAt: transaction.created_at,
    updatedAt: transaction.updated_at || null,
    customerPhone: transaction.customer_phone || null
  };
}

router.get('/', (_req, res) => {
  return res.status(200).json({
    service: 'transaction',
    endpoints: {
      public: {
        path: '/v1/transaction/public',
        method: 'GET'
      },
      status_get: {
        path: '/v1/transaction/status',
        method: 'GET',
        auth: 'X-API-Key or Authorization: Bearer <api_key>'
      },
      status_patch: {
        path: '/v1/transaction/status',
        method: 'PATCH',
        auth: 'X-API-Key or Authorization: Bearer <api_key>'
      }
    }
  });
});

// ============================================
// GET /transaction/public?transaction_id=TRX-...
// NO auth — used by checkout page
// ============================================
router.get('/public', async (req, res) => {
  const transaction_id = pick(req.query.transaction_id, req.query.transactionId);
  if (!transaction_id) {
    return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'transaction_id is required' } });
  }

  const { data: transaction, error } = await supabase
    .from('transactions')
    .select('transaction_id, merchant_ref, amount, currency, status, description, expires_at, return_url, created_at')
    .eq('transaction_id', transaction_id)
    .single();

  if (error || !transaction) {
    return res.status(404).json({ success: false, error: { code: 'TRANSACTION_NOT_FOUND', message: 'Transaction not found' } });
  }

  if (new Date(transaction.expires_at) < new Date() && transaction.status === 'pending') {
    await supabase.from('transactions').update({ status: 'expired' }).eq('transaction_id', transaction_id);
    transaction.status = 'expired';
  }

  return res.status(200).json({ success: true, transaction: formatTransaction(transaction) });
});

// ============================================
// GET /transaction/status?transaction_id=TRX-...
// Requires API key auth
// ============================================
router.get('/status', auth, async (req, res) => {
  const transaction_id = pick(req.query.transaction_id, req.query.transactionId);
  if (!transaction_id) {
    return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'transaction_id is required' } });
  }

  const { data: transaction, error } = await supabase
    .from('transactions')
    .select('*, payment_details(*)')
    .eq('transaction_id', transaction_id)
    .eq('merchant_id', req.merchant.id)
    .single();

  if (error || !transaction) {
    return res.status(404).json({ success: false, error: { code: 'TRANSACTION_NOT_FOUND', message: 'Transaction not found' } });
  }

  return res.status(200).json({
    success: true,
    transaction: {
      transaction_id: transaction.transaction_id,
      transactionId: transaction.transaction_id,
      merchant_ref: transaction.merchant_ref,
      merchantRef: transaction.merchant_ref,
      status: transaction.status,
      amount: transaction.amount,
      currency: transaction.currency,
      description: transaction.description,
      customer_phone: transaction.customer_phone,
      customerPhone: transaction.customer_phone,
      expires_at: transaction.expires_at,
      expiresAt: transaction.expires_at,
      created_at: transaction.created_at,
      createdAt: transaction.created_at,
      updated_at: transaction.updated_at,
      updatedAt: transaction.updated_at,
      payment_details: formatPaymentDetails(transaction.payment_details?.[0]),
      paymentDetails: formatPaymentDetails(transaction.payment_details?.[0])
    }
  });
});

// ============================================
// PATCH /transaction/status — approve or decline
// ============================================
router.patch('/status', auth, async (req, res) => {
  const transaction_id = pick(req.body.transaction_id, req.body.transactionId);
  const status = pick(req.body.status, req.body.transactionStatus);
  if (!transaction_id) {
    return res.status(400).json({ success: false, error: { code: 'MISSING_PARAM', message: 'transaction_id is required' } });
  }
  if (!['approved','declined'].includes(status)) {
    return res.status(400).json({ success: false, error: { code: 'INVALID_STATUS', message: 'Status must be approved or declined' } });
  }

  const { data: transaction, error } = await supabase
    .from('transactions')
    .update({ status })
    .eq('transaction_id', transaction_id)
    .eq('merchant_id', req.merchant.id)
    .select('*, payment_details(*)')
    .single();

  if (error || !transaction) {
    return res.status(404).json({ success: false, error: { code: 'TRANSACTION_NOT_FOUND', message: 'Transaction not found' } });
  }

  const { sendWebhook } = require('../services/webhook');
  sendWebhook(req.merchant, transaction, transaction.payment_details?.[0]).catch(console.error);

  return res.status(200).json({
    success: true,
    transaction_id,
    transactionId: transaction_id,
    status,
    updated_at: transaction.updated_at,
    updatedAt: transaction.updated_at
  });
});

module.exports = router;
