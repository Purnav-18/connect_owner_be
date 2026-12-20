const fs = require('node:fs/promises');
const path = require('node:path');
const mongoose = require('mongoose');

const Account = require('../models/Account');
const BackupHistory = require('../models/BackupHistory');
const Order = require('../models/Order');
const SerialBatch = require('../models/SerialBatch');
const SerialSequence = require('../models/SerialSequence');

const BACKUP_FORMAT = 'connect-registry-backup';
const BACKUP_VERSION = 1;
const MONGO_URI_REGEX = /^mongodb(\+srv)?:\/\//i;
const OBJECT_ID_REGEX = /^[0-9a-f]{24}$/i;
const BACKUP_FILE_PREFIX = 'connect-db-backup-';

const COLLECTION_DEFS = [
  { key: 'accounts', model: Account, modelName: 'Account', uniqueField: 'serialNumber' },
  { key: 'serialBatches', model: SerialBatch, modelName: 'SerialBatch', uniqueField: '_id' },
  { key: 'serialSequences', model: SerialSequence, modelName: 'SerialSequence', uniqueField: '_id' },
  { key: 'orders', model: Order, modelName: 'Order', uniqueField: 'orderNumber' },
];

const APP_ROOT_DIR = path.resolve(__dirname, '..', '..');
const FORBIDDEN_SYSTEM_DIRS = [
  path.resolve('C:\\Windows'),
  path.resolve('C:\\Program Files'),
  path.resolve('C:\\Program Files (x86)'),
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/System',
];

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function getDefaultBackupDir() {
  const configured = trimText(process.env.DEFAULT_BACKUP_DIR);
  return configured ? path.resolve(configured) : APP_ROOT_DIR;
}

