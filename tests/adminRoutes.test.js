const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');

const originalAdminUsername = process.env.ADMIN_USERNAME;
const originalAdminPassword = process.env.ADMIN_PASSWORD;
process.env.ADMIN_USERNAME = 'test-admin';
process.env.ADMIN_PASSWORD = 'test-password';

const Account = require('../models/Account');
const BackupHistory = require('../models/BackupHistory');
const Order = require('../models/Order');
const SerialBatch = require('../models/SerialBatch');
const SerialSequence = require('../models/SerialSequence');
const { createApp } = require('../app');

const originalFindOne = Account.findOne;
const originalFind = Account.find;
const originalCountDocuments = Account.countDocuments;
const originalAggregate = Account.aggregate;
const originalDistinct = Account.distinct;
const originalInsertMany = Account.insertMany;
const originalFindOneAndUpdate = Account.findOneAndUpdate;
const originalFindOneAndDelete = Account.findOneAndDelete;
const originalSave = Account.prototype.save;
const originalSequenceUpdateOne = SerialSequence.updateOne;
const originalSequenceFindOneAndUpdate = SerialSequence.findOneAndUpdate;
const originalBatchFind = SerialBatch.find;
const originalBatchCountDocuments = SerialBatch.countDocuments;
const originalBatchCreate = SerialBatch.create;
const originalBatchDistinct = SerialBatch.distinct;
const originalOrderCreate = Order.create;
const originalOrderFind = Order.find;
const originalOrderCountDocuments = Order.countDocuments;
const originalOrderAggregate = Order.aggregate;
const originalOrderFindOneAndUpdate = Order.findOneAndUpdate;
const originalOrderFindOneAndDelete = Order.findOneAndDelete;
const originalBackupHistoryCreate = BackupHistory.create;
const originalBackupHistoryFind = BackupHistory.find;
const originalBackupHistoryCountDocuments = BackupHistory.countDocuments;
const originalBackupHistoryAggregate = BackupHistory.aggregate;
const originalBackupHistoryFindByIdAndDelete = BackupHistory.findByIdAndDelete;
const app = createApp();
let server;
let baseUrl;
let dashboardPipeline;
let sequenceValue;
let generatedAccounts;
let generatedBatches;
let generatedOrders;
let generatedBackups;
let dashboardAccounts;

function matchesAccountFilter(account, filter = {}) {
  if (filter.status === 'inactive' && account.status !== 'inactive') {
    return false;
  }
  if (filter.status?.$ne === 'inactive' && account.status === 'inactive') {
    return false;
  }
  if (filter.category && account.category !== filter.category) {
    return false;
  }
  if (Array.isArray(filter.$or)) {
    const matched = filter.$or.some((clause) => {
      const [[field, pattern]] = Object.entries(clause);
      return account[field] != null && pattern.test(String(account[field]));
    });
    if (!matched) {
      return false;
    }
  }
  return true;
}

