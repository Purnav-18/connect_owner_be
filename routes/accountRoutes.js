const express = require('express');
const {
  activateAccount,
  getAccountBySerial,
} = require('../controllers/accountController');
const { createRateLimiter } = require('../middleware/security');

const router = express.Router();

const lookupLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'account-lookup',
  message: 'Too many CO ID lookup requests. Please wait a few minutes and try again.',
});

const activateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  keyPrefix: 'account-activate',
  message: 'Too many activation attempts. Please wait a few minutes and try again.',
});

router.get('/:serialNumber', lookupLimiter, getAccountBySerial);
router.post('/:serialNumber/activate', activateLimiter, activateAccount);

module.exports = router;
