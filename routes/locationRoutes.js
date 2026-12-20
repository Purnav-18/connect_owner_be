const express = require('express');
const {
  getLocationsCatalog,
  getPincodeDetails,
  getTalukas,
} = require('../controllers/locationController');
const { createRateLimiter } = require('../middleware/security');

const router = express.Router();

const locationLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 200,
  keyPrefix: 'locations',
  message: 'Too many location lookups. Please wait a moment and try again.',
});

router.get('/catalog', locationLimiter, getLocationsCatalog);
router.get('/talukas', locationLimiter, getTalukas);
router.get('/pincode/:pincode', locationLimiter, getPincodeDetails);

module.exports = router;
