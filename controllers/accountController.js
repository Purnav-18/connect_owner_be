const crypto = require('node:crypto');
const Account = require('../models/Account');
const SerialBatch = require('../models/SerialBatch');
const { getOrderSummaryStats } = require('./orderController');
const { getBackupSummaryStats, getDatabaseStorageStats } = require('./backupController');
const mongoose = require('mongoose');

const categories = ['vehicle', 'house', 'shop', 'doctor'];
const vehicleCategories = ['vehicle', 'car', 'bike'];
const acceptedCategories = ['vehicle', 'house', 'shop', 'doctor', 'car', 'bike'];
const weekDays = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

function capitalizeDay(day) {
  return day.charAt(0).toUpperCase() + day.slice(1);
}

function parseTimeMinutes(value) {
  const match = typeof value === 'string' ? value.trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/) : null;
  if (!match) {
    return null;
  }
  return Number.parseInt(match[1], 10) * 60 + Number.parseInt(match[2], 10);
}

function validateTimeRange(openValue, closeValue, dayLabel, periodLabel) {
  const open = typeof openValue === 'string' ? openValue.trim() : '';
  const close = typeof closeValue === 'string' ? closeValue.trim() : '';
  if (!open && !close) {
    return { open: '', close: '' };
  }
  if (!open || !close) {
    return { error: `Enter both start and end times for ${dayLabel} ${periodLabel}.` };
  }
  const openMinutes = parseTimeMinutes(open);
  const closeMinutes = parseTimeMinutes(close);
  if (openMinutes === null || closeMinutes === null) {
    return { error: `Enter valid HH:MM times for ${dayLabel} ${periodLabel}.` };
  }
  if (closeMinutes <= openMinutes) {
    return { error: `${dayLabel} ${periodLabel} end time must be after start time.` };
  }
  return { open, close };
}

function validateWeeklySchedule(rawSchedule) {
  if (rawSchedule === undefined || rawSchedule === null) {
    return { value: undefined };
  }
  if (!Array.isArray(rawSchedule)) {
    return { error: 'Weekly schedule must be an array of days.' };
  }

  const byDay = new Map();
  for (const item of rawSchedule) {
    if (item && typeof item === 'object' && weekDays.includes(item.day)) {
      byDay.set(item.day, item);
    }
  }

  let hasAnySlot = false;
  const normalized = [];
  for (const day of weekDays) {
    const entry = byDay.get(day) || {};
    const dayLabel = capitalizeDay(day);
    const morning = validateTimeRange(entry.morningOpen, entry.morningClose, dayLabel, 'morning');
    if (morning.error) {
      return { error: morning.error };
    }
    const evening = validateTimeRange(entry.eveningOpen, entry.eveningClose, dayLabel, 'evening');
    if (evening.error) {
      return { error: evening.error };
    }
    if (morning.open || evening.open) {
      hasAnySlot = true;
    }
    normalized.push({
      day,
      ...(morning.open ? { morningOpen: morning.open, morningClose: morning.close } : {}),
      ...(evening.open ? { eveningOpen: evening.open, eveningClose: evening.close } : {}),
    });
  }

  return { value: hasAnySlot ? normalized : undefined };
}

function getAccountStatus(account) {
  return account.status || (account.category ? 'active' : 'inactive');
}

function getAccountDetails(account, includePrivateDetails = false) {
  const hideAddress = Boolean(account.hideAddress);
  const exposeAddress = includePrivateDetails || !hideAddress;
  return {
    serialNumber: account.serialNumber,
    status: getAccountStatus(account),
    ...(includePrivateDetails ? { email: account.email } : {}),
    category: account.category,
    ownerName: account.ownerName,
    contactNumber: account.contactNumber,
    emergencyNumber: account.emergencyNumber,
    vehicleNumber: account.vehicleNumber,
    propertyNumber: account.propertyNumber,
    hideAddress,
    ...(account.activatedAt ? { activatedAt: account.activatedAt } : {}),
    websiteUrl: account.websiteUrl,
    ...(exposeAddress
      ? {
          propertyAddress: account.propertyAddress,
          addressLine: account.addressLine,
          state: account.state,
          district: account.district,
          taluka: account.taluka,
          pincode: account.pincode,
          locationUrl: account.locationUrl,
        }
      : {}),
    weeklySchedule: account.weeklySchedule,
  };
}

function getAdminAccountDetails(account) {
  return {
    ...getAccountDetails(account, true),
    createdAt: account.createdAt,
  };
}