before(async () => {
  sequenceValue = 0n;
  generatedAccounts = new Map();
  generatedBatches = [];
  generatedOrders = [];
  generatedBackups = [];
  dashboardAccounts = [{
    serialNumber: '654321',
    category: 'house',
    ownerName: 'Dashboard Owner',
    contactNumber: '9876543210',
    propertyNumber: '12A',
    propertyAddress: 'Test Street',
    createdAt: new Date('2026-12-17T10:00:00.000Z'),
  }];
  Account.findOne = ({ serialNumber }) => ({
    lean: async () => generatedAccounts.get(serialNumber) || null,
  });
  Account.distinct = async (_field, filter = {}) => {
    const candidates = filter?.serialNumber?.$in;
    if (Array.isArray(candidates)) {
      return candidates.filter((id) => id === '654321' || generatedAccounts.has(id));
    }
    return ['654321', ...generatedAccounts.keys()];
  };
  Account.insertMany = async (records) => {
    records.forEach((record) => generatedAccounts.set(record.serialNumber, record));
    return records.map((record) => ({ ...record, createdAt: new Date() }));
  };
  Account.countDocuments = async (filter = {}) =>
    dashboardAccounts.filter((account) => matchesAccountFilter(account, filter)).length;
  Account.find = (filter = {}) => ({
    sort() {
      let skipCount = 0;
      let limitCount = dashboardAccounts.length;
      const chain = {
        skip(value) {
          skipCount = value;
          return chain;
        },
        limit(value) {
          limitCount = value;
          return chain;
        },
        lean: async () =>
          dashboardAccounts
            .filter((account) => matchesAccountFilter(account, filter))
            .slice(skipCount, skipCount + limitCount),
      };
      return chain;
    },
  });
  Account.aggregate = async (pipeline) => {
    dashboardPipeline = pipeline;
    return [{
      total: [{ value: 1 }],
      today: [{ value: 1 }],
      yesterday: [],
      thisWeek: [{ value: 1 }],
      byCategory: [{ _id: 'house', value: 1 }],
    }];
  };
  Account.findOneAndUpdate = async (filter, update) => {
    if (update.$set?.status === 'inactive') {
      const current = generatedAccounts.get(filter.serialNumber);
      if (!current || current.status === 'inactive') {
        return null;
      }
      const cleared = { serialNumber: current.serialNumber, status: 'inactive', createdAt: current.createdAt };
      generatedAccounts.set(filter.serialNumber, cleared);
      return cleared;
    }
    if (filter.status === 'inactive') {
      const current = generatedAccounts.get(filter.serialNumber);
      if (!current || current.status !== 'inactive') {
        return null;
      }
      const account = { ...current, ...update.$set, status: 'active' };
      generatedAccounts.set(filter.serialNumber, account);
      return account;
    }
    return {
      serialNumber: '654321',
      status: 'active',
      email: 'updated@example.com',
      category: 'house',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
      ...(update.$set?.locationUrl ? { locationUrl: update.$set.locationUrl } : {}),
      ...(update.$set?.weeklySchedule ? { weeklySchedule: update.$set.weeklySchedule } : {}),
    };
  };
  Account.findOneAndDelete = async ({ serialNumber }) => ({ serialNumber });
  Account.prototype.save = async function save() {
    return this;
  };
  SerialBatch.countDocuments = async () => generatedBatches.length;
  SerialBatch.distinct = async (_field, filter = {}) => {
    const batchIds = new Set(generatedBatches.flatMap((batch) => batch.serialNumbers || []));
    const candidates = filter?.serialNumbers?.$in;
    if (Array.isArray(candidates)) {
      return candidates.filter((id) => batchIds.has(id));
    }
    return Array.from(batchIds);
  };
  SerialBatch.find = () => ({
    sort() {
      let skipCount = 0;
      let limitCount = generatedBatches.length;
      const chain = {
        skip(value) {
          skipCount = value;
          return chain;
        },
        limit(value) {
          limitCount = value;
          return chain;
        },
        lean: async () => generatedBatches.slice(skipCount, skipCount + limitCount),
      };
      return chain;
    },
  });
  SerialBatch.create = async (batch) => {
    const savedBatch = {
      ...batch,
      _id: `batch-${generatedBatches.length + 1}`,
      createdAt: new Date('2026-12-17T10:00:00.000Z'),
    };
    generatedBatches.push(savedBatch);
    return savedBatch;
  };
  SerialSequence.updateOne = async (_filter, update) => {
    const value = BigInt(update.$max.value.toString());
    if (value > sequenceValue) {
      sequenceValue = value;
    }
  };
  SerialSequence.findOneAndUpdate = async (_filter, update) => {
    sequenceValue += BigInt(update.$inc.value.toString());
    return { value: { toString: () => sequenceValue.toString() } };
  };
  Order.create = async (doc) => {
    const saved = {
      _id: `order-${generatedOrders.length + 1}`,
      ...doc,
      createdAt: new Date('2026-12-18T10:00:00.000Z'),
    };
    generatedOrders.unshift(saved);
    return saved;
  };
  Order.countDocuments = async (filter = {}) =>
    generatedOrders.filter((order) => {
      if (filter.orderType && order.orderType !== filter.orderType) {
        return false;
      }
      if (filter.status && order.status !== filter.status) {
        return false;
      }
      return true;
    }).length;
  Order.find = (filter = {}) => ({
    sort() {
      let skipCount = 0;
      let limitCount = generatedOrders.length;
      const chain = {
        skip(value) {
          skipCount = value;
          return chain;
        },
        limit(value) {
          limitCount = value;
          return chain;
        },
        lean: async () =>
          generatedOrders
            .filter((order) => {
              if (filter.orderType && order.orderType !== filter.orderType) {
                return false;
              }
              if (filter.status && order.status !== filter.status) {
                return false;
              }
              if (filter.orderNumber?.$in) {
                return filter.orderNumber.$in.includes(order.orderNumber);
              }
              if (filter.orderNumber && order.orderNumber !== filter.orderNumber) {
                return false;
              }
              if (filter.email && order.email !== filter.email) {
                return false;
              }
              if (filter.phone && order.phone !== filter.phone) {
                return false;
              }
              if (Array.isArray(filter.$or)) {
                return filter.$or.some((clause) => {
                  const [[key, val]] = Object.entries(clause);
                  return order[key] === val;
                });
              }
              return true;
            })
            .slice(skipCount, skipCount + limitCount),
      };
      return chain;
    },
  });
  Order.aggregate = async () => [{
    totalOrders: generatedOrders.length,
    pendingOrders: generatedOrders.filter((o) => o.status === 'pending').length,
    singleOrders: generatedOrders.filter((o) => o.orderType === 'single').length,
    bulkOrders: generatedOrders.filter((o) => o.orderType === 'bulk').length,
    totalPackets: generatedOrders.reduce((sum, o) => sum + o.quantity, 0),
    totalRevenue: generatedOrders.reduce((sum, o) => sum + o.totalAmount, 0),
    totalDistributorProfit: generatedOrders.reduce((sum, o) => sum + o.totalProfit, 0),
  }];
  Order.findOneAndUpdate = async ({ orderNumber }, update) => {
    const order = generatedOrders.find((o) => o.orderNumber === orderNumber);
    if (!order) {
      return null;
    }
    if (update.$set.status !== undefined) {
      order.status = update.$set.status;
    }
    if (update.$set.trackingId !== undefined) {
      order.trackingId = update.$set.trackingId;
    }
    return order;
  };
  Order.findOneAndDelete = async ({ orderNumber }) => {
    const idx = generatedOrders.findIndex((o) => o.orderNumber === orderNumber);
    if (idx === -1) {
      return null;
    }
    return generatedOrders.splice(idx, 1)[0];
  };
  BackupHistory.create = async (doc) => {
    const id = `67600000000000000000${String(generatedBackups.length + 1).padStart(4, '0')}`;
    const saved = {
      _id: id,
      ...doc,
      createdAt: new Date('2026-12-19T12:00:00.000Z'),
    };
    generatedBackups.unshift(saved);
    return saved;
  };
  BackupHistory.countDocuments = async (filter = {}) =>
    generatedBackups.filter((entry) => {
      if (filter.targetType && entry.targetType !== filter.targetType) {
        return false;
      }
      return true;
    }).length;
  BackupHistory.find = (filter = {}) => ({
    sort() {
      let skipCount = 0;
      let limitCount = generatedBackups.length;
      const chain = {
        skip(value) {
          skipCount = value;
          return chain;
        },
        limit(value) {
          limitCount = value;
          return chain;
        },
        lean: async () =>
          generatedBackups
            .filter((entry) => !filter.targetType || entry.targetType === filter.targetType)
            .slice(skipCount, skipCount + limitCount),
      };
      return chain;
    },
  });
  BackupHistory.aggregate = async () => [{
    totalBackups: generatedBackups.length,
    completedBackups: generatedBackups.filter((b) => b.status === 'completed').length,
    failedBackups: generatedBackups.filter((b) => b.status === 'failed').length,
    localBackups: generatedBackups.filter((b) => b.targetType === 'local' && b.status === 'completed').length,
    mongoBackups: generatedBackups.filter((b) => b.targetType === 'mongodb' && b.status === 'completed').length,
    totalDocumentsBackedUp: generatedBackups.reduce((sum, b) => sum + (b.counts?.total ?? 0), 0),
    lastBackupAt: generatedBackups[0]?.createdAt || null,
    lastDestination: generatedBackups[0]?.destination || '',
    lastTargetType: generatedBackups[0]?.targetType || '',
  }];
  BackupHistory.findByIdAndDelete = async (id) => {
    const idx = generatedBackups.findIndex((b) => String(b._id) === String(id));
    if (idx === -1) {
      return null;
    }
    return generatedBackups.splice(idx, 1)[0];
  };
  server = await new Promise((resolve) => {
    const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  Account.findOne = originalFindOne;
  Account.find = originalFind;
  Account.countDocuments = originalCountDocuments;
  Account.aggregate = originalAggregate;
  Account.distinct = originalDistinct;
  Account.insertMany = originalInsertMany;
  Account.findOneAndUpdate = originalFindOneAndUpdate;
  Account.findOneAndDelete = originalFindOneAndDelete;
  Account.prototype.save = originalSave;
  SerialSequence.updateOne = originalSequenceUpdateOne;
  SerialSequence.findOneAndUpdate = originalSequenceFindOneAndUpdate;
  SerialBatch.find = originalBatchFind;
  SerialBatch.countDocuments = originalBatchCountDocuments;
  SerialBatch.create = originalBatchCreate;
  SerialBatch.distinct = originalBatchDistinct;
  Order.create = originalOrderCreate;
  Order.find = originalOrderFind;
  Order.countDocuments = originalOrderCountDocuments;
  Order.aggregate = originalOrderAggregate;
  Order.findOneAndUpdate = originalOrderFindOneAndUpdate;
  Order.findOneAndDelete = originalOrderFindOneAndDelete;
  BackupHistory.create = originalBackupHistoryCreate;
  BackupHistory.find = originalBackupHistoryFind;
  BackupHistory.countDocuments = originalBackupHistoryCountDocuments;
  BackupHistory.aggregate = originalBackupHistoryAggregate;
  BackupHistory.findByIdAndDelete = originalBackupHistoryFindByIdAndDelete;
  SerialBatch.create = originalBatchCreate;

  if (originalAdminUsername === undefined) {
    delete process.env.ADMIN_USERNAME;
  } else {
    process.env.ADMIN_USERNAME = originalAdminUsername;
  }
  if (originalAdminPassword === undefined) {
    delete process.env.ADMIN_PASSWORD;
  } else {
    process.env.ADMIN_PASSWORD = originalAdminPassword;
  }
});

test('only an authenticated admin can generate inactive serials and manage accounts', async () => {
  const configuredUsername = process.env.ADMIN_USERNAME;
  const configuredPassword = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_USERNAME;
  delete process.env.ADMIN_PASSWORD;
  const unconfiguredSignIn = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(unconfiguredSignIn.status, 503);
  process.env.ADMIN_USERNAME = configuredUsername;
  process.env.ADMIN_PASSWORD = configuredPassword;

  const accountDetails = {
    serialNumber: '123456',
    category: 'car',
    email: 'test@example.com',
    ownerName: 'Test Owner',
    contactNumber: '1234567890',
    vehicleNumber: 'TEST123',
  };
  const accountRequest = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(accountDetails),
  };

  const anonymousCreate = await fetch(`${baseUrl}/api/admin/serials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quantity: 2 }),
  });
  assert.equal(anonymousCreate.status, 401);

  const anonymousList = await fetch(`${baseUrl}/api/admin/dashboard`);
  assert.equal(anonymousList.status, 401);

  const publicCreate = await fetch(`${baseUrl}/api/accounts`, accountRequest);
  assert.equal(publicCreate.status, 404);

  const failedSignIn = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test-admin', password: 'wrong-password' }),
  });
  assert.equal(failedSignIn.status, 401);

  const signIn = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(signIn.status, 200);
  const setCookieHeader = signIn.headers.get('set-cookie');
  assert.match(setCookieHeader, /HttpOnly/);
  assert.match(setCookieHeader, /SameSite=Strict/);
  const cookie = setCookieHeader.split(';')[0];

  const invalidBatch = await fetch(`${baseUrl}/api/admin/serials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ quantity: 101 }),
  });
  assert.equal(invalidBatch.status, 400);

  const missingDescription = await fetch(`${baseUrl}/api/admin/serials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ quantity: 1 }),
  });
  assert.equal(missingDescription.status, 400);

  const generated = await fetch(`${baseUrl}/api/admin/serials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ quantity: 5, description: 'Community building launch' }),
  });
  assert.equal(generated.status, 201);
  const generatedResult = await generated.json();
  const generatedSerials = generatedResult.accounts.map((account) => account.serialNumber);
  assert.equal(generatedSerials.length, 5);
  assert.equal(new Set(generatedSerials).size, 5);
  assert.ok(generatedSerials.every((id) => /^\d{8}$/.test(id)));
  const isStrictlySequential = generatedSerials.every(
    (id, index) => index === 0 || BigInt(id) === BigInt(generatedSerials[index - 1]) + 1n,
  );
  assert.equal(isStrictlySequential, false);
  const [firstCoId] = generatedSerials;
  assert.ok(generatedResult.accounts.every((account) => account.status === 'inactive'));
  assert.equal(generatedResult.batch.quantity, 5);
  assert.equal(generatedResult.batch.description, 'Community building launch');
  assert.deepEqual(generatedResult.batch.serialNumbers, generatedSerials);
  assert.equal(generatedResult.batch.createdAt, '2026-12-17T10:00:00.000Z');

  const missingLookup = await fetch(`${baseUrl}/api/accounts/99999999`);
  assert.equal(missingLookup.status, 404);
  assert.deepEqual(await missingLookup.json(), {
    error: 'Record not found. Please check the CO ID and try again.',
  });

  const inactiveLookup = await fetch(`${baseUrl}/api/accounts/${firstCoId}`);
  assert.equal(inactiveLookup.status, 200);
  const inactiveResult = await inactiveLookup.json();
  assert.deepEqual(inactiveResult.account, {
    serialNumber: firstCoId,
    status: 'inactive',
  });

  const missingEmail = await fetch(`${baseUrl}/api/accounts/${firstCoId}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'car',
      ownerName: 'New Owner',
      contactNumber: '1234567890',
      vehicleNumber: 'TEST123',
    }),
  });
  assert.equal(missingEmail.status, 400);

  const activated = await fetch(`${baseUrl}/api/accounts/${firstCoId}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'car',
      email: 'new-owner@example.com',
      ownerName: 'New Owner',
      contactNumber: '1234567890',
      vehicleNumber: 'TEST123',
    }),
  });
  assert.equal(activated.status, 200);
  const activatedResult = await activated.json();
  assert.equal(activatedResult.account.status, 'active');
  assert.equal(Object.hasOwn(activatedResult.account, 'email'), false);

  const activeLookup = await fetch(`${baseUrl}/api/accounts/${firstCoId}`);
  assert.equal(activeLookup.status, 200);
  const activeLookupResult = await activeLookup.json();
  assert.equal(activeLookupResult.account.status, 'active');
  assert.equal(Object.hasOwn(activeLookupResult.account, 'email'), false);

  const duplicateActivation = await fetch(`${baseUrl}/api/accounts/${firstCoId}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'car',
      email: 'new-owner@example.com',
      ownerName: 'New Owner',
      contactNumber: '1234567890',
      vehicleNumber: 'TEST123',
    }),
  });
  assert.equal(duplicateActivation.status, 409);

  const dashboard = await fetch(`${baseUrl}/api/admin/dashboard`, {
    headers: { Cookie: cookie },
  });
  assert.equal(dashboard.status, 200);
  const dashboardResult = await dashboard.json();
  assert.equal(dashboardResult.accounts.length, 1);
  assert.equal(dashboardResult.accounts[0].ownerName, 'Dashboard Owner');
  assert.equal(dashboardResult.accounts[0].createdAt, '2026-12-17T10:00:00.000Z');
  assert.equal(dashboardResult.batches.length, 1);
  assert.equal(dashboardResult.batches[0].description, 'Community building launch');
  assert.equal(dashboardResult.batches[0].quantity, 5);
  assert.deepEqual(dashboardResult.batches[0].serialNumbers, generatedSerials);
  assert.equal(dashboardResult.batches[0].createdAt, '2026-12-17T10:00:00.000Z');
  assert.equal(dashboardResult.stats.today, 1);
  assert.equal(dashboardResult.stats.thisWeek, 1);
  assert.deepEqual(
    dashboardResult.stats.byCategory.find((item) => item.category === 'house'),
    { category: 'house', count: 1 },
  );
  const facets = dashboardPipeline[0].$facet;
  const todayStart = facets.today[0].$match.createdAt.$gte;
  const yesterdayRange = facets.yesterday[0].$match.createdAt;
  const weekStart = facets.thisWeek[0].$match.createdAt.$gte;
  assert.equal(todayStart.getUTCHours(), 0);
  assert.equal(yesterdayRange.$lt.getTime(), todayStart.getTime());
  assert.equal(todayStart.getTime() - weekStart.getTime(), 6 * 24 * 60 * 60 * 1000);

  const authenticatedCreate = await fetch(`${baseUrl}/api/admin/accounts`, {
    ...accountRequest,
    headers: { ...accountRequest.headers, Cookie: cookie },
  });
  assert.equal(authenticatedCreate.status, 404);

  const anonymousUpdate = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ownerName: 'Updated Owner' }),
  });
  assert.equal(anonymousUpdate.status, 401);

  const changedSerialNumber = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      serialNumber: '111111',
      category: 'house',
      email: 'updated@example.com',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
    }),
  });
  assert.equal(changedSerialNumber.status, 400);

  const invalidLocationUpdate = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      serialNumber: '654321',
      category: 'house',
      email: 'updated@example.com',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
      locationUrl: 'javascript:alert(1)',
    }),
  });
  assert.equal(invalidLocationUpdate.status, 400);

  const updatedAccount = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      serialNumber: '654321',
      category: 'house',
      email: 'updated@example.com',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
      locationUrl: 'https://maps.google.com/?q=19.0760,72.8777',
    }),
  });
  assert.equal(updatedAccount.status, 200);
  const updatedResult = await updatedAccount.json();
  assert.equal(updatedResult.account.serialNumber, '654321');
  assert.equal(updatedResult.account.locationUrl, 'https://maps.google.com/?q=19.0760,72.8777');

  const shortMapsUpdate = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      serialNumber: '654321',
      category: 'shop',
      email: 'updated@example.com',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
      locationUrl: 'maps.app.goo.gl/test123',
    }),
  });
  assert.equal(shortMapsUpdate.status, 200);
  assert.equal(
    (await shortMapsUpdate.json()).account.locationUrl,
    'https://maps.app.goo.gl/test123',
  );

  const embedIframeUpdate = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      serialNumber: '654321',
      category: 'shop',
      email: 'updated@example.com',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
      locationUrl:
        '<iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d100!2d72.5714!3d23.0225!2m3!1f0!2f0!3f0" width="600" height="450"></iframe>',
    }),
  });
  assert.equal(embedIframeUpdate.status, 200);
  assert.equal(
    (await embedIframeUpdate.json()).account.locationUrl,
    'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d100!2d72.5714!3d23.0225!2m3!1f0!2f0!3f0',
  );

  const invalidScheduleUpdate = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      serialNumber: '654321',
      category: 'shop',
      email: 'updated@example.com',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
      weeklySchedule: [{ day: 'monday', morningOpen: '13:00', morningClose: '09:00' }],
    }),
  });
  assert.equal(invalidScheduleUpdate.status, 400);

  const scheduleUpdate = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      serialNumber: '654321',
      category: 'shop',
      email: 'updated@example.com',
      ownerName: 'Updated Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Updated Street',
      weeklySchedule: [
        {
          day: 'monday',
          morningOpen: '09:00',
          morningClose: '13:00',
          eveningOpen: '16:00',
          eveningClose: '21:00',
        },
      ],
    }),
  });
  assert.equal(scheduleUpdate.status, 200);
  const scheduleResult = await scheduleUpdate.json();
  assert.equal(scheduleResult.account.weeklySchedule.length, 7);
  assert.equal(scheduleResult.account.weeklySchedule[0].morningOpen, '09:00');
  assert.equal(scheduleResult.account.weeklySchedule[0].eveningClose, '21:00');

  const anonymousClear = await fetch(`${baseUrl}/api/admin/accounts/${firstCoId}/clear`, {
    method: 'POST',
  });
  assert.equal(anonymousClear.status, 401);

  const clearedAccount = await fetch(`${baseUrl}/api/admin/accounts/${firstCoId}/clear`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(clearedAccount.status, 200);
  const clearedResult = await clearedAccount.json();
  assert.equal(clearedResult.status, 'cleared');
  assert.equal(clearedResult.account.status, 'inactive');
  assert.equal(clearedResult.account.ownerName, undefined);

  const duplicateClear = await fetch(`${baseUrl}/api/admin/accounts/${firstCoId}/clear`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(duplicateClear.status, 409);

  const anonymousDelete = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'DELETE',
  });
  assert.equal(anonymousDelete.status, 401);

  const deletedAccount = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'DELETE',
    headers: { Cookie: cookie },
  });
  assert.equal(deletedAccount.status, 200);

  const signOut = await fetch(`${baseUrl}/api/admin/logout`, {
    method: 'POST',
    headers: { Cookie: cookie },
  });
  assert.equal(signOut.status, 200);

  const expiredSession = await fetch(`${baseUrl}/api/admin/session`, {
    headers: { Cookie: cookie },
  });
  assert.equal(expiredSession.status, 401);
});

test('inactive serial placeholders need no details and active accounts require email', async () => {
  const inactiveSerial = new Account({
    serialNumber: '888888',
    status: 'inactive',
  });
  await assert.doesNotReject(inactiveSerial.validate());

  const activeAccountWithoutEmail = new Account({
    serialNumber: '888889',
    status: 'active',
    category: 'car',
    ownerName: 'Owner',
    contactNumber: '1234567890',
    vehicleNumber: 'TEST123',
  });
  await assert.rejects(
    activeAccountWithoutEmail.validate(),
    (error) => Boolean(error.errors.email),
  );
});

test('admin dashboard paginates and filters accounts in backend with default limit 10', async () => {
  const previousAccounts = dashboardAccounts;
  dashboardAccounts = Array.from({ length: 15 }, (_, index) => ({
    serialNumber: String(1000 + index),
    status: index % 3 === 0 ? 'inactive' : 'active',
    category: index % 3 === 0 ? undefined : index % 2 === 0 ? 'car' : 'house',
    ownerName: index % 3 === 0 ? undefined : `Owner ${index}`,
    email: index % 3 === 0 ? undefined : `owner${index}@example.com`,
    contactNumber: index % 3 === 0 ? undefined : `98765432${String(index).padStart(2, '0')}`,
    vehicleNumber: index % 3 !== 0 && index % 2 === 0 ? `MH12AB${1000 + index}` : undefined,
    propertyNumber: index % 3 !== 0 && index % 2 !== 0 ? `P-${index}` : undefined,
    propertyAddress: index % 3 !== 0 && index % 2 !== 0 ? `Street ${index}` : undefined,
    createdAt: new Date('2026-12-17T10:00:00.000Z'),
  }));

  try {
    const signIn = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
    });
    assert.equal(signIn.status, 200);
    const cookie = signIn.headers.get('set-cookie').split(';')[0];

    const defaultPage = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { Cookie: cookie },
    });
    assert.equal(defaultPage.status, 200);
    const defaultResult = await defaultPage.json();
    assert.equal(defaultResult.accounts.length, 10);
    assert.deepEqual(defaultResult.pagination, {
      page: 1,
      limit: 10,
      total: 15,
      totalPages: 2,
      hasNextPage: true,
      hasPrevPage: false,
    });

    const pageTwo = await fetch(`${baseUrl}/api/admin/dashboard?page=2&limit=10`, {
      headers: { Cookie: cookie },
    });
    const pageTwoResult = await pageTwo.json();
    assert.equal(pageTwoResult.accounts.length, 5);
    assert.equal(pageTwoResult.accounts[0].serialNumber, '1010');
    assert.deepEqual(pageTwoResult.pagination, {
      page: 2,
      limit: 10,
      total: 15,
      totalPages: 2,
      hasNextPage: false,
      hasPrevPage: true,
    });

    const customLimit = await fetch(`${baseUrl}/api/admin/dashboard?page=2&limit=4`, {
      headers: { Cookie: cookie },
    });
    const customLimitResult = await customLimit.json();
    assert.equal(customLimitResult.accounts.length, 4);
    assert.equal(customLimitResult.pagination.limit, 4);
    assert.equal(customLimitResult.pagination.totalPages, 4);

    const filtered = await fetch(
      `${baseUrl}/api/admin/dashboard?status=active&category=house&search=Street%205&limit=100`,
      { headers: { Cookie: cookie } },
    );
    const filteredResult = await filtered.json();
    assert.equal(filteredResult.accounts.length, 1);
    assert.equal(filteredResult.accounts[0].serialNumber, '1005');
    assert.equal(filteredResult.pagination.limit, 100);
    assert.equal(filteredResult.pagination.total, 1);

    const outOfRangePage = await fetch(`${baseUrl}/api/admin/dashboard?page=99&limit=10`, {
      headers: { Cookie: cookie },
    });
    const outOfRangeResult = await outOfRangePage.json();
    assert.equal(outOfRangeResult.pagination.page, 2);
    assert.equal(outOfRangeResult.accounts.length, 5);

    const previousBatches = generatedBatches.slice();
    generatedBatches.length = 0;
    for (let index = 0; index < 13; index += 1) {
      generatedBatches.push({
        _id: `batch-page-${index + 1}`,
        description: `Batch ${index + 1}`,
        quantity: 2,
        serialNumbers: [String(2000 + index * 2), String(2001 + index * 2)],
        createdAt: new Date('2026-12-17T10:00:00.000Z'),
      });
    }
    try {
      const batchPageTwo = await fetch(
        `${baseUrl}/api/admin/dashboard?batchPage=2&batchLimit=10`,
        { headers: { Cookie: cookie } },
      );
      const batchPageTwoResult = await batchPageTwo.json();
      assert.equal(batchPageTwoResult.batches.length, 3);
      assert.equal(batchPageTwoResult.batches[0].description, 'Batch 11');
      assert.deepEqual(batchPageTwoResult.batchPagination, {
        page: 2,
        limit: 10,
        total: 13,
        totalPages: 2,
        hasNextPage: false,
        hasPrevPage: true,
      });
    } finally {
      generatedBatches.length = 0;
      generatedBatches.push(...previousBatches);
    }
  } finally {
    dashboardAccounts = previousAccounts;
  }
});

test('public order API enforces single and bulk distributor pricing and admin order routes work', async () => {
  const singleRes = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderType: 'single',
      quantity: 1,
      buyerName: 'User One',
      phone: '+919876543210',
      email: 'user1@example.com',
      deliveryAddress: '12 Main Street',
      city: 'Pune',
      pincode: '411001',
    }),
  });
  assert.equal(singleRes.status, 201);
  const { order: singleOrder } = await singleRes.json();
  assert.equal(singleOrder.mrpPerPacket, 299);
  assert.equal(singleOrder.sellingPricePerPacket, 199);
  assert.equal(singleOrder.unitCost, 199);
  assert.equal(singleOrder.baseAmount, 119);
  assert.equal(singleOrder.deliveryCharge, 50);
  assert.equal(singleOrder.gstRate, 18);
  assert.equal(singleOrder.gstAmount, 30);
  assert.equal(singleOrder.totalAmount, 199);
  assert.equal(singleOrder.totalProfit, 0);

  const invalidBulkMin = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderType: 'bulk',
      quantity: 5,
      buyerName: 'Distributor One',
      phone: '+919876543211',
      email: 'dist@example.com',
      deliveryAddress: 'Market Road',
      city: 'Pune',
      pincode: '411002',
    }),
  });
  assert.equal(invalidBulkMin.status, 400);

  const invalidBulkStep = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderType: 'bulk',
      quantity: 12,
      buyerName: 'Distributor One',
      phone: '+919876543211',
      email: 'dist@example.com',
      deliveryAddress: 'Market Road',
      city: 'Pune',
      pincode: '411002',
    }),
  });
  assert.equal(invalidBulkStep.status, 400);

  const bulkRes = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderType: 'bulk',
      quantity: 15,
      buyerName: 'Distributor One',
      businessName: 'City Auto Stickers',
      phone: '+919876543211',
      email: 'dist@example.com',
      deliveryAddress: 'Market Road',
      city: 'Pune',
      pincode: '411002',
    }),
  });
  assert.equal(bulkRes.status, 201);
  const { order: bulkOrder } = await bulkRes.json();
  assert.equal(bulkOrder.quantity, 15);
  assert.equal(bulkOrder.sellingPricePerPacket, 199);
  assert.equal(bulkOrder.profitPerPacket, 30);
  assert.equal(bulkOrder.unitCost, 169);
  assert.equal(bulkOrder.deliveryCharge, 50);
  assert.equal(bulkOrder.gstRate, 18);
  assert.equal(bulkOrder.gstAmount, 387);
  assert.equal(bulkOrder.totalAmount, 2535);
  assert.equal(bulkOrder.totalResaleValue, 2985);
  assert.equal(bulkOrder.totalProfit, 450);

  const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  const cookie = loginResponse.headers.get('set-cookie').split(';')[0];

  const listRes = await fetch(`${baseUrl}/api/admin/orders?orderType=bulk`, {
    headers: { Cookie: cookie },
  });
  assert.equal(listRes.status, 200);
  const listResult = await listRes.json();
  assert.equal(listResult.orders.length, 1);
  assert.equal(listResult.summary.totalOrders, 2);
  assert.equal(listResult.summary.totalPackets, 16);
  assert.equal(listResult.summary.totalRevenue, 2734);
  assert.equal(listResult.summary.totalDistributorProfit, 450);

  const patchRes = await fetch(
    `${baseUrl}/api/admin/orders/${encodeURIComponent(bulkOrder.orderNumber)}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: JSON.stringify({ status: 'confirmed', trackingId: 'EM123456789IN' }),
    },
  );
  assert.equal(patchRes.status, 200);
  const patchResult = await patchRes.json();
  assert.equal(patchResult.order.status, 'confirmed');
  assert.equal(patchResult.order.trackingId, 'EM123456789IN');
  assert.equal(patchResult.order.dispatchMethod, 'Government Post (India Post)');

  const historyByEmail = await fetch(
    `${baseUrl}/api/orders/history?query=user1@example.com`,
  );
  assert.equal(historyByEmail.status, 200);
  const historyEmailResult = await historyByEmail.json();
  assert.equal(historyEmailResult.orders.length, 1);
  assert.equal(historyEmailResult.orders[0].orderNumber, singleOrder.orderNumber);
  assert.equal(historyEmailResult.orders[0].dispatchMethod, 'Government Post (India Post)');

  const historyByIds = await fetch(
    `${baseUrl}/api/orders/history?orderNumbers=${encodeURIComponent(bulkOrder.orderNumber)}`,
  );
  assert.equal(historyByIds.status, 200);
  const historyIdsResult = await historyByIds.json();
  assert.equal(historyIdsResult.orders.length, 1);
  assert.equal(historyIdsResult.orders[0].status, 'confirmed');
  assert.equal(historyIdsResult.orders[0].trackingId, 'EM123456789IN');
});

