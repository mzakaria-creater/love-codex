// src/services/webhook.js
const axios = require('axios');
const supabase = require('../lib/supabase');
const { generateWebhookSignature } = require('../lib/helpers');

/**
 * Send webhook notification to merchant's callback_url
 * Retries up to 3 times on failure
 */
async function sendWebhook(merchant, transaction, paymentDetails = null) {
  const signature = generateWebhookSignature(
    transaction.transaction_id,
    transaction.status,
    transaction.amount,
    merchant.secret_key
  );

  const callbackUrl = transaction.callback_url || merchant.callback_url;
  if (!callbackUrl) return;

  const payload = {
    event: `payment.${transaction.status}`,
    transaction_id: transaction.transaction_id,
    merchant_id: merchant.id,
    merchant_ref: transaction.merchant_ref,
    status: transaction.status,
    amount: transaction.amount,
    currency: transaction.currency,
    timestamp: new Date().toISOString(),
    signature,

    // Full raw data
    raw: {
      transaction: {
        description: transaction.description,
        customer_phone: transaction.customer_phone,
        created_at: transaction.created_at,
        updated_at: transaction.updated_at,
        raw_payload: transaction.raw_payload
      },
      payment_details: paymentDetails ? {
        customer_name: paymentDetails.customer_name,
        customer_account: paymentDetails.customer_account,
        customer_proof_url: paymentDetails.customer_proof_url,
        merchant_proof_url: paymentDetails.merchant_proof_url,
        submitted_by: paymentDetails.submitted_by,
        notes: paymentDetails.notes,
        raw_customer_data: paymentDetails.raw_customer_data,
        raw_merchant_data: paymentDetails.raw_merchant_data,
        created_at: paymentDetails.created_at
      } : null
    }
  };

  let responseStatus = null;
  let responseBody = null;

  // Try up to 3 times
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await axios.post(callbackUrl, payload, {
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': signature,
          'X-OnTarget-Event': `payment.${transaction.status}`,
          'User-Agent': 'OnTarget-Webhook/1.0'
        },
        timeout: 10000  // 10 seconds
      });
      responseStatus = response.status;
      responseBody = JSON.stringify(response.data).slice(0, 500);
      break;  // success — stop retrying
    } catch (err) {
      responseStatus = err.response?.status || 0;
      responseBody = err.message;
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, attempt * 2000));  // wait 2s, 4s
      }
    }
  }

  // Log the webhook attempt
  await supabase.from('webhook_logs').insert({
    transaction_id: transaction.transaction_id,
    merchant_id: merchant.id,
    event: `payment.${transaction.status}`,
    payload,
    response_status: responseStatus,
    response_body: responseBody
  });
}

module.exports = { sendWebhook };
