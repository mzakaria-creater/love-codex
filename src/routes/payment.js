// src/routes/payment.js
const express = require('express');
const multer = require('multer');
const router = express.Router();
const supabase = require('../lib/supabase');
const { sendWebhook } = require('../services/webhook');

function pick(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

router.get('/', (_req, res) => {
  return res.status(200).json({
    service: 'payment',
    endpoints: {
      submit: {
        path: '/v1/payment/submit',
        method: 'POST',
        content_type: 'multipart/form-data'
      }
    }
  });
});

router.get('/submit', (_req, res) => {
  return res.status(200).json({
    endpoint: '/v1/payment/submit',
    method: 'POST',
    content_type: 'multipart/form-data',
    required_fields: ['transaction_id'],
    accepted_files: ['customer_proof', 'merchant_proof']
  });
});

// Multer: store in memory, then upload to Supabase Storage
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },  // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('File type not allowed'));
  }
});

// ============================================
// POST /payment/submit
// Called from the Checkout Page (no API key needed — uses transaction_id)
// Body: multipart/form-data
//   - transaction_id (required)
//   - submitted_by: 'customer' | 'merchant'
//   - customer_name, customer_account (if customer)
//   - notes
//   - customer_proof (file, if customer)
//   - merchant_proof (file, if merchant)
// ============================================
router.post('/submit', upload.fields([
  { name: 'customer_proof', maxCount: 1 },
  { name: 'merchant_proof', maxCount: 1 }
]), async (req, res) => {
  const transaction_id = pick(req.body.transaction_id, req.body.transactionId);
  const submitted_by = pick(req.body.submitted_by, req.body.submittedBy, 'customer');
  const customer_name = pick(req.body.customer_name, req.body.customerName);
  const customer_account = pick(req.body.customer_account, req.body.customerAccount);
  const notes = pick(req.body.notes, req.body.Notes);

  if (!transaction_id) {
    return res.status(400).json({
      success: false,
      error: { code: 'MISSING_TRANSACTION_ID', message: 'transaction_id is required' }
    });
  }

  // --- Fetch transaction ---
  const { data: transaction, error: txError } = await supabase
    .from('transactions')
    .select('*, merchants(*)')
    .eq('transaction_id', transaction_id)
    .single();

  if (txError || !transaction) {
    return res.status(404).json({
      success: false,
      error: { code: 'TRANSACTION_NOT_FOUND', message: 'Transaction not found' }
    });
  }

  // --- Check not expired ---
  if (new Date(transaction.expires_at) < new Date()) {
    await supabase
      .from('transactions')
      .update({ status: 'expired' })
      .eq('transaction_id', transaction_id);

    return res.status(410).json({
      success: false,
      error: { code: 'SESSION_EXPIRED', message: 'Payment session has expired' }
    });
  }

  // --- Upload image files to Supabase Storage ---
  let customerProofUrl = null;
  let merchantProofUrl = null;
  const timestamp = Date.now();

  if (req.files?.customer_proof?.[0]) {
    const file = req.files.customer_proof[0];
    const ext = file.mimetype.split('/')[1].replace('jpeg', 'jpg');
    const path = `customer/${transaction_id}/${timestamp}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('payment-proofs')
      .upload(path, file.buffer, {
        contentType: file.mimetype,
        upsert: true
      });

    if (!uploadError) {
      const { data: urlData } = supabase.storage
        .from('payment-proofs')
        .getPublicUrl(path);
      customerProofUrl = urlData.publicUrl;
    }
  }

  if (req.files?.merchant_proof?.[0]) {
    const file = req.files.merchant_proof[0];
    const ext = file.mimetype.split('/')[1].replace('jpeg', 'jpg');
    const path = `merchant/${transaction_id}/${timestamp}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('payment-proofs')
      .upload(path, file.buffer, {
        contentType: file.mimetype,
        upsert: true
      });

    if (!uploadError) {
      const { data: urlData } = supabase.storage
        .from('payment-proofs')
        .getPublicUrl(path);
      merchantProofUrl = urlData.publicUrl;
    }
  }

  // --- Upsert payment_details ---
  const updateData = {
    transaction_id,
    submitted_by,
    notes,
    updated_at: new Date().toISOString()
  };

  if (submitted_by === 'customer' || submitted_by === 'both') {
    updateData.customer_name = customer_name;
    updateData.customer_account = customer_account;
    updateData.raw_customer_data = {
      ...req.body,
      submitted_at: new Date().toISOString(),
      ip: req.ip
    };
    if (customerProofUrl) updateData.customer_proof_url = customerProofUrl;
  }

  if (submitted_by === 'merchant' || submitted_by === 'both') {
    updateData.raw_merchant_data = {
      ...req.body,
      submitted_at: new Date().toISOString()
    };
    if (merchantProofUrl) updateData.merchant_proof_url = merchantProofUrl;
  }

  const { data: paymentDetails, error: pdError } = await supabase
    .from('payment_details')
    .upsert(updateData, { onConflict: 'transaction_id' })
    .select()
    .single();

  if (pdError) {
    console.error('Payment details error:', pdError);
    return res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: 'Failed to save payment details' }
    });
  }

  // --- Update transaction to processing ---
  await supabase
    .from('transactions')
    .update({ status: 'processing' })
    .eq('transaction_id', transaction_id);

  const updatedTx = { ...transaction, status: 'processing' };

  // --- Send webhook to merchant (non-blocking) ---
  sendWebhook(transaction.merchants, updatedTx, paymentDetails).catch(console.error);

  return res.status(200).json({
    success: true,
    message: 'Payment details submitted successfully',
    transaction_id,
    transactionId: transaction_id,
    status: 'processing',
    customer_proof_url: customerProofUrl,
    customerProofUrl,
    merchant_proof_url: merchantProofUrl,
    merchantProofUrl,
    submitted_by,
    submittedBy: submitted_by,
    return_url: transaction.return_url || null,
    returnUrl: transaction.return_url || null
  });
});

module.exports = router;
