const express = require('express');
const mongoose = require('mongoose');

const { applyAllowedCors, sanitizeRequestInput, securityHeaders } = require('./middleware/security');
const accountRoutes = require('./routes/accountRoutes');
const adminRoutes = require('./routes/adminRoutes');
const locationRoutes = require('./routes/locationRoutes');
const orderRoutes = require('./routes/orderRoutes');

mongoose.set('sanitizeFilter', true);

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  app.use(securityHeaders);
  app.use(applyAllowedCors);
  app.use('/api/admin/restore/import', express.json({ limit: '5mb' }));
  app.use(express.json({ limit: '16kb' }));
  app.use(sanitizeRequestInput);

  app.get('/api/health', (req, res) => {
    const dbReadyState = mongoose.connection?.readyState;
    return res.json({
      ok: true,
      service: 'connect-backend',
      database: dbReadyState === 1 ? 'connected' : 'disconnected',
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  app.use('/api/accounts', accountRoutes);
  app.use('/api/locations', locationRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/admin', adminRoutes);

  app.use('/api', (req, res) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((error, req, res, next) => {
    if (error?.type === 'entity.parse.failed' || error instanceof SyntaxError) {
      return res.status(400).json({ error: 'Invalid JSON payload.' });
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request payload is too large.' });
    }
    console.error('Request failed:', error);
    if (res.headersSent) {
      return next(error);
    }
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });

  return app;
}

module.exports = { createApp };
