const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Order = require('../models/Order');

const { ORDER_STATUSES, ORDER_TYPES } = Order;

const PRICING = {
  mrpPerPacket: 299,
  sellingPricePerPacket: 199,
  distributorProfitPerPacket: 30,
  distributorCostPerPacket: 169,
  deliveryCharge: 50,
  gstRate: 18,
  bulkMinQuantity: 10,
  bulkStepQuantity: 5,
  singleMaxQuantity: 9,
  bulkMaxQuantity: 10000,
};

const PHONE_REGEX = /^\+?[0-9]{7,15}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PINCODE_REGEX = /^[A-Za-z0-9\s-]{4,12}$/;
const ORDER_NUMBER_REGEX = /^ORD-[A-Z0-9-]{4,36}$/i;
const MAX_PAGE_SIZE = 5000;

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePositiveInt(value, fallback, max = MAX_PAGE_SIZE) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, max);
}

function buildOrderNumber() {
  const timestampPart = Date.now().toString(36).toUpperCase().slice(-5);
  const randomPart = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `ORD-${timestampPart}${randomPart}`;
}

function calculateOrderPricing(orderType, quantity) {
  const isBulk = orderType === 'bulk';
  const unitCost = isBulk
    ? PRICING.distributorCostPerPacket
    : PRICING.sellingPricePerPacket;
  const profitPerPacket = isBulk ? PRICING.distributorProfitPerPacket : 0;
  const totalAmount = quantity * unitCost;
  const deliveryCharge = PRICING.deliveryCharge;
  const gstRate = PRICING.gstRate;
  const gstAmount = Math.round((totalAmount * gstRate) / (100 + gstRate));
  const subtotal = totalAmount - gstAmount;
  const baseAmount = Math.max(0, subtotal - deliveryCharge);

  return {
    mrpPerPacket: PRICING.mrpPerPacket,
    sellingPricePerPacket: PRICING.sellingPricePerPacket,
    unitCost,
    profitPerPacket,
    baseAmount,
    subtotal,
    deliveryCharge,
    gstRate,
    gstAmount,
    totalAmount,
    totalResaleValue: quantity * PRICING.sellingPricePerPacket,
    totalProfit: quantity * profitPerPacket,
  };
}

function formatOrderResponse(order) {
  return {
    id: String(order._id || order.orderNumber),
    orderNumber: order.orderNumber,
    orderType: order.orderType,
    buyerName: order.buyerName,
    businessName: order.businessName || '',
    phone: order.phone,
    email: order.email,
    deliveryAddress: order.deliveryAddress,
    city: order.city,
    pincode: order.pincode,
    notes: order.notes || '',
    quantity: order.quantity,
    mrpPerPacket: order.mrpPerPacket,
    sellingPricePerPacket: order.sellingPricePerPacket,
    unitCost: order.unitCost,
    profitPerPacket: order.profitPerPacket,
    baseAmount: order.baseAmount ?? Math.max(0, (order.subtotal ?? order.totalAmount) - (order.deliveryCharge ?? PRICING.deliveryCharge)),
    subtotal: order.subtotal ?? order.totalAmount - (order.gstAmount ?? 0),
    deliveryCharge: order.deliveryCharge ?? PRICING.deliveryCharge,
    gstRate: order.gstRate ?? PRICING.gstRate,
    gstAmount: order.gstAmount ?? 0,
    totalAmount: order.totalAmount,
    totalResaleValue: order.totalResaleValue,
    totalProfit: order.totalProfit,
    status: order.status || 'pending',
    dispatchMethod: order.dispatchMethod || 'Government Post (India Post)',
    trackingId: order.trackingId || '',
    createdAt: order.createdAt,
  };
}