function isRestrictedHostname(hostname) {
  const lower = String(hostname || '').toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(lower) || /^10\./.test(lower) || /^169\.254\./.test(lower)) {
    return true;
  }
  if (/^192\.168\./.test(lower)) {
    return true;
  }
  const match172 = lower.match(/^172\.(\d+)\./);
  if (match172) {
    const secondOctet = Number.parseInt(match172[1], 10);
    if (secondOctet >= 16 && secondOctet <= 31) {
      return true;
    }
  }
  return false;
}

function normalizeLocationUrl(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!trimmed) {
    return { value: '' };
  }
  if (trimmed.length > 2000) {
    return { error: 'Location URL must be 2000 characters or fewer.' };
  }

  let candidate = trimmed;
  const iframeSrcMatch = trimmed.match(/<iframe[^>]*\ssrc=["'](https?:\/\/[^"'\s>]+)["']/i);
  const embeddedUrlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  if (iframeSrcMatch) {
    candidate = iframeSrcMatch[1];
  } else if (embeddedUrlMatch && !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    candidate = embeddedUrlMatch[0];
  } else if (/^geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i.test(trimmed)) {
    const [, lat, lng] = trimmed.match(/^geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);
    candidate = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
  } else if (/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.test(trimmed)) {
    const [, lat, lng] = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    candidate = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
  } else if (/^(maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.|(?:www\.)?google\.[a-z.]+\/maps)/i.test(trimmed)) {
    candidate = `https://${trimmed}`;
  }

  try {
    const parsedUrl = new URL(candidate);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return { error: 'Location URL must start with http:// or https://.' };
    }
    if (parsedUrl.username || parsedUrl.password || isRestrictedHostname(parsedUrl.hostname)) {
      return { error: 'Enter a valid public Google Maps URL.' };
    }
    return { value: parsedUrl.toString() };
  } catch {
    return { error: 'Enter a valid Google Maps URL or Embed link.' };
  }
}

function normalizeWebsiteUrl(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!trimmed) {
    return { value: '' };
  }
  if (trimmed.length > 2000) {
    return { error: 'Website URL must be 2000 characters or fewer.' };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return { error: 'Website URL must start with http:// or https://.' };
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsedUrl = new URL(candidate);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      return { error: 'Website URL must start with http:// or https://.' };
    }
    if (parsedUrl.username || parsedUrl.password || isRestrictedHostname(parsedUrl.hostname)) {
      return { error: 'Enter a valid public website URL.' };
    }
    return { value: parsedUrl.toString() };
  } catch {
    return { error: 'Enter a valid website URL.' };
  }
}

