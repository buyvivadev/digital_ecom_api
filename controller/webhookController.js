const mongoose = require('mongoose')
const Order = require('../models/Order')
const { logger } = require('../utils/logger')
const Product = require('../models/Product')
const DigitalAsset = require('../models/DigitalAsset')
const { createDownloadLinks } = require('./digitalController')
const { sendDigitalDeliveryEmail } = require('../lib/email-sender/digitalDelivery')
const { releaseCouponUsage } = require('../lib/couponRelease')
const { sendInvoiceEmail } = require('../lib/email-sender/invoiceEmail')
const { buildReceiptData, renderReceiptHtml, buildReceiptPdf } = require('../lib/email-sender/receipt')
const Setting = require('../models/Setting')
const { telegramNotifyMessage } = require('../utils/telegram')
const { addressText } = require('../utils/addressText')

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

// The gateway expects exactly this reply to a callback (note the capital M in "Message"):
// { "code": 200, "trans_ref1": "...", "ref1": "...", "Message": "Success" }
// Everything we handled (paid, repeated, rejected, ignored status) is acknowledged with 200 / "Success"
// so the gateway stops retrying; real problems answer with the matching HTTP code and a reason.
const reply = (req, res, status, message, order) =>
  res.status(status).json({
    code: status,
    trans_ref1: req.body?.trans_ref1 || order?.payment?.trans_ref1 || '',
    ref1: req.body?.ref1 || order?.payment?.ref || '',
    Message: message,
  })

