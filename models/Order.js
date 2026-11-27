const mongoose = require('mongoose')
const AutoIncrement = require('mongoose-sequence')(mongoose)

const orderSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
    },

    invoice: {
      type: Number,
      required: false,
    },

    cart: [{}],

    user_info: {
      name: String,
      email: String,
      contact: String,
      address: String,
      area: String,
      city: String,
      country: String,
      zipCode: String,
    },

    subTotal: {
      type: Number,
      required: true,
    },

    shippingCost: {
      type: Number,
      required: true,
    },

    discount: {
      type: Number,
      default: 0,
    },

    couponCode: {
      type: String,
    },

    // true once the coupon use of an unpaid (expired / rejected) order was given back
    couponReleased: {
      type: Boolean,
      default: false,
    },

    total: {
      type: Number,
      required: true,
    },

    shippingOption: {
      type: String,
      required: false,
    },

    paymentMethod: {
      type: String,
      required: true,
    },

    cardInfo: {
      type: Object,
      required: false,
    },

    status: {
      type: String,
      enum: ['pending', 'processing', 'delivered', 'cancel', 'payment_expired'],
      default: 'pending',
    },
    // payment
    payment: {
      ref: {
        type: String,
        unique: true,
        index: true,
      },

      status: {
        type: String,
        enum: ['pending', 'paid', 'failed', 'expired', 'cancelled'],
        default: 'pending',
      },

      amount: {
        type: Number,
        required: true,
      },

      trans_ref1: String,
      code_image_base64: String,
      trans_id: String,
      raw: Object,
      paidAt: Date,

      qrCreatedAt: Date,
      expiresAt: Date,
    },
    trackingNumber: {
      type: String,
      default: '',
      trim: true,
    },
    trackingAddedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  },
)

const Order = mongoose.model('Order', orderSchema)
module.exports = Order