function validateAccountDetails(body, serialNumber) {
  const category = typeof body.category === 'string' ? body.category : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim() : '';
  const contactNumber =
    typeof body.contactNumber === 'string' ? body.contactNumber.trim() : '';
  const emergencyNumber =
    typeof body.emergencyNumber === 'string' ? body.emergencyNumber.trim() : '';
  const vehicleNumber =
    typeof body.vehicleNumber === 'string' ? body.vehicleNumber.trim() : '';
  const propertyNumber =
    typeof body.propertyNumber === 'string' ? body.propertyNumber.trim() : '';
  const propertyAddress =
    typeof body.propertyAddress === 'string' ? body.propertyAddress.trim() : '';
  const addressLine =
    typeof body.addressLine === 'string' ? body.addressLine.trim() : '';
  const state = typeof body.state === 'string' ? body.state.trim() : '';
  const district = typeof body.district === 'string' ? body.district.trim() : '';
  const taluka = typeof body.taluka === 'string' ? body.taluka.trim() : '';
  const pincode = typeof body.pincode === 'string' ? body.pincode.trim() : '';
  const locationUrlInput =
    typeof body.locationUrl === 'string' ? body.locationUrl.trim() : '';
  const websiteUrlInput =
    typeof body.websiteUrl === 'string' ? body.websiteUrl.trim() : '';
  if (body.hideAddress !== undefined && typeof body.hideAddress !== 'boolean') {
    return { error: 'Address visibility setting must be true or false.' };
  }
  const hideAddress = Boolean(body.hideAddress);
  let locationUrl = '';
  let websiteUrl = '';
  let weeklySchedule;

  if (!acceptedCategories.includes(category)) {
    return { error: 'Choose vehicle, house, shop, or doctor.' };
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'Enter a valid email address.' };
  }
  if (!ownerName || ownerName.length > 100) {
    return { error: 'Owner name is required and must be 100 characters or fewer.' };
  }
  if (!/^\+?[0-9]{7,15}$/.test(contactNumber)) {
    return { error: 'Enter a contact number with 7 to 15 digits, optionally starting with +.' };
  }
  if (emergencyNumber && !/^\+?[0-9]{7,15}$/.test(emergencyNumber)) {
    return {
      error: 'Enter an emergency contact number with 7 to 15 digits, optionally starting with +.',
    };
  }
  if (addressLine.length > 200) {
    return { error: 'Address line must be 200 characters or fewer.' };
  }
  if (state.length > 100) {
    return { error: 'State must be 100 characters or fewer.' };
  }
  if (district.length > 100) {
    return { error: 'District must be 100 characters or fewer.' };
  }
  if (taluka.length > 100) {
    return { error: 'Taluka must be 100 characters or fewer.' };
  }
  if (pincode && !/^\d{6}$/.test(pincode)) {
    return { error: 'PIN code must be exactly 6 digits.' };
  }

  if (vehicleCategories.includes(category)) {
    if (!vehicleNumber || vehicleNumber.length > 30) {
      return { error: 'Vehicle registration number is required and must be 30 characters or fewer.' };
    }
  } else {
    if (propertyNumber.length > 50) {
      return { error: 'Property number must be 50 characters or fewer.' };
    }
    if (!propertyAddress || propertyAddress.length > 300) {
      return { error: 'Property address is required and must be 300 characters or fewer.' };
    }
    if (locationUrlInput) {
      const normalized = normalizeLocationUrl(locationUrlInput);
      if (normalized.error) {
        return { error: normalized.error };
      }
      locationUrl = normalized.value;
    }
    const scheduleValidation = validateWeeklySchedule(body.weeklySchedule);
    if (scheduleValidation.error) {
      return { error: scheduleValidation.error };
    }
    weeklySchedule = scheduleValidation.value;
  }

  if (category === 'doctor') {
    if (!websiteUrlInput) {
      return { error: 'Doctor website URL is required.' };
    }
    const normalizedWebsite = normalizeWebsiteUrl(websiteUrlInput);
    if (normalizedWebsite.error) {
      return { error: normalizedWebsite.error };
    }
    websiteUrl = normalizedWebsite.value;
  }

  return {
    value: {
      serialNumber,
      status: 'active',
      email,
      category,
      ownerName,
      contactNumber,
      emergencyNumber: emergencyNumber || undefined,
      vehicleNumber: vehicleCategories.includes(category) ? vehicleNumber : undefined,
      propertyNumber:
        ['house', 'shop', 'doctor'].includes(category) && propertyNumber ? propertyNumber : undefined,
      propertyAddress: ['house', 'shop', 'doctor'].includes(category) ? propertyAddress : undefined,
      addressLine: addressLine || undefined,
      state: state || undefined,
      district: district || undefined,
      taluka: taluka || undefined,
      pincode: pincode || undefined,
      locationUrl: ['house', 'shop', 'doctor'].includes(category) && locationUrl ? locationUrl : undefined,
      websiteUrl: category === 'doctor' ? websiteUrl : undefined,
      hideAddress,
      weeklySchedule: ['house', 'shop', 'doctor'].includes(category) ? weeklySchedule : undefined,
    },
  };
}

function buildUpdatePayload(details) {
  const setDetails = Object.fromEntries(
    Object.entries(details).filter(([key, value]) => key !== 'serialNumber' && value !== undefined),
  );
  const optionalUnsets = {
    ...(details.emergencyNumber ? {} : { emergencyNumber: 1 }),
    ...(details.addressLine ? {} : { addressLine: 1 }),
    ...(details.state ? {} : { state: 1 }),
    ...(details.district ? {} : { district: 1 }),
    ...(details.taluka ? {} : { taluka: 1 }),
    ...(details.pincode ? {} : { pincode: 1 }),
  };
  const unsetDetails = vehicleCategories.includes(details.category)
    ? {
        ...optionalUnsets,
        propertyNumber: 1,
        propertyAddress: 1,
        locationUrl: 1,
        websiteUrl: 1,
        weeklySchedule: 1,
      }
    : {
        ...optionalUnsets,
        vehicleNumber: 1,
        ...(details.locationUrl ? {} : { locationUrl: 1 }),
        ...(details.category === 'doctor'
          ? (details.websiteUrl ? {} : { websiteUrl: 1 })
          : { websiteUrl: 1 }),
        ...(details.weeklySchedule ? {} : { weeklySchedule: 1 }),
      };
  return { $set: setDetails, $unset: unsetDetails };
}

