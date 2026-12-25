const mongoose = require('mongoose');

const categories = ['vehicle', 'house', 'shop', 'doctor', 'car', 'bike'];
const weekDays = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

const scheduleSlotSchema = new mongoose.Schema(
  {
    day: {
      type: String,
      enum: weekDays,
      required: true,
    },
    morningOpen: { type: String, trim: true, match: timePattern },
    morningClose: { type: String, trim: true, match: timePattern },
    eveningOpen: { type: String, trim: true, match: timePattern },
    eveningClose: { type: String, trim: true, match: timePattern },
  },
  { _id: false },
);

const accountSchema = new mongoose.Schema(
  {
    serialNumber: {
      type: String,
      required: true,
      unique: true,
      match: /^\d{1,32}$/,
    },
    status: {
      type: String,
      enum: ['inactive', 'active'],
      default: 'active',
      required: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      required() {
        return this.status !== 'inactive';
      },
    },
    category: {
      type: String,
      required() {
        return this.status !== 'inactive';
      },
      enum: categories,
    },
    ownerName: {
      type: String,
      required() {
        return this.status !== 'inactive';
      },
      trim: true,
      maxlength: 100,
    },
    contactNumber: {
      type: String,
      required() {
        return this.status !== 'inactive';
      },
      trim: true,
      match: /^\+?[0-9]{7,15}$/,
    },
    emergencyNumber: {
      type: String,
      trim: true,
      match: /^\+?[0-9]{7,15}$/,
    },
    vehicleNumber: {
      type: String,
      trim: true,
      maxlength: 30,
      required() {
        return this.status !== 'inactive' && ['vehicle', 'car', 'bike'].includes(this.category);
      },
    },
    propertyNumber: {
      type: String,
      trim: true,
      maxlength: 50,
    },
    propertyAddress: {
      type: String,
      trim: true,
      maxlength: 300,
      required() {
        return this.status !== 'inactive' && ['house', 'shop', 'doctor'].includes(this.category);
      },
    },
    addressLine: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    state: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    district: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    taluka: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    pincode: {
      type: String,
      trim: true,
      match: /^\d{6}$/,
    },
    locationUrl: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    websiteUrl: {
      type: String,
      trim: true,
      maxlength: 2000,
      required() {
        return this.status !== 'inactive' && this.category === 'doctor';
      },
    },
    hideAddress: {
      type: Boolean,
      default: false,
    },
    activatedAt: {
      type: Date,
    },
    weeklySchedule: {
      type: [scheduleSlotSchema],
      default: undefined,
    },
  },
  { timestamps: true },
);

accountSchema.index({ createdAt: -1, _id: -1 });
accountSchema.index({ status: 1, category: 1, createdAt: -1 });

module.exports = mongoose.model('Account', accountSchema);
