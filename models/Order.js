const mongoose = require('mongoose');

const ORDER_TYPES = ['single', 'bulk'];
const ORDER_STATUSES = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled'];

const orderSchema = new mongoose.Schema(
  {
    orderNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 40,
    },
    orderType: {
      type: String,
      required: true,
      enum: ORDER_TYPES,
    },
    buyerName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    businessName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 20,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    deliveryAddress: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    city: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    pincode: {
      type: String,
      required: true,
      trim: true,
      maxlength: 12,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
    },
    mrpPerPacket: {
      type: Number,
      required: true,
      min: 0,
    },
    sellingPricePerPacket: {
      type: Number,
      required: true,
      min: 0,
    },
    unitCost: {
      type: Number,
      required: true,
      min: 0,
    },
    profitPerPacket: {
      type: Number,
      required: true,
      min: 0,
    },
    baseAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
    deliveryCharge: {
      type: Number,
      required: true,
      default: 50,
      min: 0,
    },
    gstRate: {
      type: Number,
      required: true,
      default: 18,
      min: 0,
    },
    gstAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    totalResaleValue: {
      type: Number,
      required: true,
      min: 0,
    },
    totalProfit: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: 'pending',
    },
    dispatchMethod: {
      type: String,
      trim: true,
      maxlength: 80,
      default: 'Government Post (India Post)',
    },
    trackingId: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 40,
      default: '',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

orderSchema.index({ createdAt: -1 });
orderSchema.index({ orderType: 1, status: 1, createdAt: -1 });
orderSchema.index({ phone: 1, createdAt: -1 });
orderSchema.index({ email: 1, createdAt: -1 });

module.exports = mongoose.model('Order', orderSchema);
module.exports.ORDER_TYPES = ORDER_TYPES;
module.exports.ORDER_STATUSES = ORDER_STATUSES;