const RANDOM_CO_ID_MIN = 10_000_000;
const RANDOM_CO_ID_MAX = 100_000_000;

async function generateUniqueRandomCoIds(quantity) {
  const chosen = new Set();
  let attempts = 0;

  while (chosen.size < quantity && attempts < 20) {
    attempts += 1;
    const needed = quantity - chosen.size;
    const batchCandidates = new Set();

    while (batchCandidates.size < needed) {
      const candidate = String(crypto.randomInt(RANDOM_CO_ID_MIN, RANDOM_CO_ID_MAX));
      if (!chosen.has(candidate)) {
        batchCandidates.add(candidate);
      }
    }

    const candidateArray = Array.from(batchCandidates);
    const [existingInAccounts, existingInBatches] = await Promise.all([
      Account.distinct('serialNumber', {
        serialNumber: mongoose.trusted({ $in: candidateArray }),
      }),
      SerialBatch.distinct('serialNumbers', {
        serialNumbers: mongoose.trusted({ $in: candidateArray }),
      }),
    ]);
    const existingSet = new Set([
      ...existingInAccounts.map(String),
      ...existingInBatches.map(String),
    ]);

    for (const candidate of candidateArray) {
      if (!existingSet.has(candidate)) {
        chosen.add(candidate);
      }
    }
  }

  if (chosen.size < quantity) {
    throw new Error('Could not allocate enough unique random CO IDs. Please retry.');
  }

  return Array.from(chosen);
}

async function generateSerials(req, res) {
  const quantity = req.body?.quantity;
  const description =
    typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    return res.status(400).json({ error: 'Generate between 1 and 100 CO IDs at a time.' });
  }
  if (!description || description.length > 300) {
    return res.status(400).json({
      error: 'Enter a batch description with 1 to 300 characters.',
    });
  }

  let accounts;
  let batch;
  let serialRecords = [];

  for (let insertAttempt = 0; insertAttempt < 3; insertAttempt += 1) {
    const generatedIds = await generateUniqueRandomCoIds(quantity);
    serialRecords = generatedIds.map((serialNumber) => ({
      serialNumber,
      status: 'inactive',
    }));

    try {
      accounts = await Account.insertMany(serialRecords);
      break;
    } catch (error) {
      if (error?.code === 11000 && insertAttempt < 2) {
        continue;
      }
      throw error;
    }
  }

  try {
    batch = await SerialBatch.create({
      description,
      quantity,
      serialNumbers: accounts.map((account) => account.serialNumber),
    });
  } catch (error) {
    try {
      await Account.deleteMany({
        serialNumber: mongoose.trusted({
          $in: serialRecords.map((record) => record.serialNumber),
        }),
        status: 'inactive',
      });
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'CO ID batch creation failed and its inactive records could not be cleaned up.',
      );
    }
    throw error;
  }

  return res.status(201).json({
    status: 'created',
    accounts: accounts.map(getAdminAccountDetails),
    batch: {
      id: batch._id.toString(),
      description: batch.description,
      quantity: batch.quantity,
      serialNumbers: batch.serialNumbers,
      createdAt: batch.createdAt,
    },
  });
}

async function updateAccount(req, res) {
  const serialNumber = req.params.serialNumber.trim();
  if (!/^\d{1,32}$/.test(serialNumber)) {
    return res.status(400).json({ error: 'CO ID must contain 1 to 32 digits.' });
  }

  const body =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (
    typeof body.serialNumber === 'string' &&
    body.serialNumber.trim() !== serialNumber
  ) {
    return res.status(400).json({ error: 'A record CO ID cannot be changed.' });
  }

  const validation = validateAccountDetails(body, serialNumber);
  if (validation.error) {
    return res.status(400).json({ error: validation.error });
  }

  const account = await Account.findOneAndUpdate(
    {
      serialNumber,
      $or: [{ status: 'active' }, { status: mongoose.trusted({ $exists: false }) }],
    },
    buildUpdatePayload(validation.value),
    { returnDocument: 'after', runValidators: true },
  );

  if (!account) {
    return res.status(404).json({ error: 'No record was found for that CO ID.' });
  }
  return res.json({ status: 'updated', account: getAccountDetails(account, true) });
}

