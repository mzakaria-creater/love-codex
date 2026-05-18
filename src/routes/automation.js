const express = require('express');
const axios = require('axios');

const router = express.Router();

function pick(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function buildTransactionSummary(payload) {
  const transactionId = pick(payload.transaction_id, payload.transactionId, payload.id);
  const status = pick(payload.status, payload.transaction_status, payload.transactionStatus);
  const amount = pick(payload.amount, payload.total, payload.value);
  const currency = pick(payload.currency, payload.currency_code, payload.currencyCode, 'EGP');
  const merchantRef = pick(payload.merchant_ref, payload.merchantRef, payload.reference, payload.order_id, payload.orderId);
  const merchantName = pick(payload.merchant_name, payload.merchantName);
  const customerName = pick(payload.customer_name, payload.customerName, payload.customer?.name);

  return { transactionId, status, amount, currency, merchantRef, merchantName, customerName };
}

function buildTelegramText(payload) {
  const explicitMessage = pick(payload.message, payload.text, payload.notification_message, payload.notificationMessage);
  if (explicitMessage) return String(explicitMessage);

  const summary = buildTransactionSummary(payload);
  const lines = ['OnTarget transaction notification'];

  if (summary.transactionId) lines.push(`Transaction: ${summary.transactionId}`);
  if (summary.status) lines.push(`Status: ${summary.status}`);
  if (summary.amount) lines.push(`Amount: ${summary.amount} ${summary.currency || ''}`.trim());
  if (summary.merchantRef) lines.push(`Reference: ${summary.merchantRef}`);
  if (summary.merchantName) lines.push(`Merchant: ${summary.merchantName}`);
  if (summary.customerName) lines.push(`Customer: ${summary.customerName}`);

  return lines.join('\n');
}

async function dispatchTelegramNotification(payload, req) {
  const webhookUrl = pick(
    process.env.TELEGRAM_TRANSACTION_NOTIFICATION_WEBHOOK_URL,
    process.env.TELEGRAM_NOTIFICATION_WEBHOOK_URL,
    process.env.MAKE_TELEGRAM_TRANSACTION_WEBHOOK_URL
  );

  if (webhookUrl) {
    const response = await axios.post(webhookUrl, payload, {
      headers: {
        'Content-Type': 'application/json',
        'X-OnTarget-Source': 'api.ontarget-egy.com',
        'X-OnTarget-Route': req.originalUrl
      },
      timeout: 10000
    });

    return {
      delivered: true,
      target: 'webhook',
      statusCode: response.status
    };
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (botToken && chatId) {
    const response = await axios.post(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      chat_id: chatId,
      text: buildTelegramText(payload),
      disable_web_page_preview: true
    }, {
      headers: {
        'Content-Type': 'application/json'
      },
      timeout: 10000
    });

    return {
      delivered: true,
      target: 'telegram',
      statusCode: response.status
    };
  }

  return {
    delivered: false,
    target: 'none',
    statusCode: 202
  };
}

function buildDescriptor(req) {
  return {
    service: 'automation',
    route: req.originalUrl,
    endpoints: {
      telegram_transaction_notification: {
        path: req.baseUrl ? `${req.baseUrl}/telegram-transaction-notification` : '/make-server-2d6bf0c4/telegram-transaction-notification',
        method: 'POST',
        behavior: 'Accepts a JSON transaction payload and optionally forwards it to a configured webhook or Telegram bot'
      }
    },
    env_support: [
      'TELEGRAM_TRANSACTION_NOTIFICATION_WEBHOOK_URL',
      'TELEGRAM_NOTIFICATION_WEBHOOK_URL',
      'MAKE_TELEGRAM_TRANSACTION_WEBHOOK_URL',
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_CHAT_ID'
    ]
  };
}

router.get('/', (req, res) => {
  return res.status(200).json(buildDescriptor(req));
});

router.get('/telegram-transaction-notification', (req, res) => {
  return res.status(200).json({
    endpoint: `${req.baseUrl}/telegram-transaction-notification`,
    method: 'POST',
    accepted_content_types: ['application/json', 'application/x-www-form-urlencoded'],
    sample_fields: [
      'message',
      'transaction_id',
      'status',
      'amount',
      'currency',
      'merchant_ref',
      'merchant_name',
      'customer_name'
    ]
  });
});

router.post('/telegram-transaction-notification', async (req, res) => {
  const payload = req.body && typeof req.body === 'object' ? req.body : {};
  const receivedAt = new Date().toISOString();

  try {
    const delivery = await dispatchTelegramNotification(payload, req);

    console.log('Telegram transaction notification received', {
      route: req.originalUrl,
      delivered: delivery.delivered,
      target: delivery.target,
      receivedAt,
      summary: buildTransactionSummary(payload)
    });

    return res.status(delivery.delivered ? 200 : 202).json({
      success: true,
      route: req.originalUrl,
      received_at: receivedAt,
      delivered: delivery.delivered,
      target: delivery.target,
      status_code: delivery.statusCode,
      message: delivery.delivered
        ? 'Telegram transaction notification delivered'
        : 'Telegram transaction notification accepted but no downstream target is configured'
    });
  } catch (error) {
    console.error('Telegram transaction notification failed', {
      route: req.originalUrl,
      receivedAt,
      message: error.message
    });

    return res.status(502).json({
      success: false,
      error: {
        code: 'TELEGRAM_NOTIFICATION_FAILED',
        message: error.message || 'Failed to dispatch telegram transaction notification'
      },
      route: req.originalUrl,
      received_at: receivedAt
    });
  }
});

module.exports = router;