function validateOrderPayload(payload) {
  const orderType = trimText(payload?.orderType).toLowerCase();
  if (!ORDER_TYPES.includes(orderType)) {
    return { error: 'Select either Single Packet or Bulk Distributor order.' };
  }

  const rawQuantity = Number(payload?.quantity);
  if (!Number.isInteger(rawQuantity) || rawQuantity < 1) {
    return { error: 'Quantity must be a whole number.' };
  }

  if (orderType === 'single' && rawQuantity > PRICING.singleMaxQuantity) {
    return {
      error: `Single user orders allow 1 to ${PRICING.singleMaxQuantity} packets. Switch to Bulk Distributor for 10+ packets.`,
    };
  }

  if (orderType === 'bulk') {
    if (rawQuantity < PRICING.bulkMinQuantity) {
      return {
        error: `Bulk distributor orders require a minimum of ${PRICING.bulkMinQuantity} packets.`,
      };
    }
    if ((rawQuantity - PRICING.bulkMinQuantity) % PRICING.bulkStepQuantity !== 0) {
      return {
        error: `Bulk distributor quantity must start at ${PRICING.bulkMinQuantity} and increase in steps of +${PRICING.bulkStepQuantity} (e.g. 10, 15, 20, 25).`,
      };
    }
    if (rawQuantity > PRICING.bulkMaxQuantity) {
      return { error: `Bulk orders cannot exceed ${PRICING.bulkMaxQuantity} packets at once.` };
    }
  }

  const buyerName = trimText(payload?.buyerName);
  const businessName = trimText(payload?.businessName);
  const phone = trimText(payload?.phone).replace(/[\s()-]/g, '');
  const email = trimText(payload?.email).toLowerCase();
  const deliveryAddress = trimText(payload?.deliveryAddress);
  const city = trimText(payload?.city);
  const pincode = trimText(payload?.pincode);
  const notes = trimText(payload?.notes);

  if (!buyerName || buyerName.length > 100) {
    return { error: 'Please enter the buyer full name (max 100 characters).' };
  }
  if (businessName.length > 120) {
    return { error: 'Business or shop name must be 120 characters or fewer.' };
  }
  if (!PHONE_REGEX.test(phone)) {
    return { error: 'Please enter a valid 7 to 15 digit phone number.' };
  }
  if (!EMAIL_REGEX.test(email) || email.length > 254) {
    return { error: 'Please enter a valid email address.' };
  }
  if (!deliveryAddress || deliveryAddress.length > 300) {
    return { error: 'Please enter the full delivery address (max 300 characters).' };
  }
  if (!city || city.length > 80) {
    return { error: 'Please enter the city name.' };
  }
  if (!PINCODE_REGEX.test(pincode)) {
    return { error: 'Please enter a valid PIN / postal code.' };
  }
  if (notes.length > 300) {
    return { error: 'Order notes must be 300 characters or fewer.' };
  }

  return {
    data: {
      orderType,
      quantity: rawQuantity,
      buyerName,
      businessName,
      phone,
      email,
      deliveryAddress,
      city,
      pincode,
      notes,
      ...calculateOrderPricing(orderType, rawQuantity),
    },
  };
}

async function createOrder(req, res, next) {
  try {
    const validated = validateOrderPayload(req.body);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    const order = await Order.create({
      orderNumber: buildOrderNumber(),
      ...validated.data,
      status: 'pending',
    });

    return res.status(201).json({ order: formatOrderResponse(order) });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'Please retry placing the order.' });
    }
    return next(error);
  }
}

async function getOrderSummaryStats() {
  const statsRows = await Order.aggregate([
    {
      $group: {
        _id: null,
        totalOrders: { $sum: 1 },
        pendingOrders: {
          $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] },
        },
        singleOrders: {
          $sum: { $cond: [{ $eq: ['$orderType', 'single'] }, 1, 0] },
        },
        bulkOrders: {
          $sum: { $cond: [{ $eq: ['$orderType', 'bulk'] }, 1, 0] },
        },
        totalPackets: { $sum: '$quantity' },
        totalRevenue: { $sum: '$totalAmount' },
        totalDistributorProfit: { $sum: '$totalProfit' },
      },
    },
  ]);

  const rawStats = statsRows[0] || {};
  return {
    totalOrders: rawStats.totalOrders || 0,
    pendingOrders: rawStats.pendingOrders || 0,
    singleOrders: rawStats.singleOrders || 0,
    bulkOrders: rawStats.bulkOrders || 0,
    totalPackets: rawStats.totalPackets || 0,
    totalRevenue: rawStats.totalRevenue || 0,
    totalDistributorProfit: rawStats.totalDistributorProfit || 0,
  };
}

