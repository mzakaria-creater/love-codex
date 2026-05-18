const express = require('express');

const router = express.Router();

function buildDescriptor() {
  return {
    service: 'email',
    status: 'not_configured',
    endpoints: {
      send: {
        path: '/v1/email/send',
        method: 'POST'
      },
      inbox: {
        path: '/v1/email/inbox',
        method: 'GET'
      }
    }
  };
}

function notConfigured(res) {
  return res.status(501).json({
    success: false,
    error: {
      code: 'EMAIL_NOT_CONFIGURED',
      message: 'Email delivery is not configured on this API deployment'
    }
  });
}

router.get('/', (_req, res) => {
  res.status(200).json(buildDescriptor());
});

router.post('/send', (_req, res) => {
  return notConfigured(res);
});

router.get('/inbox', (_req, res) => {
  return notConfigured(res);
});

module.exports = router;
