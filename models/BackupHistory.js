const mongoose = require('mongoose');

const BACKUP_TARGET_TYPES = ['local', 'mongodb'];
const BACKUP_STATUSES = ['completed', 'failed'];

const backupHistorySchema = new mongoose.Schema(
  {
    targetType: {
      type: String,
      required: true,
      enum: BACKUP_TARGET_TYPES,
    },
    destination: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    folderName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
    files: {
      type: [String],
      default: [],
    },
    mode: {
      type: String,
      trim: true,
      maxlength: 40,
      default: 'separate-files',
    },
    status: {
      type: String,
      enum: BACKUP_STATUSES,
      default: 'completed',
      required: true,
    },
    errorMessage: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    counts: {
      accounts: { type: Number, default: 0, min: 0 },
      serialBatches: { type: Number, default: 0, min: 0 },
      serialSequences: { type: Number, default: 0, min: 0 },
      orders: { type: Number, default: 0, min: 0 },
      total: { type: Number, default: 0, min: 0 },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

backupHistorySchema.index({ createdAt: -1, _id: -1 });
backupHistorySchema.index({ targetType: 1, createdAt: -1 });

module.exports = mongoose.model('BackupHistory', backupHistorySchema);