test('security headers, sanitization, CSRF origin checks, and validation guard against attacks', async () => {
  const probe = await fetch(`${baseUrl}/api/accounts/999999`);
  assert.equal(probe.headers.get('x-powered-by'), null);
  assert.equal(probe.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(probe.headers.get('x-frame-options'), 'DENY');
  assert.equal(probe.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(probe.headers.get('content-security-policy'), /default-src 'none'/);

  const nosqlBodyAttempt = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ $where: '1 == 1', orderType: 'single', quantity: 1 }),
  });
  assert.equal(nosqlBodyAttempt.status, 400);

  const arrayBodyAttempt = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ orderType: 'single' }]),
  });
  assert.equal(arrayBodyAttempt.status, 400);

  const nosqlQueryAttempt = await fetch(`${baseUrl}/api/orders/history?$ne=1`);
  assert.equal(nosqlQueryAttempt.status, 400);

  const invalidJsonAttempt = await fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"broken":',
  });
  assert.equal(invalidJsonAttempt.status, 400);

  const crossOriginAdminAttempt = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil.example.com',
    },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(crossOriginAdminAttempt.status, 403);

  const localDevOriginAttempt = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:5173',
    },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(localDevOriginAttempt.status, 200);

  const lanProxyOriginAttempt = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://172.20.10.8:5173',
      'X-Forwarded-Host': '172.20.10.8:5173',
    },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(lanProxyOriginAttempt.status, 200);

  const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.get('set-cookie').split(';')[0];

  const badOrderPatch = await fetch(`${baseUrl}/api/admin/orders/BAD_ID/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ status: 'confirmed' }),
  });
  assert.equal(badOrderPatch.status, 400);

  const internalLocationAttempt = await fetch(`${baseUrl}/api/admin/accounts/654321`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      category: 'shop',
      email: 'shop@example.com',
      ownerName: 'Shop Owner',
      contactNumber: '9876543210',
      propertyNumber: '12A',
      propertyAddress: 'Main Street',
      locationUrl: 'http://169.254.169.254/latest/meta-data',
    }),
  });
  assert.equal(internalLocationAttempt.status, 400);
});

test('admin backup & restore endpoints export to local path, validate URLs/paths, and restore safely', async () => {
  const mongoose = require('mongoose');
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');

  const unauthStatus = await fetch(`${baseUrl}/api/admin/restore/status`);
  assert.equal(unauthStatus.status, 401);

  const prevMongoUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = 'mongodb+srv://dbuser:supersecret@cluster.example.net/serial_accounts';

  const savedMocks = {
    accountFind: Account.find,
    accountDeleteMany: Account.deleteMany,
    accountCollection: Account.collection,
    accountCreateIndexes: Account.createIndexes,
    batchFind: SerialBatch.find,
    batchDeleteMany: SerialBatch.deleteMany,
    batchCollection: SerialBatch.collection,
    batchCreateIndexes: SerialBatch.createIndexes,
    seqCountDocuments: SerialSequence.countDocuments,
    seqFind: SerialSequence.find,
    seqDeleteMany: SerialSequence.deleteMany,
    seqCollection: SerialSequence.collection,
    orderFind: Order.find,
    orderDeleteMany: Order.deleteMany,
    orderCollection: Order.collection,
    orderCreateIndexes: Order.createIndexes,
  };

  let restoredAccounts = [];
  let bulkOpsCount = 0;

  const accountList = [
    {
      _id: '676000000000000000000001',
      serialNumber: '100001',
      status: 'active',
      email: 'owner@example.com',
      category: 'car',
      ownerName: 'Backup Owner',
      contactNumber: '9876543210',
      vehicleNumber: 'GJ01AB1234',
      createdAt: new Date('2026-12-18T10:00:00.000Z'),
    },
  ];
  Account.find = () => {
    const chain = {
      sort: () => chain,
      skip: () => chain,
      limit: () => chain,
      lean: async () => accountList,
    };
    return chain;
  };
  Account.deleteMany = async () => {
    restoredAccounts = [];
  };
  Account.collection = {
    insertMany: async (docs) => {
      restoredAccounts.push(...docs);
    },
    bulkWrite: async (ops) => {
      bulkOpsCount += ops.length;
    },
  };
  Account.createIndexes = async () => {};

  const batchList = [
    {
      _id: '676000000000000000000002',
      description: 'Batch 1',
      quantity: 1,
      serialNumbers: ['100001'],
      createdAt: new Date('2026-12-18T09:00:00.000Z'),
    },
  ];
  SerialBatch.find = () => {
    const chain = {
      sort: () => chain,
      skip: () => chain,
      limit: () => chain,
      lean: async () => batchList,
    };
    return chain;
  };
  SerialBatch.deleteMany = async () => {};
  SerialBatch.collection = {
    insertMany: async () => {},
    bulkWrite: async (ops) => {
      bulkOpsCount += ops.length;
    },
  };
  SerialBatch.createIndexes = async () => {};

  SerialSequence.countDocuments = async () => 1;
  SerialSequence.find = () => ({
    lean: async () => [
      { _id: 'serialNumber', value: mongoose.Types.Decimal128.fromString('100001') },
    ],
  });
  SerialSequence.deleteMany = async () => {};
  SerialSequence.collection = {
    insertMany: async () => {},
    bulkWrite: async (ops) => {
      bulkOpsCount += ops.length;
    },
  };

  Order.find = () => ({
    lean: async () => [],
  });
  Order.deleteMany = async () => {};
  Order.collection = {
    insertMany: async () => {},
    bulkWrite: async (ops) => {
      bulkOpsCount += ops.length;
    },
  };
  Order.createIndexes = async () => {};

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'connect-restore-test-'));

  try {
    const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
    });
    assert.equal(loginResponse.status, 200);
    const cookie = loginResponse.headers.get('set-cookie').split(';')[0];

    const statusRes = await fetch(`${baseUrl}/api/admin/restore/status`, {
      headers: { Cookie: cookie },
    });
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(
      statusBody.currentDb.maskedUri,
      'mongodb+srv://dbuser:***@cluster.example.net/serial_accounts',
    );
    assert.equal(statusBody.counts.serialSequences, 1);

    const badMongoExport = await fetch(`${baseUrl}/api/admin/restore/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ targetType: 'mongodb', targetMongoUri: 'http://not-mongo' }),
    });
    assert.equal(badMongoExport.status, 400);

    const sameDbExport = await fetch(`${baseUrl}/api/admin/restore/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        targetType: 'mongodb',
        targetMongoUri: 'mongodb+srv://dbuser:other@cluster.example.net/serial_accounts',
      }),
    });
    assert.equal(sameDbExport.status, 400);

    const localExportRes1 = await fetch(`${baseUrl}/api/admin/restore/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ targetType: 'local', localPath: tempDir }),
    });
    assert.equal(localExportRes1.status, 200);
    const localExportBody1 = await localExportRes1.json();
    assert.equal(localExportBody1.targetType, 'local');
    assert.ok(localExportBody1.savedPath.startsWith(tempDir));
    assert.match(localExportBody1.folderName, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(localExportBody1.files, [
      'accounts.json',
      'serialBatches.json',
      'serialSequences.json',
      'orders.json',
    ]);
    assert.equal(localExportBody1.counts.accounts, 1);

    const accountsJson = JSON.parse(
      await fs.readFile(path.join(localExportBody1.savedPath, 'accounts.json'), 'utf8'),
    );
    const sequencesJson = JSON.parse(
      await fs.readFile(path.join(localExportBody1.savedPath, 'serialSequences.json'), 'utf8'),
    );
    assert.equal(accountsJson.length, 1);
    assert.equal(accountsJson[0].serialNumber, '100001');
    assert.equal(sequencesJson[0].value, '100001');

    const localExportRes2 = await fetch(`${baseUrl}/api/admin/restore/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ targetType: 'local', localPath: tempDir }),
    });
    assert.equal(localExportRes2.status, 200);
    const localExportBody2 = await localExportRes2.json();
    assert.equal(localExportBody2.folderName, `${localExportBody1.folderName} (2)`);

    const localExportRes3 = await fetch(`${baseUrl}/api/admin/restore/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ targetType: 'local', localPath: tempDir }),
    });
    assert.equal(localExportRes3.status, 200);
    const localExportBody3 = await localExportRes3.json();
    assert.equal(localExportBody3.folderName, `${localExportBody1.folderName} (3)`);
    assert.ok(localExportBody3.historyItem?.id);

    const afterExportStatusRes = await fetch(`${baseUrl}/api/admin/restore/status`, {
      headers: { Cookie: cookie },
    });
    assert.equal(afterExportStatusRes.status, 200);
    const afterExportStatus = await afterExportStatusRes.json();
    assert.equal(afterExportStatus.backupSummary.totalBackups, 3);
    assert.equal(afterExportStatus.backupSummary.localBackups, 3);
    assert.equal(afterExportStatus.history.length, 3);
    assert.equal(afterExportStatus.history[0].folderName, localExportBody3.folderName);

    const dashboardStatsRes = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { Cookie: cookie },
    });
    assert.equal(dashboardStatsRes.status, 200);
    const dashboardStatsBody = await dashboardStatsRes.json();
    assert.equal(dashboardStatsBody.stats.backups.totalBackups, 3);
    assert.equal(dashboardStatsBody.stats.backups.localBackups, 3);
    assert.equal(dashboardStatsBody.stats.storage.limitMb, 512);
    assert.equal(dashboardStatsBody.stats.storage.collections.length, 5);

    const deleteHistoryRes = await fetch(
      `${baseUrl}/api/admin/restore/history/${localExportBody3.historyItem.id}`,
      {
        method: 'DELETE',
        headers: { Cookie: cookie },
      },
    );
    assert.equal(deleteHistoryRes.status, 200);
    const deleteHistoryBody = await deleteHistoryRes.json();
    assert.equal(deleteHistoryBody.backupSummary.totalBackups, 2);

    const mergeImportRes = await fetch(`${baseUrl}/api/admin/restore/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ sourceType: 'local', localPath: tempDir, mode: 'merge' }),
    });
    assert.equal(mergeImportRes.status, 200);
    const mergeImportBody = await mergeImportRes.json();
    assert.equal(mergeImportBody.restoredFrom, localExportBody3.savedPath);
    assert.equal(bulkOpsCount, 3);

    const replaceImportRes = await fetch(`${baseUrl}/api/admin/restore/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        sourceType: 'local',
        localPath: localExportBody2.savedPath,
        mode: 'replace',
      }),
    });
    assert.equal(replaceImportRes.status, 200);
    const replaceImportBody = await replaceImportRes.json();
    assert.equal(replaceImportBody.restoredFrom, localExportBody2.savedPath);
    assert.equal(restoredAccounts.length, 1);
    assert.equal(restoredAccounts[0].serialNumber, '100001');
  } finally {
    process.env.MONGODB_URI = prevMongoUri;
    Account.find = savedMocks.accountFind;
    Account.deleteMany = savedMocks.accountDeleteMany;
    Account.collection = savedMocks.accountCollection;
    Account.createIndexes = savedMocks.accountCreateIndexes;
    SerialBatch.find = savedMocks.batchFind;
    SerialBatch.deleteMany = savedMocks.batchDeleteMany;
    SerialBatch.collection = savedMocks.batchCollection;
    SerialBatch.createIndexes = savedMocks.batchCreateIndexes;
    SerialSequence.countDocuments = savedMocks.seqCountDocuments;
    SerialSequence.find = savedMocks.seqFind;
    SerialSequence.deleteMany = savedMocks.seqDeleteMany;
    SerialSequence.collection = savedMocks.seqCollection;
    Order.find = savedMocks.orderFind;
    Order.deleteMany = savedMocks.orderDeleteMany;
    Order.collection = savedMocks.orderCollection;
    Order.createIndexes = savedMocks.orderCreateIndexes;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('dashboard status=active and category=vehicle filters cast cleanly with sanitizeFilter enabled', async () => {
  const mongoose = require('mongoose');
  const prevCountDocuments = Account.countDocuments;
  const capturedFilters = [];
  Account.countDocuments = async (filter = {}) => {
    capturedFilters.push(filter);
    return 0;
  };

  try {
    const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
    });
    assert.equal(loginResponse.status, 200);
    const cookie = loginResponse.headers.get('set-cookie').split(';')[0];

    const res = await fetch(`${baseUrl}/api/admin/dashboard?status=active&category=vehicle`, {
      headers: { Cookie: cookie },
    });
    assert.equal(res.status, 200);
    assert.equal(capturedFilters.length, 1);

    const query = new mongoose.Query(capturedFilters[0], {}, Account, Account.collection);
    query._castConditions();
    const castFilter = query.getFilter();
    assert.equal(castFilter.status.$ne, 'inactive');
    assert.deepEqual(castFilter.category.$in, ['vehicle', 'car', 'bike']);
  } finally {
    Account.countDocuments = prevCountDocuments;
  }
});