function maskMongoUri(rawUri) {
  const uri = trimText(rawUri);
  if (!uri) {
    return 'Not configured';
  }
  return uri.replace(
    /^(mongodb(?:\+srv)?:\/\/)([^/:?#]+):([^@/?#]+)@/i,
    '$1$2:***@',
  );
}

function parseMongoTargetInfo(rawUri) {
  const uri = trimText(rawUri);
  if (!uri || !MONGO_URI_REGEX.test(uri)) {
    return { error: 'Enter a valid MongoDB URL starting with mongodb:// or mongodb+srv://.' };
  }
  if (/[\r\n\0]/.test(uri)) {
    return { error: 'MongoDB URL contains invalid control characters.' };
  }

  try {
    const parsed = new URL(uri);
    const dbName = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (!parsed.hostname || !dbName) {
      return {
        error:
          'Include a database name at the end of the MongoDB URL (for example, mongodb://127.0.0.1:27017/connect_backup).',
      };
    }
    return {
      uri,
      host: parsed.host.toLowerCase(),
      dbName,
      maskedUri: maskMongoUri(uri),
    };
  } catch {
    return { error: 'Enter a valid MongoDB URL.' };
  }
}

function isSameDatabaseTarget(targetInfo) {
  const currentUri = trimText(process.env.MONGODB_URI);
  if (!currentUri) {
    return false;
  }
  const currentInfo = parseMongoTargetInfo(currentUri);
  if (currentInfo.error) {
    return false;
  }
  return (
    currentInfo.host === targetInfo.host &&
    currentInfo.dbName === targetInfo.dbName
  );
}

function isPathInside(parentPath, childPath) {
  const relative = path.relative(parentPath, childPath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function validateLocalPath(rawPath) {
  const trimmed = trimText(rawPath);
  if (!trimmed) {
    return { error: 'Enter a local laptop folder or .json file path.' };
  }
  if (/[\0\r\n]/.test(trimmed)) {
    return { error: 'Local path contains invalid characters.' };
  }
  if (trimmed.length > 260) {
    return { error: 'Local path must be 260 characters or fewer.' };
  }

  const resolved = path.resolve(trimmed);

  for (const forbidden of FORBIDDEN_SYSTEM_DIRS) {
    if (isPathInside(forbidden, resolved)) {
      return { error: 'Cannot write backups inside system directories.' };
    }
  }

  if (
    isPathInside(path.join(APP_ROOT_DIR, 'backend'), resolved) ||
    isPathInside(path.join(APP_ROOT_DIR, 'frontend'), resolved)
  ) {
    return {
      error: 'Choose a backup folder outside the backend and frontend source directories.',
    };
  }

  return { resolved };
}

const DATED_FOLDER_REGEX = /^(\d{4}-\d{2}-\d{2})(?: \((\d+)\))?$/;
const MAX_SAME_DAY_BACKUPS = 500;

function buildDateLabel(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

function buildTimestampLabel(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return (
    buildDateLabel(date) +
    '_' +
    [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('-')
  );
}

async function writeJsonAtomic(filePath, data) {
  const tempFilePath = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(tempFilePath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tempFilePath, filePath);
}

async function createDatedBackupFolder(baseDir, date = new Date()) {
  await fs.mkdir(baseDir, { recursive: true });
  const dateLabel = buildDateLabel(date);

  for (let attempt = 1; attempt <= MAX_SAME_DAY_BACKUPS; attempt += 1) {
    const folderName = attempt === 1 ? dateLabel : `${dateLabel} (${attempt})`;
    const snapshotDir = path.join(baseDir, folderName);
    try {
      await fs.mkdir(snapshotDir, { recursive: false });
      return { snapshotDir, folderName };
    } catch (error) {
      if (error?.code === 'EEXIST') {
        continue;
      }
      throw error;
    }
  }

  throw new Error('Reached maximum daily backup folders in the selected directory.');
}

function parseDatedFolderName(name) {
  const match = typeof name === 'string' ? name.match(DATED_FOLDER_REGEX) : null;
  if (!match) {
    return null;
  }
  return {
    name,
    date: match[1],
    sequence: match[2] ? Number.parseInt(match[2], 10) : 1,
  };
}

function serializeValue(value) {
  if (value === null || value === undefined) {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value._bsontype === 'Decimal128' || value instanceof mongoose.Types.Decimal128) {
    return value.toString();
  }
  if (value._bsontype === 'ObjectId' || value instanceof mongoose.Types.ObjectId) {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(serializeValue);
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = serializeValue(v);
      }
    }
    return out;
  }
  return value;
}

function deserializeDocForMongo(collectionKey, rawDoc) {
  if (!rawDoc || typeof rawDoc !== 'object' || Array.isArray(rawDoc)) {
    throw new Error(`Invalid document in ${collectionKey}.`);
  }

  const doc = { ...rawDoc };

  if (collectionKey === 'serialSequences') {
    if (typeof doc._id !== 'string' || !doc._id.trim()) {
      throw new Error('SerialSequence document is missing a valid _id.');
    }
    const numericString = String(doc.value ?? '').trim();
    if (!/^\d+$/.test(numericString)) {
      throw new Error('SerialSequence value must be a non-negative integer string.');
    }
    doc.value = mongoose.Types.Decimal128.fromString(numericString);
    return doc;
  }

  if (typeof doc._id === 'string' && OBJECT_ID_REGEX.test(doc._id)) {
    doc._id = new mongoose.Types.ObjectId(doc._id);
  } else {
    delete doc._id;
  }

  if (doc.createdAt) {
    const createdAt = new Date(doc.createdAt);
    if (!Number.isNaN(createdAt.getTime())) {
      doc.createdAt = createdAt;
    }
  }
  if (doc.updatedAt) {
    const updatedAt = new Date(doc.updatedAt);
    if (!Number.isNaN(updatedAt.getTime())) {
      doc.updatedAt = updatedAt;
    }
  }

  if (collectionKey === 'accounts' && typeof doc.serialNumber !== 'string') {
    throw new Error('Account document is missing serialNumber.');
  }
  if (collectionKey === 'serialBatches' && !Array.isArray(doc.serialNumbers)) {
    throw new Error('SerialBatch document is missing serialNumbers.');
  }
  if (collectionKey === 'orders' && typeof doc.orderNumber !== 'string') {
    throw new Error('Order document is missing orderNumber.');
  }

  return doc;
}

function registerTargetModels(connection) {
  return {
    accounts:
      connection.models.Account || connection.model('Account', Account.schema),
    serialBatches:
      connection.models.SerialBatch ||
      connection.model('SerialBatch', SerialBatch.schema),
    serialSequences:
      connection.models.SerialSequence ||
      connection.model('SerialSequence', SerialSequence.schema),
    orders:
      connection.models.Order || connection.model('Order', Order.schema),
  };
}

async function readSnapshotFromModels(modelsByKey, sourceDatabaseName = '') {
  const [accounts, serialBatches, serialSequences, orders] = await Promise.all([
    modelsByKey.accounts.find({}).lean(),
    modelsByKey.serialBatches.find({}).lean(),
    modelsByKey.serialSequences.find({}).lean(),
    modelsByKey.orders.find({}).lean(),
  ]);

  const collections = {
    accounts: accounts.map(serializeValue),
    serialBatches: serialBatches.map(serializeValue),
    serialSequences: serialSequences.map((doc) => ({
      _id: String(doc._id),
      value: doc.value != null ? String(doc.value.toString()) : '0',
    })),
    orders: orders.map(serializeValue),
  };

  const counts = {
    accounts: collections.accounts.length,
    serialBatches: collections.serialBatches.length,
    serialSequences: collections.serialSequences.length,
    orders: collections.orders.length,
  };
  counts.total =
    counts.accounts +
    counts.serialBatches +
    counts.serialSequences +
    counts.orders;

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    sourceDatabase: sourceDatabaseName || mongoose.connection?.name || 'serial_accounts',
    counts,
    collections,
  };
}

function validateSnapshotPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { error: 'Backup payload must be a JSON object.' };
  }
  if (payload.format && payload.format !== BACKUP_FORMAT) {
    return { error: 'Unsupported backup file format.' };
  }
  const collections = payload.collections;
  if (!collections || typeof collections !== 'object' || Array.isArray(collections)) {
    return { error: 'Backup data is missing the collections object.' };
  }

  const normalized = {};
  const counts = { total: 0 };

  for (const def of COLLECTION_DEFS) {
    const rawList = collections[def.key];
    if (!Array.isArray(rawList)) {
      return { error: `Backup data is missing the "${def.key}" array.` };
    }
    normalized[def.key] = rawList.map((doc) => deserializeDocForMongo(def.key, doc));
    counts[def.key] = normalized[def.key].length;
    counts.total += normalized[def.key].length;
  }

  return { collections: normalized, counts };
}

async function writeSnapshotToModels(modelsByKey, parsedSnapshot, mode = 'replace') {
  for (const def of COLLECTION_DEFS) {
    const TargetModel = modelsByKey[def.key];
    const docs = parsedSnapshot.collections[def.key];

    if (mode === 'replace') {
      await TargetModel.deleteMany({});
      if (docs.length > 0) {
        await TargetModel.collection.insertMany(docs, { ordered: false });
      }
      if (typeof TargetModel.createIndexes === 'function') {
        await TargetModel.createIndexes();
      }
    } else {
      if (docs.length > 0) {
        const ops = docs.map((doc) => {
          if (def.uniqueField === '_id') {
            const targetId = doc._id || new mongoose.Types.ObjectId();
            return {
              replaceOne: {
                filter: { _id: targetId },
                replacement: { ...doc, _id: targetId },
                upsert: true,
              },
            };
          }

          const { _id, ...fieldsWithoutId } = doc;
          return {
            updateOne: {
              filter: { [def.uniqueField]: doc[def.uniqueField] },
              update: {
                $set: fieldsWithoutId,
                ...(_id ? { $setOnInsert: { _id } } : {}),
              },
              upsert: true,
            },
          };
        });
        await TargetModel.collection.bulkWrite(ops, { ordered: false });
      }
    }
  }
}

async function withExternalConnection(mongoUri, workFn) {
  const conn = mongoose.createConnection(mongoUri, {
    serverSelectionTimeoutMS: 8000,
    connectTimeoutMS: 8000,
  });
  try {
    await conn.asPromise();
    const modelsByKey = registerTargetModels(conn);
    return await workFn(conn, modelsByKey);
  } finally {
    await conn.close().catch(() => {});
  }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePositiveInt(value, fallback, max = 5000) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, max);
}

