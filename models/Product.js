const mongoose = require('mongoose')

const productSchema = new mongoose.Schema(
  {
    productId: {
      type: String,
      required: false,
    },
    sku: {
      type: String,
      required: false,
    },
    barcode: {
      type: String,
      required: false,
    },
    // แก้ไข shema เพื่อรองรับการเปลี่ยนภาษา
    title: {
      th: { type: String, required: true },
      en: { type: String, required: true },
    },
    // แก้ไข shema เพื่อรองรับการเปลี่ยนภาษา
    description: {
      th: { type: String },
      en: { type: String },
    },
    slug: {
      type: String,
      required: true,
      unique: true,
    },
    categories: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Category',
        required: true,
      },
    ],
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category',
      required: true,
    },
    image: {
      type: [String],
      default: [],
    },
    stock: {
      type: Number,
      default: 0,
    },

    sales: {
      type: Number,
      default: 0,
    },

    tag: {
      type: [String],
      default: [],
    },
    prices: {
      originalPrice: {
        type: Number,
        required: true,
      },
      price: {
        type: Number,
        required: true,
      },
      discount: {
        type: Number,
        default: 0,
      },
    },
    variants: {
      type: [Object],
      default: [],
    },
    isDigital: {
      type: Boolean,
      default: false,
    },
    isCombination: {
      type: Boolean,
      required: true,
    },
    average_rating: {
      type: Number,
      default: 0,
    },
    total_reviews: {
      type: Number,
      default: 0,
    },

    status: {
      type: String,
      default: 'show',
      enum: ['show', 'hide'],
    },
  },
  {
    timestamps: true,
  },
)

// module.exports = productSchema;

const Product = mongoose.model('Product', productSchema)
module.exports = Product
