// src/routes/auth/index.js
const express  = require('express');
const router   = express.Router();

router.get('/', (_req, res) => {
  res.status(200).json({
    service: 'auth',
    merchant_login: '/v1/auth/merchant/login',
    merchant_refresh: '/v1/auth/merchant/refresh',
    customer_login: '/v1/auth/customer/login',
    compatibility_login: '/auth/merchant/login'
  });
});

router.use('/merchant', require('./merchant'));
router.use('/customer', require('./customer'));

module.exports = router;