const STORAGE_COLLECTION_META = [
  { key: 'accounts', label: 'CO IDs', model: Account, color: '#4f46e5' },
  { key: 'serialbatches', label: 'Batches', model: SerialBatch, color: '#0ea5e9' },
  { key: 'serialsequences', label: 'Sequences', model: SerialSequence, color: '#8b5cf6' },
  { key: 'orders', label: 'Orders', model: Order, color: '#f59e0b' },
  { key: 'backuphistories', label: 'Backup logs', model: BackupHistory, color: '#10b981' },
];

function resolveStorageLimitMb() {
  const parsed = Number.parseInt(String(process.env.MONGODB_STORAGE_LIMIT_MB ?? '512'), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 512;
  }
  return Math.min(parsed, 1024 * 1024);
}

async function getDatabaseStorageStats() {
  const limitMb = resolveStorageLimitMb();
  const limitBytes = limitMb * 1024 * 1024;
  const db = mongoose.connection?.readyState === 1 ? mongoose.connection.db : null;

  if (!db) {
    return {
      limitMb,
      limitBytes,
      usedBytes: 0,
      freeBytes: limitBytes,
      dataBytes: 0,
      storageBytes: 0,
      indexBytes: 0,
      usedPercent: 0,
      totalObjects: 0,
      collections: STORAGE_COLLECTION_META.map((item) => ({
        key: item.key,
        label: item.label,
        color: item.color,
        count: 0,
        dataBytes: 0,
        storageBytes: 0,
        indexBytes: 0,
        totalBytes: 0,
        percentOfUsed: 0,
        percentOfQuota: 0,
      })),
    };
  }

  const [dbStats, collectionStatsList] = await Promise.all([
    db.stats().catch(() => null),
    Promise.all(
      STORAGE_COLLECTION_META.map(async (item) => {
        const colName = item.model.collection?.collectionName || item.key;
        try {
          const rows = await db
            .collection(colName)
            .aggregate([{ $collStats: { storageStats: {} } }])
            .toArray();
          const st = rows[0]?.storageStats;
          if (!st) {
            return {
              ...item,
              count: 0,
              dataBytes: 0,
              storageBytes: 0,
              indexBytes: 0,
              totalBytes: 0,
            };
          }
          const storageBytes = Number(st.storageSize || 0);
          const indexBytes = Number(st.totalIndexSize || 0);
          const totalBytes = Number(st.totalSize ?? storageBytes + indexBytes);
          return {
            key: item.key,
            label: item.label,
            color: item.color,
            count: Number(st.count || 0),
            dataBytes: Number(st.size || 0),
            storageBytes,
            indexBytes,
            totalBytes,
          };
        } catch {
          return {
            key: item.key,
            label: item.label,
            color: item.color,
            count: 0,
            dataBytes: 0,
            storageBytes: 0,
            indexBytes: 0,
            totalBytes: 0,
          };
        }
      }),
    ),
  ]);

  const sumCollectionsBytes = collectionStatsList.reduce((sum, item) => sum + item.totalBytes, 0);
  const storageBytes = Number(dbStats?.storageSize || 0);
  const indexBytes = Number(dbStats?.indexSize || 0);
  const dataBytes = Number(dbStats?.dataSize || 0);
  const rawDbTotal = Number(dbStats?.totalSize ?? storageBytes + indexBytes);
  const usedBytes = Math.max(rawDbTotal, sumCollectionsBytes);
  const freeBytes = Math.max(0, limitBytes - usedBytes);
  const usedPercent = limitBytes > 0 ? Math.min(100, (usedBytes / limitBytes) * 100) : 0;
  const shareDenominator = sumCollectionsBytes > 0 ? sumCollectionsBytes : usedBytes;

  return {
    limitMb,
    limitBytes,
    usedBytes,
    freeBytes,
    dataBytes,
    storageBytes,
    indexBytes,
    usedPercent: Number(usedPercent.toFixed(4)),
    totalObjects: Number(dbStats?.objects || 0),
    collections: collectionStatsList.map((item) => ({
      key: item.key,
      label: item.label,
      color: item.color,
      count: item.count,
      dataBytes: item.dataBytes,
      storageBytes: item.storageBytes,
      indexBytes: item.indexBytes,
      totalBytes: item.totalBytes,
      percentOfUsed:
        shareDenominator > 0
          ? Number(((item.totalBytes / shareDenominator) * 100).toFixed(2))
          : 0,
      percentOfQuota:
        limitBytes > 0
          ? Number(((item.totalBytes / limitBytes) * 100).toFixed(4))
          : 0,
    })),
  };
}

