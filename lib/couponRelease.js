const Order = require('../models/Order')
const Coupon = require('../models/Coupon')
const CouponUsage = require('../models/CouponUsage')
const { logger } = require('../utils/logger')

// A coupon is counted when the order is created (before the customer pays). If that order then
// expires or is rejected without payment, give the use back so the customer can try the coupon again.
// Safe to call many times: the order is "claimed" atomically, so the use is returned only once.
const releaseCouponUsage = async (order) => {
  try {
    if (!order?.couponCode || !order?.user) return false

    const claimed = await Order.updateOne(
      { _id: order._id, couponReleased: { $ne: true }, 'payment.status': { $ne: 'paid' } },
      { $set: { couponReleased: true } },
    )
    if (!claimed.modifiedCount) return false

    const coupon = await Coupon.findOne({ couponCode: String(order.couponCode).toUpperCase() })
      .select('_id')
      .lean()
    if (!coupon) return false

    await CouponUsage.updateOne(
      { couponId: coupon._id, userId: order.user, usedCount: { $gt: 0 } },
      { $inc: { usedCount: -1 } },
    )
    await Coupon.updateOne({ _id: coupon._id, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } })

    logger.info(
      { orderId: order._id, invoice: order.invoice, couponCode: order.couponCode },
      'coupon_usage_released',
    )
    return true
  } catch (err) {
    // never let this block the expiry itself
    logger.error({ orderId: order?._id, error: err.message }, 'coupon_release_failed')
    return false
  }
}

module.exports = { releaseCouponUsage }
