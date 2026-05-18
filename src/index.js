// src/index.js
require('dotenv').config();
const { validateStartupConfig } = require('./lib/config');

try {
  validateStartupConfig();
} catch (error) {
  console.error(`[startup] ${error.message}`);
  process.exit(1);
}

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const authRoutes     = require('./routes/auth/index');
const adminRoutes    = require('./routes/admin');
const automationRoutes = require('./routes/automation');
const checkoutRoutes = require('./routes/checkout');
const emailRoutes    = require('./routes/email');
const paymentRoutes  = require('./routes/payment');
const txRoutes       = require('./routes/transaction');

const app = express();
app.set('trust proxy', 1);

const allowedHeaders = [
  'Content-Type',
  'Authorization',
  'X-Admin-Secret',
  'X-API-Key',
  'X-Idempotency-Key',
  'X-Frontend-App'
];

function buildApiManifest() {
  return {
    service: 'OnTarget API',
    version: 'v1',
    status: 'ok',
    timestamp: new Date().toISOString(),
    endpoints: {
      root: '/',
      health: '/health',
      auth: '/v1/auth',
      auth_compat: '/auth',
      admin: '/v1/admin',
      admin_compat: '/admin',
      checkout: '/v1/checkout',
      checkout_compat: '/checkout',
      payment: '/v1/payment',
      payment_compat: '/payment',
      transaction: '/v1/transaction',
      transaction_compat: '/transaction',
      telegram_notification_compat: '/make-server-2d6bf0c4/telegram-transaction-notification',
      email: '/v1/email',
      email_compat: '/email'
    }
  };
}

// ============================================
// Security middleware
// ============================================
app.use(helmet());
// Admin: allow any origin (dashboard is a local HTML file — origin = null/file://)
// Other routes: restricted in production
app.use('/v1/admin', cors({
  origin: '*',
  methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
  allowedHeaders
}));

app.use(cors({
  origin: process.env.NODE_ENV === 'production'
    ? [process.env.CHECKOUT_BASE_URL, /\.ontarget-egy\.com$/, 'null']
    : '*',
  methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
  allowedHeaders
}));

// Rate limiting — 100 requests per 15 minutes per IP
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } }
}));

// Body parsing (express built-in)
// Note: /payment/submit uses multipart — handled by multer in that route
app.use((req, res, next) => {
  if (req.path === '/v1/payment/submit' || req.path === '/payment/submit') return next();
  express.json({ limit: '1mb' })(req, res, (jsonError) => {
    if (jsonError) return next(jsonError);
    express.urlencoded({ extended: true, limit: '1mb' })(req, res, next);
  });
});

// ============================================
// Routes
// ============================================
app.get('/', (req, res) => {
  res.json(buildApiManifest());
});

app.get('/v1', (req, res) => {
  res.json(buildApiManifest());
});

app.use('/auth',           authRoutes);
app.use('/admin',          adminRoutes);
app.use('/make-server-2d6bf0c4', automationRoutes);
app.use('/telegram',       automationRoutes);
app.use('/checkout',       checkoutRoutes);
app.use('/payment',        paymentRoutes);
app.use('/transaction',    txRoutes);
app.use('/email',          emailRoutes);
app.use('/v1/auth',        authRoutes);
app.use('/v1/admin',       adminRoutes);
app.use('/v1/automation',  automationRoutes);
app.use('/v1/checkout',    checkoutRoutes);
app.use('/v1/payment',     paymentRoutes);
app.use('/v1/transaction', txRoutes);
app.use('/v1/email',       emailRoutes);

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 404
app.use((req, res) => {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Endpoint not found' } });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error(err);
  if (err.message === 'File type not allowed') {
    return res.status(400).json({ success: false, error: { code: 'INVALID_FILE', message: err.message } });
  }
  if (err.code === 'CONFIG_VALIDATION_ERROR') {
    return res.status(503).json({
      success: false,
      error: {
        code: 'SERVICE_CONFIG_ERROR',
        message: err.message
      }
    });
  }
  res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Internal server error' } });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`OnTarget API running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV}`);
});