test('doctor activation requires a valid public website', async () => {
  const serial = '99001234';
  generatedAccounts.set(serial, { serialNumber: serial, status: 'inactive' });

  const missingWebsite = await fetch(`${baseUrl}/api/accounts/${serial}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'doctor',
      email: 'doctor@example.com',
      ownerName: 'Dr. Test',
      contactNumber: '9876543210',
      propertyAddress: 'Clinic Road, Mumbai',
    }),
  });
  assert.equal(missingWebsite.status, 400);
  assert.deepEqual(await missingWebsite.json(), {
    error: 'Doctor website URL is required.',
  });

  const invalidWebsite = await fetch(`${baseUrl}/api/accounts/${serial}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'doctor',
      email: 'doctor@example.com',
      ownerName: 'Dr. Test',
      contactNumber: '9876543210',
      propertyAddress: 'Clinic Road, Mumbai',
      websiteUrl: 'ftp://clinic.example.com',
    }),
  });
  assert.equal(invalidWebsite.status, 400);

  const validActivation = await fetch(`${baseUrl}/api/accounts/${serial}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'doctor',
      email: 'doctor@example.com',
      ownerName: 'Dr. Test',
      contactNumber: '9876543210',
      propertyAddress: 'Clinic Road, Mumbai',
      websiteUrl: 'clinic.example.com',
    }),
  });
  assert.equal(validActivation.status, 200);
  const activationResult = await validActivation.json();
  assert.equal(activationResult.account.category, 'doctor');
  assert.equal(activationResult.account.websiteUrl, 'https://clinic.example.com/');

  const publicLookup = await fetch(`${baseUrl}/api/accounts/${serial}`);
  assert.equal(publicLookup.status, 200);
  const lookupResult = await publicLookup.json();
  assert.equal(lookupResult.account.websiteUrl, 'https://clinic.example.com/');
});

test('location catalog, talukas, and pincode lookup work and store on accounts', async () => {
  const catalogRes = await fetch(`${baseUrl}/api/locations/catalog`);
  assert.equal(catalogRes.status, 200);
  const catalog = await catalogRes.json();
  assert.ok(Array.isArray(catalog.states) && catalog.states.includes('Gujarat'));
  assert.ok(Array.isArray(catalog.districtsByState.Gujarat));
  assert.ok(catalog.districtsByState.Gujarat.includes('Anand'));
  assert.ok(Array.isArray(catalog.allDistricts) && catalog.allDistricts.length > 500);

  const talukaRes = await fetch(
    `${baseUrl}/api/locations/talukas?district=Anand&state=Gujarat`,
  );
  assert.equal(talukaRes.status, 200);
  const talukaBody = await talukaRes.json();
  assert.equal(talukaBody.state, 'Gujarat');
  assert.equal(talukaBody.district, 'Anand');
  assert.ok(Array.isArray(talukaBody.talukas) && talukaBody.talukas.includes('Anand'));
  assert.ok(Array.isArray(talukaBody.pincodes) && talukaBody.pincodes.includes('388001'));

  const pinRes = await fetch(`${baseUrl}/api/locations/pincode/388001`);
  assert.equal(pinRes.status, 200);
  const pinBody = await pinRes.json();
  assert.equal(pinBody.pincode, '388001');
  assert.equal(pinBody.state, 'Gujarat');
  assert.equal(pinBody.district, 'Anand');
  assert.equal(pinBody.taluka, 'Anand');

  const badPinRes = await fetch(`${baseUrl}/api/locations/pincode/123`);
  assert.equal(badPinRes.status, 400);

  const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.get('set-cookie').split(';')[0];

  const batchRes = await fetch(`${baseUrl}/api/admin/serials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ quantity: 1, description: 'Location field test' }),
  });
  assert.equal(batchRes.status, 201);
  const { accounts: createdAccounts } = await batchRes.json();
  const serial = createdAccounts[0].serialNumber;

  const invalidActivate = await fetch(`${baseUrl}/api/accounts/${serial}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'vehicle',
      email: 'loc-owner@example.com',
      ownerName: 'Location Owner',
      contactNumber: '9876543210',
      vehicleNumber: 'GJ23AB1234',
      state: 'Gujarat',
      district: 'Anand',
      taluka: 'Anand',
      pincode: '38800',
    }),
  });
  assert.equal(invalidActivate.status, 400);

  const validActivate = await fetch(`${baseUrl}/api/accounts/${serial}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'vehicle',
      email: 'loc-owner@example.com',
      ownerName: 'Location Owner',
      contactNumber: '9876543210',
      emergencyNumber: '+919876500000',
      vehicleNumber: 'GJ23AB1234',
      addressLine: 'Near Sardar Patel Statue, Station Road',
      state: 'Gujarat',
      district: 'Anand',
      taluka: 'Anand',
      pincode: '388001',
    }),
  });
  assert.equal(validActivate.status, 200);
  const activated = await validActivate.json();
  assert.equal(activated.account.emergencyNumber, '+919876500000');
  assert.equal(activated.account.addressLine, 'Near Sardar Patel Statue, Station Road');
  assert.equal(activated.account.state, 'Gujarat');
  assert.equal(activated.account.district, 'Anand');
  assert.equal(activated.account.taluka, 'Anand');
  assert.equal(activated.account.pincode, '388001');
});

