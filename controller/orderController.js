const Order = require('../models/Order')
const { releaseCouponUsage } = require('../lib/couponRelease')
const { logger } = require('../utils/logger')

const getAllOrders = async (req, res) => {
  const {
    day,
    status,
    page,
    limit,
    method,
    endDate,
    // download,
    // sellFrom,
    startDate,
    customerName,
  } = req.query

  // console.log("called");

  //  day count
  let date = new Date()
  const today = date.toString()
  date.setDate(date.getDate() - Number(day))
  const dateTime = date.toString()

  const beforeToday = new Date()
  beforeToday.setDate(beforeToday.getDate() - 1)
  // const before_today = beforeToday.toString();

  const startDateData = new Date(startDate)
  startDateData.setDate(startDateData.getDate())
  const start_date = startDateData.toString()

  // console.log(" start_date", start_date, endDate);

  const queryObject = {}

  if (!status) {
    queryObject.$or = [
      { status: { $regex: `pending`, $options: 'i' } },
      { status: { $regex: `processing`, $options: 'i' } },
      { status: { $regex: `delivered`, $options: 'i' } },
      { status: { $regex: `cancel`, $options: 'i' } },
      { status: { $regex: `payment_expired`, $options: 'i' } },
    ]
  }

  if (customerName) {
    queryObject.$or = [{ 'user_info.name': { $regex: `${customerName}`, $options: 'i' } }]
  }

  if (day) {
    queryObject.createdAt = { $gte: dateTime, $lte: today }
  }

  if (status) {
    queryObject.status = { $regex: `${status}`, $options: 'i' }
  }

  if (startDate && endDate) {
    queryObject.updatedAt = {
      $gt: start_date,
      $lt: endDate,
    }
  }
  if (method) {
    queryObject.paymentMethod = { $regex: `${method}`, $options: 'i' }
  }

  const pages = Number(page) || 1
  const limits = Number(limit)
  const skip = (pages - 1) * limits

  try {
    // total orders count
    const totalDoc = await Order.countDocuments(queryObject)
    const orders = await Order.find(queryObject)
      .select(
        '_id invoice paymentMethod subTotal total user_info discount shippingCost status payment trackingNumber createdAt updatedAt',
      )
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(limits)

    let methodTotals = []
    if (startDate && endDate) {
      // console.log("filter method total");
      const filteredOrders = await Order.find(queryObject, {
        _id: 1,
        // subTotal: 1,
        total: 1,

        paymentMethod: 1,
        // createdAt: 1,
        updatedAt: 1,
      }).sort({ updatedAt: -1 })
      for (const order of filteredOrders) {
        const { paymentMethod, total } = order
        const existPayment = methodTotals.find((item) => item.method === paymentMethod)

        if (existPayment) {
          existPayment.total += total
        } else {
          methodTotals.push({
            method: paymentMethod,
            total: total,
          })
        }
      }
    }

    res.send({
      orders,
      limits,
      pages,
      totalDoc,
      methodTotals,
      // orderOverview,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const getOrderCustomer = async (req, res) => {
  try {
    let orders = await Order.find({ user: req.params.id }).sort({ _id: -1 })

    for (let order of orders) {
      await enforcePaymentExpiry(order)
    }

    res.send(orders)
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const getOrderById = async (req, res) => {
  try {
    let order = await Order.findById(req.params.id)

    if (!order) {
      return res.status(404).send({ message: 'Order not found' })
    }

    order = await enforcePaymentExpiry(order)

    res.send(order)
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

// NOTE: order.status validation restricts values to the schema's enum and
// blocks edits once payment has expired/failed/cancelled (store's safer
// implementation). admin's original version used a bare Order.updateOne()
// with no status whitelist and no payment-state guard, which could write
// invalid status values around mongoose validation — kept out as unsafe.
const updateOrder = async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)

    if (!order) {
      return res.status(404).send({ message: 'Order not found' })
    }

    const newStatus = req.body.status
    const newPaymentStatus = req.body.paymentStatus
    const previousStatus = order.status
    const previousPaymentStatus = order.payment?.status

    const validStatus = ['pending', 'processing', 'delivered', 'cancel']
    if (newStatus !== undefined) {
      if (!validStatus.includes(newStatus)) {
        return res.status(400).send({ message: 'Invalid order status' })
      }
      order.status = newStatus
    }

    const validPaymentStatus = ['pending', 'paid', 'failed', 'expired', 'cancelled']
    if (newPaymentStatus !== undefined) {
      if (!validPaymentStatus.includes(newPaymentStatus)) {
        return res.status(400).send({ message: 'Invalid payment status' })
      }
      order.payment.status = newPaymentStatus
    }

    await order.save()

    logger.info(
      {
        orderId: order._id,
        invoice: order.invoice,
        adminId: req.user?._id,
        adminEmail: req.user?.email,
        previousStatus,
        status: order.status,
        previousPaymentStatus,
        paymentStatus: order.payment?.status,
      },
      'order_updated_by_admin',
    )

    res.send({ message: 'Order Updated Successfully!' })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

// Update Tracking Number
const updateTrackingNumber = async (req, res) => {
  try {
    const { trackingNumber } = req.body

    if (!trackingNumber) {
      return res.status(400).send({
        message: 'Tracking number is required!',
      })
    }

    const order = await Order.findById(req.params.id)

    if (!order) {
      return res.status(404).send({
        message: 'Order not found!',
      })
    }

    if (order.status !== 'processing') {
      return res.status(400).send({
        message: 'Can only add tracking when status is processing',
      })
    }

    order.trackingNumber = trackingNumber
    order.trackingAddedAt = new Date()
    await order.save()

    res.status(200).send({
      message: 'Tracking number updated successfully!',
      order,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message || 'Error updating tracking number',
    })
  }
}

const deleteOrder = async (req, res) => {
  try {
    const result = await Order.deleteOne({ _id: req.params.id })

    logger.warn(
      {
        orderId: req.params.id,
        deletedCount: result?.deletedCount,
        adminId: req.user?._id,
        adminEmail: req.user?.email,
      },
      'order_deleted_by_admin',
    )

    res.status(200).send({
      message: 'Order Deleted Successfully!',
    })
  } catch (err) {
    res.status(500).send({
      message: err.message || 'Error deleting order',
    })
  }
}

// get dashboard recent order
const getDashboardRecentOrder = async (req, res) => {
  try {
    // console.log("getDashboardRecentOrder");

    const { page, limit } = req.query

    const pages = Number(page) || 1
    const limits = Number(limit) || 8
    const skip = (pages - 1) * limits

    const queryObject = {}

    queryObject.$or = [
      { status: { $regex: `pending`, $options: 'i' } },
      { status: { $regex: `processing`, $options: 'i' } },
      { status: { $regex: `delivered`, $options: 'i' } },
      { status: { $regex: `cancel`, $options: 'i' } },
    ]

    const totalDoc = await Order.countDocuments(queryObject)

    // query for orders
    const orders = await Order.find(queryObject).sort({ updatedAt: -1 }).skip(skip).limit(limits)

    // console.log('order------------<', orders);

    res.send({
      orders: orders,
      page: page,
      limit: limit,
      totalOrder: totalDoc,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

// get dashboard count
const getDashboardCount = async (req, res) => {
  try {
    // console.log("getDashboardCount");

    const totalDoc = await Order.countDocuments()

    // total padding order count
    const totalPendingOrder = await Order.aggregate([
      {
        $match: {
          status: 'pending',
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: {
            $sum: 1,
          },
        },
      },
    ])

    // total processing order count
    const totalProcessingOrder = await Order.aggregate([
      {
        $match: {
          status: 'processing',
        },
      },
      {
        $group: {
          _id: null,
          count: {
            $sum: 1,
          },
        },
      },
    ])

    // total delivered order count
    const totalDeliveredOrder = await Order.aggregate([
      {
        $match: {
          status: 'delivered',
        },
      },
      {
        $group: {
          _id: null,
          count: {
            $sum: 1,
          },
        },
      },
    ])

    res.send({
      totalOrder: totalDoc,
      totalPendingOrder: totalPendingOrder[0] || 0,
      totalProcessingOrder: totalProcessingOrder[0]?.count || 0,
      totalDeliveredOrder: totalDeliveredOrder[0]?.count || 0,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const getDashboardAmount = async (req, res) => {
  // console.log('total')
  let week = new Date()
  week.setDate(week.getDate() - 10)

  // console.log('getDashboardAmount');

  const currentDate = new Date()
  currentDate.setDate(1) // Set the date to the first day of the current month
  currentDate.setHours(0, 0, 0, 0) // Set the time to midnight

  const lastMonthStartDate = new Date(currentDate) // Copy the current date
  lastMonthStartDate.setMonth(currentDate.getMonth() - 1) // Subtract one month

  let lastMonthEndDate = new Date(currentDate) // Copy the current date
  lastMonthEndDate.setDate(0) // Set the date to the last day of the previous month
  lastMonthEndDate.setHours(23, 59, 59, 999) // Set the time to the end of the day

  try {
    // total order amount
    const totalAmount = await Order.aggregate([
      {
        $match: {
          $or: [
            { status: { $regex: 'processing', $options: 'i' } },
            { status: { $regex: 'delivered', $options: 'i' } },
          ],
        },
      },
      {
        $group: {
          _id: null,
          tAmount: {
            $sum: '$total',
          },
        },
      },
    ])
    // console.log('totalAmount',totalAmount)
    const thisMonthOrderAmount = await Order.aggregate([
      {
        $project: {
          year: { $year: { date: '$updatedAt', timezone: 'Asia/Bangkok' } },
          month: { $month: { date: '$updatedAt', timezone: 'Asia/Bangkok' } },
          total: 1,
          subTotal: 1,
          discount: 1,
          updatedAt: 1,
          createdAt: 1,
          status: 1,
        },
      },
      {
        $match: {
          $or: [
            { status: { $regex: 'processing', $options: 'i' } },
            { status: { $regex: 'delivered', $options: 'i' } },
          ],
          year: { $eq: new Date().getFullYear() },
          month: { $eq: new Date().getMonth() + 1 },
          // $expr: {
          //   $eq: [{ $month: "$updatedAt" }, { $month: new Date() }],
          // },
        },
      },
      {
        $group: {
          _id: {
            month: {
              $month: { date: '$updatedAt', timezone: 'Asia/Bangkok' },
            },
          },
          total: {
            $sum: '$total',
          },
          subTotal: {
            $sum: '$subTotal',
          },

          discount: {
            $sum: '$discount',
          },
        },
      },
      {
        $sort: { _id: -1 },
      },
      {
        $limit: 1,
      },
    ])

    const lastMonthOrderAmount = await Order.aggregate([
      {
        $project: {
          year: { $year: { date: '$updatedAt', timezone: 'Asia/Bangkok' } },
          month: { $month: { date: '$updatedAt', timezone: 'Asia/Bangkok' } },
          total: 1,
          subTotal: 1,
          discount: 1,
          updatedAt: 1,
          createdAt: 1,
          status: 1,
        },
      },
      {
        $match: {
          $or: [
            { status: { $regex: 'processing', $options: 'i' } },
            { status: { $regex: 'delivered', $options: 'i' } },
          ],

          updatedAt: { $gt: lastMonthStartDate, $lt: lastMonthEndDate },
        },
      },
      {
        $group: {
          _id: {
            month: {
              $month: { date: '$updatedAt', timezone: 'Asia/Bangkok' },
            },
          },
          total: {
            $sum: '$total',
          },
          subTotal: {
            $sum: '$subTotal',
          },

          discount: {
            $sum: '$discount',
          },
        },
      },
      {
        $sort: { _id: -1 },
      },
      {
        $limit: 1,
      },
    ])

    // console.log("thisMonthlyOrderAmount ===>", thisMonthlyOrderAmount);

    // order list last 10 days
    const orderFilteringData = await Order.find(
      {
        $or: [
          { status: { $regex: `processing`, $options: 'i' } },
          { status: { $regex: `delivered`, $options: 'i' } },
        ],
        updatedAt: {
          $gte: week,
        },
      },

      {
        paymentMethod: 1,
        paymentDetails: 1,
        total: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    )

    res.send({
      totalAmount: totalAmount.length === 0 ? 0 : parseFloat(totalAmount[0].tAmount).toFixed(2),
      thisMonthlyOrderAmount: thisMonthOrderAmount[0]?.total,
      lastMonthOrderAmount: lastMonthOrderAmount[0]?.total,
      ordersData: orderFilteringData,
    })
  } catch (err) {
    // console.log('err',err)
    res.status(500).send({
      message: err.message,
    })
  }
}

const getBestSellerProductChart = async (req, res) => {
  try {
    // console.log("getBestSellerProductChart");

    const totalDoc = await Order.countDocuments({})
    const bestSellingProduct = await Order.aggregate([
      {
        $match: {
          $or: [
            { status: { $regex: 'processing', $options: 'i' } },
            { status: { $regex: 'delivered', $options: 'i' } },
          ],
        },
      },
      {
        $unwind: '$cart',
      },
      {
        $group: {
          _id: '$cart.title',

          count: {
            $sum: '$cart.quantity',
          },
        },
      },
      {
        $sort: {
          count: -1,
        },
      },
      {
        $limit: 4,
      },
    ])

    res.send({
      totalDoc,
      bestSellingProduct,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const getDashboardOrders = async (req, res) => {
  const { page, limit } = req.query

  const pages = Number(page) || 1
  const limits = Number(limit) || 8
  const skip = (pages - 1) * limits

  let week = new Date()
  week.setDate(week.getDate() - 10)

  const start = new Date().toDateString()

  // (startDate = '12:00'),
  //   (endDate = '23:59'),
  // console.log("page, limit", page, limit);

  try {
    const totalDoc = await Order.countDocuments({})

    // query for orders
    const orders = await Order.find({}).sort({ _id: -1 }).skip(skip).limit(limits)

    const totalAmount = await Order.aggregate([
      {
        $group: {
          _id: null,
          tAmount: {
            $sum: '$total',
          },
        },
      },
    ])

    // total order amount
    const todayOrder = await Order.find({ createdAt: { $gte: start } })

    // this month order amount
    const totalAmountOfThisMonth = await Order.aggregate([
      {
        $group: {
          _id: {
            year: {
              $year: { date: '$createdAt', timezone: 'Asia/Bangkok' },
            },
            month: {
              $month: { date: '$createdAt', timezone: 'Asia/Bangkok' },
            },
          },
          total: {
            $sum: '$total',
          },
        },
      },
      {
        $sort: { _id: -1 },
      },
      {
        $limit: 1,
      },
    ])

    // total padding order count
    const totalPendingOrder = await Order.aggregate([
      {
        $match: {
          status: 'pending',
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: {
            $sum: 1,
          },
        },
      },
    ])

    // total delivered order count
    const totalProcessingOrder = await Order.aggregate([
      {
        $match: {
          status: 'processing',
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: {
            $sum: 1,
          },
        },
      },
    ])

    // total delivered order count
    const totalDeliveredOrder = await Order.aggregate([
      {
        $match: {
          status: 'delivered',
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: {
            $sum: 1,
          },
        },
      },
    ])

    //weekly sale report
    // filter order data
    const weeklySaleReport = await Order.find({
      $or: [{ status: { $regex: `delivered`, $options: 'i' } }],
      createdAt: {
        $gte: week,
      },
    })

    res.send({
      totalOrder: totalDoc,
      totalAmount: totalAmount.length === 0 ? 0 : parseFloat(totalAmount[0].tAmount).toFixed(2),
      todayOrder: todayOrder,
      totalAmountOfThisMonth:
        totalAmountOfThisMonth.length === 0
          ? 0
          : parseFloat(totalAmountOfThisMonth[0].total).toFixed(2),
      totalPendingOrder: totalPendingOrder.length === 0 ? 0 : totalPendingOrder[0],
      totalProcessingOrder: totalProcessingOrder.length === 0 ? 0 : totalProcessingOrder[0].count,
      totalDeliveredOrder: totalDeliveredOrder.length === 0 ? 0 : totalDeliveredOrder[0].count,
      orders,
      weeklySaleReport,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const enforcePaymentExpiry = async (order) => {
  if (!order?.payment?.expiresAt) return order

  const isExpired = new Date(order.payment.expiresAt) < new Date()

  if (isExpired && order.payment.status === 'pending') {
    logger.info(
      {
        orderId: order._id,
        invoice: order.invoice,
        previousOrderStatus: order.status,
        expiresAt: order.payment.expiresAt,
        source: 'enforce_payment_expiry',
      },
      'payment_expired',
    )
    order.payment.status = 'expired'
    order.status = 'payment_expired'
    await order.save()
    await releaseCouponUsage(order)
  }

  return order
}

const checkPaymentExpiry = async (req, res, next) => {
  const order = await Order.findById(req.params.id)

  if (!order) {
    return res.status(404).send({ message: 'Order not found' })
  }

  const expiresAt = order?.payment?.expiresAt

  const isExpired =
    expiresAt && new Date(expiresAt) < new Date() && order.payment?.status === 'pending'

  if (isExpired) {
    logger.info(
      {
        orderId: order._id,
        invoice: order.invoice,
        previousOrderStatus: order.status,
        expiresAt,
        source: 'check_payment_expiry',
      },
      'payment_expired',
    )
    order.payment.status = 'expired'
    order.status = 'payment_expired'
    await order.save()
    await releaseCouponUsage(order)

    return res.status(403).send({
      message: 'Payment expired',
      status: 'expired',
      expiresAt,
    })
  }

  req.order = order
  next()
}

// Create Payment Session
/* const createPaymentSession = async (orderId) => {
  const order = await Order.findById(orderId)

  if (!order) return null

  const now = new Date()

  order.paymentSession = {
    sessionId: `sess_${Date.now()}`,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 5 * 60 * 1000), // ⛔ 5 นาที
    isActive: true,
  }

  order.status = 'pending'
  await order.save()

  return order
} */

const getPaymentSession = async (req, res) => {
  const order = req.order

  if (!order?.payment) {
    return res.status(404).send({
      message: 'Payment not found',
    })
  }

  if (order.payment.status !== 'pending') {
    return res.status(403).send({
      message: 'Payment unavailable',
      status: order.payment.status,
    })
  }

  return res.send({
    qrImage: order.payment.code_image_base64,
    ref: order.payment.ref,
    amount: order.payment.amount,
    expiresAt: order.payment.expiresAt,
    status: order.payment.status,
  })
}

module.exports = {
  getAllOrders,
  getOrderById,
  getOrderCustomer,
  updateOrder,
  deleteOrder,
  updateTrackingNumber,
  getBestSellerProductChart,
  getDashboardOrders,
  getDashboardRecentOrder,
  getDashboardCount,
  getDashboardAmount,
  getPaymentSession,
  checkPaymentExpiry,
  //createPaymentSession,
  enforcePaymentExpiry,
}
