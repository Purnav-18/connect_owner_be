const {
  getCatalog,
  getDistrictDetails,
  lookupPincode,
} = require('../services/indiaLocations');

function getLocationsCatalog(req, res) {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.json(getCatalog());
}

function getTalukas(req, res) {
  const district = typeof req.query.district === 'string' ? req.query.district.trim() : '';
  const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
  if (!district || district.length > 100) {
    return res.status(400).json({ error: 'District is required.' });
  }
  const details = getDistrictDetails(district, state);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.json(details);
}

async function getPincodeDetails(req, res) {
  const pincode = typeof req.params.pincode === 'string' ? req.params.pincode.trim() : '';
  if (!/^\d{6}$/.test(pincode)) {
    return res.status(400).json({ error: 'PIN code must be 6 digits.' });
  }

  const result = await lookupPincode(pincode);
  if (!result || result.error) {
    return res.status(404).json({ error: result?.error || 'PIN code not found.' });
  }

  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.json(result);
}

module.exports = {
  getLocationsCatalog,
  getPincodeDetails,
  getTalukas,
};