function serializeHistoryItem(doc) {
  return {
    id: doc._id ? String(doc._id) : '',
    targetType: doc.targetType,
    destination: doc.destination,
    folderName: doc.folderName || '',
    files: Array.isArray(doc.files) ? doc.files : [],
    mode: doc.mode || 'separate-files',
    status: doc.status || 'completed',
    errorMessage: doc.errorMessage || '',
    counts: {
      accounts: doc.counts?.accounts ?? 0,
      serialBatches: doc.counts?.serialBatches ?? 0,
      serialSequences: doc.counts?.serialSequences ?? 0,
      orders: doc.counts?.orders ?? 0,
      total: doc.counts?.total ?? 0,
    },
    createdAt: doc.createdAt,
  };
}

async function getBackupSummaryStats() {
  const [summary] = await BackupHistory.aggregate([
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $group: {
        _id: null,
        totalBackups: { $sum: 1 },
        completedBackups: {
          $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
        },
        failedBackups: {
          $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] },
        },
        localBackups: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ['$targetType', 'local'] }, { $eq: ['$status', 'completed'] }] },
              1,
              0,
            ],
          },
        },
        mongoBackups: {
          $sum: {
            $cond: [
              { $and: [{ $eq: ['$targetType', 'mongodb'] }, { $eq: ['$status', 'completed'] }] },
              1,
              0,
            ],
          },
        },
        totalDocumentsBackedUp: {
          $sum: {
            $cond: [{ $eq: ['$status', 'completed'] }, { $ifNull: ['$counts.total', 0] }, 0],
          },
        },
        lastBackupAt: { $first: '$createdAt' },
        lastDestination: { $first: '$destination' },
        lastTargetType: { $first: '$targetType' },
      },
    },
  ]);

  return {
    totalBackups: summary?.totalBackups ?? 0,
    completedBackups: summary?.completedBackups ?? 0,
    failedBackups: summary?.failedBackups ?? 0,
    localBackups: summary?.localBackups ?? 0,
    mongoBackups: summary?.mongoBackups ?? 0,
    totalDocumentsBackedUp: summary?.totalDocumentsBackedUp ?? 0,
    lastBackupAt: summary?.lastBackupAt || null,
    lastDestination: summary?.lastDestination || '',
    lastTargetType: summary?.lastTargetType || '',
  };
}