async function activateAccount(req, res) {
  const serialNumber = req.params.serialNumber.trim();
  if (!/^\d{1,32}$/.test(serialNumber)) {
    return res.status(400).json({ error: 'CO ID must contain 1 to 32 digits.' });
  }

  const body =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (
    typeof body.serialNumber === 'string' &&
    body.serialNumber.trim() !== serialNumber
  ) {
    return res.status(400).json({ error: 'A record CO ID cannot be changed.' });
  }

  const validation = validateAccountDetails(body, serialNumber);
  if (validation.error) {
    return res.status(400).json({ error: validation.error });
  }

  const updatePayload = buildUpdatePayload(validation.value);
  updatePayload.$set.activatedAt = new Date();

  const account = await Account.findOneAndUpdate(
    { serialNumber, status: 'inactive' },
    updatePayload,
    { returnDocument: 'after', runValidators: true },
  );

  if (!account) {
    const existingAccount = await Account.findOne({ serialNumber }).lean();
    if (!existingAccount) {
      return res.status(404).json({ error: 'No record was found for that CO ID.' });
    }
    return res.status(409).json({ error: 'This CO ID has already been activated.' });
  }

  return res.json({ status: 'activated', account: getAccountDetails(account) });
}

async function clearAccount(req, res) {
  const serialNumber = req.params.serialNumber.trim();
  if (!/^\d{1,32}$/.test(serialNumber)) {
    return res.status(400).json({ error: 'CO ID must contain 1 to 32 digits.' });
  }

  const account = await Account.findOneAndUpdate(
    {
      serialNumber,
      $or: [{ status: 'active' }, { status: mongoose.trusted({ $exists: false }) }],
    },
    {
      $set: { status: 'inactive' },
      $unset: {
        email: 1,
        category: 1,
        ownerName: 1,
        contactNumber: 1,
        emergencyNumber: 1,
        vehicleNumber: 1,
        propertyNumber: 1,
        propertyAddress: 1,
        addressLine: 1,
        state: 1,
        district: 1,
        taluka: 1,
        pincode: 1,
        locationUrl: 1,
        hideAddress: 1,
        activatedAt: 1,
        weeklySchedule: 1,
      },
    },
    { returnDocument: 'after' },
  );

  if (!account) {
    const existingAccount = await Account.findOne({ serialNumber }).lean();
    if (!existingAccount) {
      return res.status(404).json({ error: 'No record was found for that CO ID.' });
    }
    return res.status(409).json({ error: 'This CO ID is already inactive.' });
  }

  return res.json({ status: 'cleared', account: getAdminAccountDetails(account) });
}

async function deleteAccount(req, res) {
  const serialNumber = req.params.serialNumber.trim();
  if (!/^\d{1,32}$/.test(serialNumber)) {
    return res.status(400).json({ error: 'CO ID must contain 1 to 32 digits.' });
  }

  const account = await Account.findOneAndDelete({ serialNumber });
  if (!account) {
    return res.status(404).json({ error: 'No record was found for that CO ID.' });
  }
  return res.json({ status: 'deleted', serialNumber });
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAccountFilter(query = {}) {
  const filter = {};
  const status = typeof query.status === 'string' ? query.status.trim().toLowerCase() : '';
  const category = typeof query.category === 'string' ? query.category.trim().toLowerCase() : '';
  const rawSearch = typeof query.search === 'string' ? query.search.trim() : '';
  const search = rawSearch.slice(0, 100);

  if (status === 'inactive') {
    filter.status = 'inactive';
  } else if (status === 'active') {
    filter.status = mongoose.trusted({ $ne: 'inactive' });
  }

  if (category === 'vehicle') {
    filter.category = mongoose.trusted({ $in: vehicleCategories });
  } else if (acceptedCategories.includes(category)) {
    filter.category = category;
  }

  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [
      { serialNumber: pattern },
      { category: pattern },
      { ownerName: pattern },
      { email: pattern },
      { contactNumber: pattern },
      { emergencyNumber: pattern },
      { vehicleNumber: pattern },
      { propertyNumber: pattern },
      { propertyAddress: pattern },
      { addressLine: pattern },
      { state: pattern },
      { district: pattern },
      { taluka: pattern },
      { pincode: pattern },
      { locationUrl: pattern },
      { websiteUrl: pattern },
    ];
  }

  return filter;
}

