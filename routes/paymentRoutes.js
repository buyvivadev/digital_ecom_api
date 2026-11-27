const express = require('express')
const axios = require('axios')
const Order = require('../models/Order')
const { releaseCouponUsage } = require('../lib/couponRelease')

const { logger } = require('../utils/logger')

const router = express.Router()

// sensitive data
const SENSITIVE_KEYS = new Set([
  'cardnumber',
  'card_number',
  'card_no',
  'cardno',
  'masked_pan',
  'full_pan',
  'pan',

  'cvv',
  'cvc',
  'cvv2',

  'expiry',
  'expiry_date',
  'exp',
  'exp_month',
  'exp_year',

  'token',
  'card_token',

  'authorization',
  'authorization_code',
  'auth_code',

  'password',
  'pin',

  'track1',
  'track2',

  'signature',
])

function sanitizePayload(obj) {
  if (Array.isArray(obj)) {
    return obj.map(sanitizePayload)
  }

  if (obj && typeof obj === 'object') {
    return Object.keys(obj).reduce((acc, key) => {
      const value = obj[key]
      const lowerKey = key.toLowerCase()

      if (SENSITIVE_KEYS.has(lowerKey)) {
        acc[key] = '[REDACTED]'
        return acc
      }

      acc[key] = sanitizePayload(value)
      return acc
    }, {})
  }

  return obj
}

router.post('/create-payment', async (req, res) => {
  const { orderId } = req.body
  let gatewayStartedAt = null

  logger.info({ orderId }, 'incoming create payment request')

  try {
    const order = await Order.findById(orderId)

    if (!order) {
      logger.warn({ orderId }, 'order not found')

      return res.status(404).json({
        error: 'order not found',
      })
    }

    if (!order.payment || !order.payment.ref) {
      logger.warn({ orderId }, 'payment ref not found')

      return res.status(400).json({
        error: 'payment ref not found',
      })
    }

    const ref1 = order.payment.ref

    // ADD: prevent duplicate QR within valid time
    if (
      order.payment?.expiresAt &&
      order.payment?.status === 'pending' &&
      new Date(order.payment.expiresAt) > new Date() &&
      order.payment.code_image_base64
    ) {
      return res.json({
        success: true,
        qr: `data:image/png;base64,${order.payment.code_image_base64}`,
      })
    }

    logger.info(
      {
        orderId,
        amount: order.payment.amount,
      },
      'calling payment gateway',
    )

    gatewayStartedAt = Date.now()
    const response = await axios.post(
      process.env.PAYMENT_URL,
      {
        amount: order.payment.amount,
        ref1,
        ref3: `${order.user_info?.name || ''}`,
        payer_name: order.user_info?.name || '',
      },
      {
        headers: {
          Authorization: process.env.PAYMENT_KEY,
          'Content-Type': 'application/json',
          channel: 'WEB',
          device: 'WEB',
          partner_code: process.env.PAYMENT_PARTNER_CODE,
        },
      },
    )

    const gatewayDurationMs = Date.now() - gatewayStartedAt

    const data = response.data?.data

    if (!data) {
      throw new Error('Invalid payment response')
    }

    const qrRaw = data?.code_image || ''
    const base64Data = qrRaw.includes(',') ? qrRaw.split(',')[1] : qrRaw

    order.payment.trans_id = data?.trans_id || null
    order.payment.trans_ref1 = data?.trans_ref1 || null

    order.payment.gateway_response = sanitizePayload({
      trans_id: data?.trans_id || null,
      trans_ref1: data?.trans_ref1 || null,
      amount: order.payment.amount,
      status: data?.status || null,
    })

    order.payment.code_image_base64 = base64Data

    order.payment.createdAt = new Date()
    order.paymentSession = {
      sessionId: data?.trans_ref1,
      paymentRef: order.payment.ref,
      qrPayload: data?.code_image,
      status: 'active',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    }
    order.payment.status = 'pending'

    await order.save()

    logger.info(
      {
        orderId,
        transId: data?.trans_id,
        gatewayDurationMs,
      },
      'payment QR generated',
    )

    const qr = data?.code_image || null

    return res.json({
      success: true,
      qr,
      raw: sanitizePayload(response.data),
    })
  } catch (err) {
    logger.error(
      {
        orderId,
        err: sanitizePayload(err.response?.data || err.message),
        httpStatus: err.response?.status,
        code: err.code,
        gatewayDurationMs: gatewayStartedAt ? Date.now() - gatewayStartedAt : undefined,
      },
      'create payment failed',
    )

    return res.status(500).json({
      error: sanitizePayload(err.response?.data || err.message),
    })
  }
})

router.get('/payment/:orderId', async (req, res) => {
  const { orderId } = req.params

  try {
    const order = await Order.findById(orderId)

    if (!order) {
      logger.warn({ orderId }, 'order not found (get payment)')

      return res.status(404).json({
        error: 'order not found',
      })
    }

    const payment = order.payment
    const session = order.paymentSession

    // ADD: check QR expiry
    const qrTimeIsUp = payment?.expiresAt && new Date(payment.expiresAt) < new Date()

    // Only a still-unpaid order may be turned into "expired". The gateway can confirm a payment
    // long after the 5-minute QR window (e.g. after a manual AML review), so a paid order must
    // never be overwritten here.
    if (qrTimeIsUp && payment.status === 'pending') {
      logger.info(
        {
          orderId,
          invoice: order.invoice,
          previousPaymentStatus: payment.status,
          previousOrderStatus: order.status,
          expiresAt: payment.expiresAt,
          source: 'get_payment_status',
        },
        'payment_expired',
      )
      payment.status = 'expired'
      order.status = 'payment_expired'
      await order.save()
      await releaseCouponUsage(order)

      return res.status(403).json({
        status: 'expired',
        message: 'QR expired',
      })
    }

    // Already expired: answer the same way, but don't save again (keeps any order status an admin set)
    if (qrTimeIsUp && payment.status === 'expired') {
      return res.status(403).json({
        status: 'expired',
        message: 'QR expired',
      })
    }
    // paid / failed / cancelled: fall through and report the real status

    const qr = payment.code_image_base64
      ? `data:image/png;base64,${payment.code_image_base64}`
      : null

    logger.info(
      {
        orderId,
        status: payment.status,
      },
      'get payment status',
    )

    return res.json({
      status: payment.status,
      amount: payment.amount,
      invoice: order.invoice,
      qr,
      expiresAt: payment.expiresAt,
    })
  } catch (err) {
    logger.error(
      {
        orderId,
        err: sanitizePayload(err.message),
      },
      'get payment failed',
    )

    return res.status(500).json({
      error: 'internal server error',
    })
  }
})

module.exports = router