test('health endpoint and ALLOWED_ORIGINS CORS preflight support production deployment', async () => {
  const healthResponse = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthResponse.status, 200);
  const healthBody = await healthResponse.json();
  assert.equal(healthBody.ok, true);
  assert.equal(healthBody.service, 'connect-backend');
  assert.ok(['connected', 'disconnected'].includes(healthBody.database));
  assert.equal(typeof healthBody.uptimeSeconds, 'number');

  const previousAllowedOrigins = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'https://connect.example.com,https://admin.example.com';

  try {
    const allowedPreflight = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://admin.example.com',
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'Content-Type, X-Requested-With',
      },
    });
    assert.equal(allowedPreflight.status, 204);
    assert.equal(
      allowedPreflight.headers.get('access-control-allow-origin'),
      'https://admin.example.com',
    );
    assert.equal(allowedPreflight.headers.get('access-control-allow-credentials'), 'true');
    assert.match(allowedPreflight.headers.get('access-control-allow-methods'), /\bPUT\b/);
    assert.match(allowedPreflight.headers.get('access-control-allow-headers'), /X-Requested-With/);
    assert.equal(allowedPreflight.headers.get('cross-origin-resource-policy'), 'cross-origin');

    const disallowedPreflight = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(disallowedPreflight.status, 403);
    assert.equal(disallowedPreflight.headers.get('access-control-allow-origin'), null);
  } finally {
    if (previousAllowedOrigins === undefined) {
      delete process.env.ALLOWED_ORIGINS;
    } else {
      process.env.ALLOWED_ORIGINS = previousAllowedOrigins;
    }
  }
});