async function listOrders(req, res, next) {
  try {
    const requestedPage = parsePositiveInt(req.query.page, 1, 100000);
    const limit = parsePositiveInt(req.query.limit, 10);
    const orderType = trimText(req.query.orderType).toLowerCase();
    const status = trimText(req.query.status).toLowerCase();
    const search = trimText(req.query.search).slice(0, 100);

    const filter = {};
    if (ORDER_TYPES.includes(orderType)) {
      filter.orderType = orderType;
    }
    if (ORDER_STATUSES.includes(status)) {
      filter.status = status;
    }
    if (search) {
      const pattern = new RegExp(escapeRegex(search), 'i');
      filter.$or = [
        { orderNumber: pattern },
        { buyerName: pattern },
        { businessName: pattern },
        { phone: pattern },
        { email: pattern },
        { city: pattern },
      ];
    }

    const [total, summary] = await Promise.all([
      Order.countDocuments(filter),
      getOrderSummaryStats(),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(requestedPage, totalPages);
    const skip = (page - 1) * limit;

    const orders = await Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    return res.json({
      orders: orders.map(formatOrderResponse),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
      summary,
    });
  } catch (error) {
    return next(error);
  }
}

async function updateOrderStatus(req, res, next) {
  try {
    const orderNumber = trimText(req.params.orderNumber).toUpperCase();
    if (!ORDER_NUMBER_REGEX.test(orderNumber)) {
      return res.status(400).json({ error: 'Invalid order number format.' });
    }
    const hasStatus = req.body?.status !== undefined;
    const status = trimText(req.body?.status).toLowerCase();
    const hasTrackingId = req.body?.trackingId !== undefined;
    const trackingId = trimText(req.body?.trackingId).toUpperCase();

    const updateSet = {};
    if (hasStatus) {
      if (!ORDER_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Select a valid order status.' });
      }
      updateSet.status = status;
    }

    if (hasTrackingId) {
      if (trackingId && !/^[A-Z0-9-]{4,40}$/.test(trackingId)) {
        return res.status(400).json({
          error: 'Post Office tracking ID must be 4 to 40 letters, digits, or hyphens.',
        });
      }
      updateSet.trackingId = trackingId;
    }

    if (Object.keys(updateSet).length === 0) {
      return res.status(400).json({ error: 'Provide status or trackingId to update.' });
    }

    const order = await Order.findOneAndUpdate(
      { orderNumber },
      { $set: updateSet },
      { returnDocument: 'after', lean: true },
    );

    if (!order) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    return res.json({ order: formatOrderResponse(order) });
  } catch (error) {
    return next(error);
  }
}

async function deleteOrder(req, res, next) {
  try {
    const orderNumber = trimText(req.params.orderNumber).toUpperCase();
    if (!ORDER_NUMBER_REGEX.test(orderNumber)) {
      return res.status(400).json({ error: 'Invalid order number format.' });
    }
    const deleted = await Order.findOneAndDelete({ orderNumber });

    if (!deleted) {
      return res.status(404).json({ error: 'Order not found.' });
    }

    return res.json({ deleted: true, orderNumber });
  } catch (error) {
    return next(error);
  }
}

async function getOrderHistory(req, res, next) {
  try {
    const rawQuery = trimText(req.query.query).slice(0, 120);
    const rawOrderNumbers = trimText(req.query.orderNumbers).slice(0, 600);
    const orClauses = [];

    if (rawQuery) {
      const upperOrder = rawQuery.toUpperCase();
      if (/^ORD-[A-Z0-9-]+$/i.test(upperOrder)) {
        orClauses.push({ orderNumber: upperOrder });
      }
      if (EMAIL_REGEX.test(rawQuery.toLowerCase())) {
        orClauses.push({ email: rawQuery.toLowerCase() });
      }
      const normalizedPhone = rawQuery.replace(/[\s()-]/g, '');
      if (PHONE_REGEX.test(normalizedPhone)) {
        orClauses.push({ phone: normalizedPhone });
      }
      if (orClauses.length === 0) {
        return res.status(400).json({
          error: 'Enter a valid Order ID (e.g. ORD-...), phone number, or email address.',
        });
      }
    } else if (rawOrderNumbers) {
      const orderNumbers = rawOrderNumbers
        .split(',')
        .map((item) => item.trim().toUpperCase())
        .filter((item) => /^ORD-[A-Z0-9-]+$/i.test(item))
        .slice(0, 25);

      if (orderNumbers.length === 0) {
        return res.json({ orders: [] });
      }
      orClauses.push({ orderNumber: mongoose.trusted({ $in: orderNumbers }) });
    } else {
      return res.json({ orders: [] });
    }

    const filter = orClauses.length === 1 ? orClauses[0] : { $or: orClauses };
    const orders = await Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(25)
      .lean();

    return res.json({
      orders: orders.map((order) => ({
        orderNumber: order.orderNumber,
        orderType: order.orderType,
        buyerName: order.buyerName,
        businessName: order.businessName || '',
        city: order.city,
        pincode: order.pincode,
        quantity: order.quantity,
        unitCost: order.unitCost,
        baseAmount: order.baseAmount ?? Math.max(0, (order.subtotal ?? order.totalAmount) - (order.deliveryCharge ?? PRICING.deliveryCharge)),
        subtotal: order.subtotal ?? order.totalAmount - (order.gstAmount ?? 0),
        deliveryCharge: order.deliveryCharge ?? PRICING.deliveryCharge,
        gstRate: order.gstRate ?? PRICING.gstRate,
        gstAmount: order.gstAmount ?? 0,
        totalAmount: order.totalAmount,
        totalResaleValue: order.totalResaleValue,
        totalProfit: order.totalProfit,
        status: order.status || 'pending',
        dispatchMethod: order.dispatchMethod || 'Government Post (India Post)',
        trackingId: order.trackingId || '',
        createdAt: order.createdAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  PRICING,
  createOrder,
  deleteOrder,
  getOrderHistory,
  getOrderSummaryStats,
  listOrders,
  updateOrderStatus,
};
