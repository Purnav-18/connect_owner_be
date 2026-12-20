const mongoose = require('mongoose');

const serialSequenceSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    value: {
      type: mongoose.Schema.Types.Decimal128,
      required: true,
    },
  },
  { versionKey: false },
);

module.exports = mongoose.model('SerialSequence', serialSequenceSchema);