test('hideAddress stores user address securely while hiding it from public lookup responses', async () => {
  const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'test-admin', password: 'test-password' }),
  });
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.get('set-cookie').split(';')[0];

  const batchRes = await fetch(`${baseUrl}/api/admin/serials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ quantity: 1, description: 'Hide address test' }),
  });
  assert.equal(batchRes.status, 201);
  const { accounts: createdAccounts } = await batchRes.json();
  const serial = createdAccounts[0].serialNumber;

  const activateRes = await fetch(`${baseUrl}/api/accounts/${serial}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'house',
      email: 'private-owner@example.com',
      ownerName: 'Private Owner',
      contactNumber: '9876543210',
      propertyNumber: 'H-42',
      propertyAddress: '42 Secret Lane, Green Park',
      addressLine: 'Near Old Banyan Tree',
      state: 'Maharashtra',
      district: 'Pune',
      taluka: 'Haveli',
      pincode: '411001',
      locationUrl: 'https://maps.google.com/?q=18.5204,73.8567',
      hideAddress: true,
    }),
  });
  assert.equal(activateRes.status, 200);
  const activateBody = await activateRes.json();
  assert.equal(activateBody.account.hideAddress, true);
  assert.equal(activateBody.account.propertyAddress, undefined);
  assert.equal(activateBody.account.addressLine, undefined);
  assert.equal(activateBody.account.state, undefined);
  assert.equal(activateBody.account.locationUrl, undefined);

  const publicLookup = await fetch(`${baseUrl}/api/accounts/${serial}`);
  assert.equal(publicLookup.status, 200);
  const publicBody = await publicLookup.json();
  assert.equal(publicBody.account.hideAddress, true);
  assert.equal(publicBody.account.ownerName, 'Private Owner');
  assert.equal(publicBody.account.contactNumber, '9876543210');
  assert.equal(publicBody.account.propertyAddress, undefined);
  assert.equal(publicBody.account.addressLine, undefined);
  assert.equal(publicBody.account.state, undefined);
  assert.equal(publicBody.account.district, undefined);
  assert.equal(publicBody.account.taluka, undefined);
  assert.equal(publicBody.account.pincode, undefined);
  assert.equal(publicBody.account.locationUrl, undefined);

  const savedRecord = await Account.findOne({ serialNumber: serial }).lean();
  assert.ok(savedRecord);
  assert.ok(savedRecord.activatedAt instanceof Date);
  assert.equal(savedRecord.hideAddress, true);
  assert.equal(savedRecord.propertyAddress, '42 Secret Lane, Green Park');
  assert.equal(savedRecord.addressLine, 'Near Old Banyan Tree');
  assert.equal(savedRecord.state, 'Maharashtra');
  assert.equal(savedRecord.pincode, '411001');
  assert.equal(savedRecord.locationUrl, 'https://maps.google.com/?q=18.5204,73.8567');
});
