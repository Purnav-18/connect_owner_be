const express = require('express');
const { createOrder, getOrderHistory } = require('../controllers/orderController');
const { createRateLimiter } = require('../middleware/security');

const router = express.Router();

const orderHistoryLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 40,
  keyPrefix: 'order-history',
  message: 'Too many order lookup requests. Please wait a few minutes and try again.',
});

const createOrderLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'order-create',
  message: 'Too many orders placed from this network. Please wait a few minutes and try again.',
});

router.get('/history', orderHistoryLimiter, getOrderHistory);
router.post('/', createOrderLimiter, createOrder);

module.exports = router;
