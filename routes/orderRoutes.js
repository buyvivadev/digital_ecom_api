const express = require('express')
const router = express.Router()
const {
  getAllOrders,
  getOrderById,
  getOrderCustomer,
  updateOrder,
  deleteOrder,
  updateTrackingNumber,
  getDashboardOrders,
  getDashboardRecentOrder,
  getBestSellerProductChart,
  getDashboardCount,
  getDashboardAmount,
  getPaymentSession,
  checkPaymentExpiry,
} = require('../controller/orderController')

//get all orders
router.get('/', getAllOrders)

// get dashboard orders data
router.get('/dashboard', getDashboardOrders)

// dashboard recent-order
router.get('/dashboard-recent-order', getDashboardRecentOrder)

// dashboard order count
router.get('/dashboard-count', getDashboardCount)

// dashboard order amount
router.get('/dashboard-amount', getDashboardAmount)

// chart data for product
router.get('/best-seller/chart', getBestSellerProductChart)

// new
router.get('/payment-session/:id', checkPaymentExpiry, getPaymentSession)

//get all order by a user
router.get('/customer/:id', getOrderCustomer)

//get a order by id
router.get('/:id', getOrderById)

//update a order
router.put('/:id', updateOrder)

//update tracking number
router.put('/:id/tracking', updateTrackingNumber)

//delete a order
router.delete('/:id', deleteOrder)

module.exports = router