const handlePaymentWebhook = async (req, res) => {
  // The order can be found by the gateway's trans_id OR by our own ref1 (order.payment.ref)
  let transId = req.body.transId || req.body.trans_id
  const ref1 = req.body.ref1 ? String(req.body.ref1) : ''

  const safePayload = sanitizePayload(req.body)

  logger.info(
    {
      transId,
      payload: safePayload,
    },
    'webhook_received',
  )

  try {
    const { amount, aml_status } = req.body

    if (!transId && !ref1) {
      logger.warn({ transId }, 'missing_transId')

      return reply(req, res, 400, 'Missing trans_id or ref1')
    }

    let order = transId ? await Order.findOne({ 'payment.trans_id': transId }) : null
    let matchedBy = 'trans_id'

    if (!order && ref1) {
      // ref1 is made by this shop (not secret), so a callback that only carries ref1 must state the amount too
      if (!amount) {
        logger.warn({ ref1 }, 'ref1_without_amount')
        return reply(req, res, 400, 'amount is required when the order is found by ref1')
      }
      order = await Order.findOne({ 'payment.ref': ref1 })
      matchedBy = 'ref1'
    }

    if (!order) {
      logger.warn({ transId, ref1 }, 'order_not_found')

      return reply(req, res, 404, 'Order not found')
    }

    // from here on, log with the gateway id when we know it
    if (!transId) transId = order.payment?.trans_id || ref1
    logger.info({ transId, matchedBy }, 'order_found')

    if (order.payment.status === 'paid') {
      logger.info({ transId }, 'already_processed')

      return reply(req, res, 200, 'Success', order)
    }

    if (amount && Number(order.payment.amount) !== Number(amount)) {
      logger.error(
        {
          transId,
          expected: order.payment.amount,
          received: amount,
        },
        'amount_mismatch',
      )

      return reply(req, res, 400, 'Invalid amount', order)
    }

    const previousPaymentStatus = order.payment.status

    if (previousPaymentStatus !== 'pending') {
      // e.g. customer paid after our 5-minute QR window already marked it expired
      logger.warn(
        {
          transId,
          orderId: order._id,
          invoice: order.invoice,
          previousPaymentStatus,
          previousOrderStatus: order.status,
          aml_status,
        },
        'webhook_for_non_pending_order',
      )
    }

    if (aml_status === 'Approved') {
      order.payment.status = 'paid'
      order.status = 'processing'
      order.payment.paidAt = new Date()
      if (order.paymentSession) {
        order.paymentSession.status = 'used'
      }

      // Save "paid" and answer the gateway NOW. Stock, download links, e-mail and Telegram run after the
      // reply (they can take seconds). A repeated callback is safe: the order is already 'paid' so it is
      // acknowledged with 'already_processed' above.
      order.payment.aml_status = aml_status
      order.payment.webhook = safePayload
      await order.save()
      logger.info({ transId, orderId: order._id, invoice: order.invoice }, 'payment_saved_reply_early')
      reply(req, res, 200, 'Success', order)

      // Variant cart items use a composite id like "<productId>-<valueId>-<valueId>"
      // (see useProductAction.js on the storefront). The real product ObjectId is the first 24 chars.
      const getProductId = (itemId) => {
        const candidate = String(itemId || '').slice(0, 24)
        return mongoose.isValidObjectId(candidate) ? candidate : null
      }
      const isObjectIdString = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)

      // Attribute value ids the customer picked: from item.variant ({ attributeId: valueId }) when the
      // cart kept it, otherwise parsed from the composite cart id (older carts dropped `variant`).
      const getSelectedValueIds = (item) => {
        const fromVariant = Object.entries(item.variant || {})
          .filter(([key, value]) => isObjectIdString(key) && isObjectIdString(value))
          .map(([, value]) => value)
        if (fromVariant.length) return fromVariant
        return String(item.id || '')
          .slice(25)
          .split('-')
          .filter(isObjectIdString)
      }

      // Load the variants of every product that has a variant item, to find the exact combination
      const variantProductIds = [
        ...new Set(
          order.cart
            .filter((item) => getSelectedValueIds(item).length > 0)
            .map((item) => getProductId(item.id))
            .filter(Boolean),
        ),
      ]
      const variantsByProduct = new Map()
      if (variantProductIds.length) {
        try {
          const products = await Product.find({ _id: { $in: variantProductIds } })
            .select('variants')
            .lean()
          for (const prod of products) variantsByProduct.set(String(prod._id), prod.variants || [])
        } catch (lookupErr) {
          logger.error({ transId, error: lookupErr.message }, 'variant_lookup_failed')
        }
      }

      // index of the variant whose attribute values are exactly the ones the customer picked
      const findVariantIndex = (variants, valueIds) => {
        const picked = [...valueIds].sort().join(',')
        return variants.findIndex((variant) => {
          const values = Object.entries(variant || {})
            .filter(([key, value]) => isObjectIdString(key) && isObjectIdString(value))
            .map(([, value]) => value)
          return values.length > 0 && values.sort().join(',') === picked
        })
      }

      const variantNotFound = []
      const bulkOps = order.cart
        .map((item) => ({ item, productId: getProductId(item.id) }))
        .filter(({ productId }) => productId)
        .map(({ item, productId }) => {
          const valueIds = getSelectedValueIds(item)

          if (valueIds.length) {
            const index = findVariantIndex(variantsByProduct.get(productId) || [], valueIds)
            if (index >= 0) {
              // decrement both the chosen combination's QUANTITY and the product's overall stock
              return {
                updateOne: {
                  filter: { _id: productId },
                  update: {
                    $inc: {
                      stock: -item.quantity,
                      sales: item.quantity,
                      [`variants.${index}.quantity`]: -item.quantity,
                    },
                  },
                },
              }
            }
            variantNotFound.push({ itemId: item.id, valueIds })
          }

          return {
            updateOne: {
              filter: { _id: productId },
              update: { $inc: { sales: item.quantity, stock: -item.quantity } },
            },
          }
        })

      if (variantNotFound.length) {
        // combination no longer exists (edited/removed in admin): only product-level stock was updated
        logger.warn({ transId, orderId: order._id, items: variantNotFound }, 'variant_not_found')
      }

      if (bulkOps.length > 0) {
        try {
          const stockResult = await Product.bulkWrite(bulkOps, { ordered: false })
          const stockLog = {
            transId,
            orderId: order._id,
            cartItems: order.cart.length,
            ops: bulkOps.length,
            matched: stockResult?.matchedCount,
            modified: stockResult?.modifiedCount,
            variantItems: order.cart.filter((item) => getSelectedValueIds(item).length > 0).length,
            variantNotFound: variantNotFound.length,
          }
          // matched < ops means a product/variant filter found nothing, so its stock was NOT decremented
          if (
            stockLog.matched !== bulkOps.length ||
            bulkOps.length !== order.cart.length ||
            stockLog.variantNotFound > 0
          ) {
            logger.warn(stockLog, 'stock_update_incomplete')
          } else {
            logger.info(stockLog, 'stock_updated')
          }
        } catch (stockErr) {
          // Never let a stock/sales bookkeeping failure block saving the payment confirmation.
          logger.error({ transId, error: stockErr.message }, 'stock_update_failed')
        }
      } else if (order.cart.length > 0) {
        logger.warn(
          { transId, orderId: order._id, cartItems: order.cart.length },
          'stock_update_skipped_no_valid_product_id',
        )
      }

      let invoiceEmailSent = false
      // ---- Digital products: email download links to the customer ----
      // Never let a delivery problem block saving the payment confirmation.
      try {
        const cartProductIds = [
          ...new Set(order.cart.map((item) => getProductId(item.id)).filter(Boolean)),
        ]
        const digitalProducts = cartProductIds.length
          ? await Product.find({ _id: { $in: cartProductIds }, isDigital: true })
              .select('_id')
              .lean()
          : []

        if (digitalProducts.length) {
          const digitalIds = new Set(digitalProducts.map((p) => String(p._id)))
          const deliveries = []

          for (const item of order.cart) {
            const productId = getProductId(item.id)
            if (!productId || !digitalIds.has(productId)) continue

            const variantKey = getSelectedValueIds(item).sort().join(',')
            const asset =
              (await DigitalAsset.findOne({ product: productId, variantKey })) ||
              (variantKey ? await DigitalAsset.findOne({ product: productId, variantKey: '' }) : null)

            if (!asset || !asset.files.length) {
              logger.warn({ transId, orderId: order._id, itemId: item.id }, 'digital_files_missing')
              continue
            }
            const links = await createDownloadLinks(order, asset.files)
            deliveries.push({ title: item.title || 'Digital product', links })
          }

          if (deliveries.length && order.user_info?.email) {
            // receipt (HTML in the body + PDF attached). A receipt problem must not stop the files from being sent.
            let receiptHtml = ''
            const attachments = []
            try {
              const shopDoc = await Setting.findOne({ name: 'globalSetting' }).lean()
              const receipt = buildReceiptData(order, shopDoc?.setting || {})
              receiptHtml = renderReceiptHtml(receipt)
              attachments.push({
                filename: `Invoice-${order.invoice}.pdf`,
                content: await buildReceiptPdf(receipt),
                contentType: 'application/pdf',
              })
            } catch (receiptErr) {
              logger.error({ transId, orderId: order._id, error: receiptErr.message }, 'receipt_build_failed')
            }

            await sendDigitalDeliveryEmail({
              to: order.user_info.email,
              name: order.user_info.name,
              invoice: order.invoice,
              deliveries,
              receiptHtml,
              attachments,
            })
            invoiceEmailSent = true
            logger.info({ transId, orderId: order._id, items: deliveries.length }, 'digital_email_sent')

            // an order made only of digital items is complete once the email is out
            const allDigital = order.cart.every((item) => digitalIds.has(getProductId(item.id)))
            if (allDigital) order.status = 'delivered'
          } else {
            logger.warn(
              { transId, orderId: order._id, hasEmail: Boolean(order.user_info?.email) },
              'digital_email_skipped',
            )
          }
        }
      } catch (digitalErr) {
        logger.error({ transId, orderId: order._id, error: digitalErr.message }, 'digital_delivery_failed')
      }

      // ---- Invoice e-mail for every paid order that did not already get it with download links
      // (physical products, or digital products whose files are missing). Never blocks the payment confirmation.
      if (!invoiceEmailSent && order.user_info?.email) {
        try {
          const shopDoc = await Setting.findOne({ name: 'globalSetting' }).lean()
          const receipt = buildReceiptData(order, shopDoc?.setting || {})
          await sendInvoiceEmail({
            to: order.user_info.email,
            name: order.user_info.name,
            invoice: order.invoice,
            receiptHtml: renderReceiptHtml(receipt),
            attachments: [
              {
                filename: `Invoice-${order.invoice}.pdf`,
                content: await buildReceiptPdf(receipt),
                contentType: 'application/pdf',
              },
            ],
          })
          logger.info({ transId, orderId: order._id }, 'invoice_email_sent')
        } catch (invoiceErr) {
          logger.error({ transId, orderId: order._id, error: invoiceErr.message }, 'invoice_email_failed')
        }
      }

      const now = new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })
      telegramNotifyMessage(
        process.env.TELEGRAM_BOT_TOKEN_PAYMENT,
        process.env.TELEGRAM_CHAT_ID_PAYMENT,
        `Payment Confirmed — ${process.env.STORE_URL}\n` +
          `─────────────────────\n` +
          `Email : ${order.user_info?.email || '-'}\n` +
          `Invoice : #${order.invoice}\n` +
          `TransID : ${transId}\n` +
          `Amount : ${order.payment.amount} บาท\n` +
          `Status : PAID\n` +
          `Time : ${now}\n` +
          `Address : ${addressText(order.user_info)}
` +
          `🎉 ชำระเงินเรียบร้อย`,
        { type: 'payment_confirmed', orderId: order._id, invoice: order.invoice, transId },
      ).catch(() => {})
    } else if (aml_status === 'Rejected') {
      order.payment.status = 'failed'
      order.status = 'cancel'
      logger.warn({ transId, orderId: order._id, invoice: order.invoice }, 'webhook_payment_rejected')
    } else {
      logger.warn(
        {
          transId,
          aml_status,
        },
        'ignored_status',
      )

      return reply(req, res, 200, 'Success', order)
    }

    order.payment.aml_status = aml_status

    order.payment.webhook = safePayload

    await order.save()
    if (aml_status === 'Rejected') await releaseCouponUsage(order)

    logger.info(
      {
        transId,
        orderId: order._id,
        invoice: order.invoice,
        status: aml_status,
        previousPaymentStatus,
      },
      'webhook_processed',
    )

    if (res.headersSent) return
    return reply(req, res, 200, 'Success', order)
  } catch (err) {
    logger.error(
      {
        transId,
        error: sanitizePayload(err.response?.data || err.message),
      },
      'webhook_error',
    )

    // the gateway was already answered (post-payment work failed): the log above is the only trace
    if (res.headersSent) return
    return reply(req, res, 500, 'Error')
  }
}

module.exports = { handlePaymentWebhook }
