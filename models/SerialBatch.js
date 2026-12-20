const mongoose = require('mongoose');

const serialBatchSchema = new mongoose.Schema(
  {
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      max: 100,
    },
    serialNumbers: {
      type: [String],
      required: true,
      validate: {
        validator(serialNumbers) {
          return serialNumbers.length === this.quantity;
        },
        message: 'Batch quantity must match its serial number count.',
      },
    },
  },
  { timestamps: true },
);

serialBatchSchema.index({ createdAt: -1, _id: -1 });
serialBatchSchema.index({ serialNumbers: 1 });

module.exports = mongoose.model('SerialBatch', serialBatchSchema);
