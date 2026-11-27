const mongoose = require('mongoose')

const bannerSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      trim: true,
    },

    image: {
      type: String,
      required: true,
    },

    type: {
      type: String,
      enum: ['product', 'category', 'external', 'none'],
      default: 'none',
    },

    target: {
      type: String,
      default: '',
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    order: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
)

const Banner = mongoose.model('Banner', bannerSchema)
module.exports = Banner