function parsePositiveInt(value, fallback, max = 5000) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, max);
}

async function getAdminDashboard(req, res) {
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);

  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setUTCDate(startOfYesterday.getUTCDate() - 1);

  const startOfWeek = new Date(startOfToday);
  startOfWeek.setUTCDate(startOfWeek.getUTCDate() - 6);

  const accountFilter = buildAccountFilter(req.query);
  const limit = parsePositiveInt(req.query?.limit, 10);
  const requestedPage = parsePositiveInt(req.query?.page, 1, Number.MAX_SAFE_INTEGER);

  const batchLimit = parsePositiveInt(req.query?.batchLimit, 10);
  const requestedBatchPage = parsePositiveInt(req.query?.batchPage, 1, Number.MAX_SAFE_INTEGER);

  const [totalFiltered, totalBatches] = await Promise.all([
    Account.countDocuments(accountFilter),
    SerialBatch.countDocuments({}),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
  const page = Math.min(requestedPage, totalPages);
  const skip = (page - 1) * limit;

  const totalBatchPages = Math.max(1, Math.ceil(totalBatches / batchLimit));
  const batchPage = Math.min(requestedBatchPage, totalBatchPages);
  const batchSkip = (batchPage - 1) * batchLimit;

  const [accounts, batches, [counts = {}], orderSummary, backupSummary, storageStats] =
    await Promise.all([
    Account.find(accountFilter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SerialBatch.find({})
      .sort({ createdAt: -1, _id: -1 })
      .skip(batchSkip)
      .limit(batchLimit)
      .lean(),
    Account.aggregate([
      {
        $facet: {
          total: [{ $count: 'value' }],
          today: [
            { $match: { createdAt: { $gte: startOfToday } } },
            { $count: 'value' },
          ],
          yesterday: [
            {
              $match: {
                createdAt: { $gte: startOfYesterday, $lt: startOfToday },
              },
            },
            { $count: 'value' },
          ],
          thisWeek: [
            { $match: { createdAt: { $gte: startOfWeek } } },
            { $count: 'value' },
          ],
          byCategory: [
            { $group: { _id: '$category', value: { $sum: 1 } } },
          ],
        },
      },
    ]),
    getOrderSummaryStats(),
    getBackupSummaryStats(),
    getDatabaseStorageStats(),
  ]);
  const getCount = (period) => counts[period][0]?.value || 0;

  return res.json({
    accounts: accounts.map(getAdminAccountDetails),
    pagination: {
      page,
      limit,
      total: totalFiltered,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
    batches: batches.map((batch) => ({
      id: batch._id.toString(),
      description: batch.description,
      quantity: batch.quantity,
      serialNumbers: batch.serialNumbers,
      createdAt: batch.createdAt,
    })),
    batchPagination: {
      page: batchPage,
      limit: batchLimit,
      total: totalBatches,
      totalPages: totalBatchPages,
      hasNextPage: batchPage < totalBatchPages,
      hasPrevPage: batchPage > 1,
    },
    stats: {
      total: getCount('total'),
      today: getCount('today'),
      yesterday: getCount('yesterday'),
      thisWeek: getCount('thisWeek'),
      byCategory: categories.map((category) => ({
        category,
        count:
          category === 'vehicle'
            ? vehicleCategories.reduce(
                (sum, key) =>
                  sum + (counts.byCategory.find((item) => item._id === key)?.value || 0),
                0,
              )
            : counts.byCategory.find((item) => item._id === category)?.value || 0,
      })),
      orders: orderSummary,
      backups: backupSummary,
      storage: storageStats,
    },
  });
}

async function getAccountBySerial(req, res) {
  const serialNumber = req.params.serialNumber.trim();
  if (!/^\d{1,32}$/.test(serialNumber)) {
    return res.status(400).json({ error: 'CO ID must contain 1 to 32 digits.' });
  }

  const account = await Account.findOne({ serialNumber }).lean();
  if (!account) {
    return res.status(404).json({
      error: 'Record not found. Please check the CO ID and try again.',
    });
  }
  if (getAccountStatus(account) === 'inactive') {
    return res.json({
      account: {
        serialNumber: account.serialNumber,
        status: 'inactive',
      },
    });
  }

  return res.json({ account: getAccountDetails(account) });
}

module.exports = {
  activateAccount,
  clearAccount,
  deleteAccount,
  generateSerials,
  getAccountBySerial,
  getAdminDashboard,
  updateAccount,
};