async function recordBackupHistory(entry) {
  try {
    const saved = await BackupHistory.create(entry);
    return serializeHistoryItem(saved);
  } catch (error) {
    console.error('Could not record backup history:', error.message);
    return null;
  }
}

async function getRestoreStatus(req, res, next) {
  try {
    const page = parsePositiveInt(req.query?.page, 1, 100000);
    const limit = parsePositiveInt(req.query?.limit, 10, 100);
    const targetType = trimText(req.query?.targetType).toLowerCase();
    const search = trimText(req.query?.search);

    const historyFilter = {};
    if (['local', 'mongodb'].includes(targetType)) {
      historyFilter.targetType = targetType;
    }
    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      historyFilter.$or = [
        { destination: pattern },
        { folderName: pattern },
        { mode: pattern },
        { status: pattern },
      ];
    }

    const [
      accounts,
      serialBatches,
      serialSequences,
      orders,
      backupSummary,
      totalHistory,
    ] = await Promise.all([
      Account.countDocuments(),
      SerialBatch.countDocuments(),
      SerialSequence.countDocuments(),
      Order.countDocuments(),
      getBackupSummaryStats(),
      BackupHistory.countDocuments(historyFilter),
    ]);

    const totalPages = Math.max(1, Math.ceil(totalHistory / limit));
    const safePage = Math.min(page, totalPages);
    const skip = (safePage - 1) * limit;

    const historyDocs = await BackupHistory.find(historyFilter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const currentUri = trimText(process.env.MONGODB_URI);
    const dbName =
      mongoose.connection?.name ||
      parseMongoTargetInfo(currentUri).dbName ||
      'serial_accounts';
    const host =
      mongoose.connection?.host && mongoose.connection?.port
        ? `${mongoose.connection.host}:${mongoose.connection.port}`
        : parseMongoTargetInfo(currentUri).host || '127.0.0.1:27017';

    return res.json({
      currentDb: {
        maskedUri: maskMongoUri(currentUri),
        databaseName: dbName,
        host,
        connected: mongoose.connection?.readyState === 1,
        defaultBackupDir: getDefaultBackupDir(),
      },
      counts: {
        accounts,
        serialBatches,
        serialSequences,
        orders,
        total: accounts + serialBatches + serialSequences + orders,
      },
      backupSummary,
      history: historyDocs.map(serializeHistoryItem),
      historyPagination: {
        page: safePage,
        limit,
        total: totalHistory,
        totalPages,
        hasNextPage: safePage < totalPages,
        hasPrevPage: safePage > 1,
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function deleteBackupHistoryItem(req, res, next) {
  try {
    const id = trimText(req.params?.id);
    if (!OBJECT_ID_REGEX.test(id)) {
      return res.status(400).json({ error: 'Invalid backup history ID.' });
    }
    const deleted = await BackupHistory.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Backup history entry not found.' });
    }
    const backupSummary = await getBackupSummaryStats();
    return res.json({ deletedId: id, backupSummary });
  } catch (error) {
    return next(error);
  }
}

async function downloadBackupJson(req, res, next) {
  try {
    const snapshot = await readSnapshotFromModels({
      accounts: Account,
      serialBatches: SerialBatch,
      serialSequences: SerialSequence,
      orders: Order,
    });
    const filename = `${BACKUP_FILE_PREFIX}${buildTimestampLabel()}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(JSON.stringify(snapshot, null, 2));
  } catch (error) {
    return next(error);
  }
}

async function exportBackupToTarget(req, res, next) {
  try {
    const targetType = trimText(req.body?.targetType).toLowerCase();
    const mode = trimText(req.body?.mode).toLowerCase() === 'merge' ? 'merge' : 'replace';

    if (!['local', 'mongodb'].includes(targetType)) {
      return res.status(400).json({ error: 'Choose either a local laptop path or a MongoDB URL.' });
    }

    const activeModels = {
      accounts: Account,
      serialBatches: SerialBatch,
      serialSequences: SerialSequence,
      orders: Order,
    };

    if (targetType === 'local') {
      const pathCheck = validateLocalPath(req.body?.localPath);
      if (pathCheck.error) {
        return res.status(400).json({ error: pathCheck.error });
      }

      const snapshot = await readSnapshotFromModels(activeModels);
      const isJsonFileTarget = pathCheck.resolved.toLowerCase().endsWith('.json');

      if (isJsonFileTarget) {
        let stat = null;
        try {
          stat = await fs.stat(pathCheck.resolved);
        } catch {
          stat = null;
        }
        if (!stat?.isDirectory()) {
          await fs.mkdir(path.dirname(pathCheck.resolved), { recursive: true });
          await writeJsonAtomic(pathCheck.resolved, snapshot);
          const historyItem = await recordBackupHistory({
            targetType: 'local',
            destination: pathCheck.resolved,
            folderName: path.basename(pathCheck.resolved),
            files: [path.basename(pathCheck.resolved)],
            mode: 'single-file',
            status: 'completed',
            counts: snapshot.counts,
          });
          return res.json({
            targetType: 'local',
            savedPath: pathCheck.resolved,
            files: [path.basename(pathCheck.resolved)],
            counts: snapshot.counts,
            exportedAt: snapshot.exportedAt,
            historyItem,
            message: `All database records saved to ${pathCheck.resolved}.`,
          });
        }
      }

      const { snapshotDir, folderName } = await createDatedBackupFolder(pathCheck.resolved);
      const savedFiles = COLLECTION_DEFS.map((def) => `${def.key}.json`);

      await Promise.all([
        ...COLLECTION_DEFS.map((def) =>
          writeJsonAtomic(
            path.join(snapshotDir, `${def.key}.json`),
            snapshot.collections[def.key],
          ),
        ),
        writeJsonAtomic(path.join(snapshotDir, 'backup-info.json'), {
          format: BACKUP_FORMAT,
          version: 2,
          exportedAt: snapshot.exportedAt,
          sourceDatabase: snapshot.sourceDatabase,
          folderName,
          counts: snapshot.counts,
          files: savedFiles,
        }),
      ]);

      const historyItem = await recordBackupHistory({
        targetType: 'local',
        destination: snapshotDir,
        folderName,
        files: savedFiles,
        mode: 'separate-files',
        status: 'completed',
        counts: snapshot.counts,
      });

      return res.json({
        targetType: 'local',
        savedPath: snapshotDir,
        folderName,
        files: savedFiles,
        counts: snapshot.counts,
        exportedAt: snapshot.exportedAt,
        historyItem,
        message: `All ${COLLECTION_DEFS.length} collections saved separately to ${snapshotDir}.`,
      });
    }

    const targetInfo = parseMongoTargetInfo(req.body?.targetMongoUri);
    if (targetInfo.error) {
      return res.status(400).json({ error: targetInfo.error });
    }
    if (isSameDatabaseTarget(targetInfo)) {
      return res.status(400).json({
        error:
          'Target MongoDB URL points to the currently active database. Enter a different database name or cluster URL.',
      });
    }

    const snapshot = await readSnapshotFromModels(activeModels);
    const validatedSnapshot = validateSnapshotPayload(snapshot);
    if (validatedSnapshot.error) {
      return res.status(500).json({ error: validatedSnapshot.error });
    }

    try {
      await withExternalConnection(targetInfo.uri, async (_conn, targetModels) => {
        await writeSnapshotToModels(targetModels, validatedSnapshot, mode);
      });
    } catch (connError) {
      console.error('Target MongoDB restore failed:', connError.message);
      await recordBackupHistory({
        targetType: 'mongodb',
        destination: targetInfo.maskedUri,
        folderName: targetInfo.dbName,
        files: COLLECTION_DEFS.map((def) => def.key),
        mode,
        status: 'failed',
        errorMessage: 'Connection or write failed.',
        counts: snapshot.counts,
      });
      return res.status(502).json({
        error:
          'Could not connect or write to the target MongoDB URL. Check that the server is running and the URL/credentials are valid.',
      });
    }

    const historyItem = await recordBackupHistory({
      targetType: 'mongodb',
      destination: targetInfo.maskedUri,
      folderName: targetInfo.dbName,
      files: COLLECTION_DEFS.map((def) => def.key),
      mode,
      status: 'completed',
      counts: snapshot.counts,
    });

    return res.json({
      targetType: 'mongodb',
      maskedTargetUri: targetInfo.maskedUri,
      targetDatabaseName: targetInfo.dbName,
      mode,
      counts: snapshot.counts,
      exportedAt: snapshot.exportedAt,
      historyItem,
      message: `All database records saved to ${targetInfo.maskedUri}.`,
    });
  } catch (error) {
    return next(error);
  }
}

async function readFolderCollectionSnapshot(folderPath) {
  const entries = await fs.readdir(folderPath, { withFileTypes: true });
  const fileNames = new Set(
    entries.filter((entry) => entry.isFile()).map((entry) => entry.name),
  );
  const hasAllCollections = COLLECTION_DEFS.every((def) => fileNames.has(`${def.key}.json`));
  if (!hasAllCollections) {
    return null;
  }

  const collections = {};
  for (const def of COLLECTION_DEFS) {
    const filePath = path.join(folderPath, `${def.key}.json`);
    const rawText = await fs.readFile(filePath, 'utf8');
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error(`Invalid JSON inside ${def.key}.json.`);
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`${def.key}.json must contain an array of records.`);
    }
    collections[def.key] = parsed;
  }

  return {
    format: BACKUP_FORMAT,
    version: 2,
    collections,
  };
}

async function resolveLocalBackupSource(resolvedPath) {
  let stat;
  try {
    stat = await fs.stat(resolvedPath);
  } catch {
    return { error: 'Backup path was not found on this laptop.' };
  }

  if (stat.isFile()) {
    const fileText = await fs.readFile(resolvedPath, 'utf8');
    try {
      return { rawSnapshot: JSON.parse(fileText), restoredFrom: resolvedPath };
    } catch {
      return { error: 'The selected backup file does not contain valid JSON.', status: 400 };
    }
  }

  if (stat.isDirectory()) {
    try {
      const directFolderSnapshot = await readFolderCollectionSnapshot(resolvedPath);
      if (directFolderSnapshot) {
        return { rawSnapshot: directFolderSnapshot, restoredFrom: resolvedPath };
      }

      const entries = await fs.readdir(resolvedPath, { withFileTypes: true });
      const datedSubfolders = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => parseDatedFolderName(entry.name))
        .filter(Boolean)
        .sort((a, b) => {
          if (a.date !== b.date) {
            return b.date.localeCompare(a.date);
          }
          return b.sequence - a.sequence;
        });

      for (const candidate of datedSubfolders) {
        const candidatePath = path.join(resolvedPath, candidate.name);
        const snapshot = await readFolderCollectionSnapshot(candidatePath);
        if (snapshot) {
          return { rawSnapshot: snapshot, restoredFrom: candidatePath };
        }
      }

      const jsonFiles = entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
        .map((entry) => entry.name)
        .sort()
        .reverse();

      if (jsonFiles.length > 0) {
        const preferred =
          jsonFiles.find((name) => name.startsWith(BACKUP_FILE_PREFIX)) || jsonFiles[0];
        const filePath = path.join(resolvedPath, preferred);
        const fileText = await fs.readFile(filePath, 'utf8');
        try {
          return { rawSnapshot: JSON.parse(fileText), restoredFrom: filePath };
        } catch {
          return { error: 'The selected backup file does not contain valid JSON.', status: 400 };
        }
      }

      return { error: 'No dated backup folder or .json backup file was found inside that folder.' };
    } catch (readError) {
      return { error: readError.message || 'Could not read local backup folder.', status: 400 };
    }
  }

  return { error: 'Enter a valid local backup folder or .json file path.' };
}

async function importBackupIntoCurrentDb(req, res, next) {
  try {
    const sourceType = trimText(req.body?.sourceType).toLowerCase();
    const mode = trimText(req.body?.mode).toLowerCase() === 'replace' ? 'replace' : 'merge';

    if (!['local', 'mongodb', 'json'].includes(sourceType)) {
      return res.status(400).json({ error: 'Choose a valid backup source.' });
    }

    let rawSnapshot = null;
    let restoredFrom = '';

    if (sourceType === 'local') {
      const pathCheck = validateLocalPath(req.body?.localPath);
      if (pathCheck.error) {
        return res.status(400).json({ error: pathCheck.error });
      }
      const localLookup = await resolveLocalBackupSource(pathCheck.resolved);
      if (localLookup.error) {
        return res.status(localLookup.status || 404).json({ error: localLookup.error });
      }
      rawSnapshot = localLookup.rawSnapshot;
      restoredFrom = localLookup.restoredFrom;
    } else if (sourceType === 'mongodb') {
      const sourceInfo = parseMongoTargetInfo(req.body?.sourceMongoUri);
      if (sourceInfo.error) {
        return res.status(400).json({ error: sourceInfo.error });
      }
      if (isSameDatabaseTarget(sourceInfo)) {
        return res.status(400).json({
          error: 'Source MongoDB URL points to the currently active database.',
        });
      }
      try {
        rawSnapshot = await withExternalConnection(
          sourceInfo.uri,
          async (_conn, sourceModels) => readSnapshotFromModels(sourceModels, sourceInfo.dbName),
        );
      } catch (connError) {
        console.error('Source MongoDB read failed:', connError.message);
        return res.status(502).json({
          error:
            'Could not connect or read from the source MongoDB URL. Check that the server is running and accessible.',
        });
      }
      restoredFrom = sourceInfo.maskedUri;
    } else {
      rawSnapshot = req.body?.backupData;
      restoredFrom = 'Uploaded JSON backup';
    }

    let validatedSnapshot;
    try {
      validatedSnapshot = validateSnapshotPayload(rawSnapshot);
    } catch (validationError) {
      return res.status(400).json({ error: validationError.message });
    }
    if (validatedSnapshot.error) {
      return res.status(400).json({ error: validatedSnapshot.error });
    }

    await writeSnapshotToModels(
      {
        accounts: Account,
        serialBatches: SerialBatch,
        serialSequences: SerialSequence,
        orders: Order,
      },
      validatedSnapshot,
      mode,
    );

    return res.json({
      sourceType,
      mode,
      restoredFrom,
      counts: validatedSnapshot.counts,
      restoredAt: new Date().toISOString(),
      message: `Database restored (${mode}) from ${restoredFrom}.`,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  deleteBackupHistoryItem,
  downloadBackupJson,
  exportBackupToTarget,
  getBackupSummaryStats,
  getDatabaseStorageStats,
  getRestoreStatus,
  importBackupIntoCurrentDb,
  maskMongoUri,
};
