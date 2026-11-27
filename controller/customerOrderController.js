require('dotenv').config()
const stripe = require('stripe')
const Razorpay = require('razorpay')
const MailChecker = require('mailchecker')

const mongoose = require('mongoose')

const Order = require('../models/Order')
const Setting = require('../models/Setting')
const Coupon = require('../models/Coupon')
const Product = require('../models/Product')
const CouponUsage = require('../models/CouponUsage')

const { telegramNotifyMessage } = require('../utils/telegram')
const { addressText } = require('../utils/addressText')
const { logger } = require('../utils/logger')
const { rejectHtmlInFields, escapeHtml, ADDRESS_FIELDS } = require('../utils/requestSecurity')
const { sendEmail } = require('../lib/email-sender/sender')
const { formatAmountForStripe } = require('../lib/stripe/stripe')
const { handleCreateInvoice } = require('../lib/email-sender/create')
const { handleProductQuantity } = require('../lib/stock-controller/others')
const customerInvoiceEmailBody = require('../lib/email-sender/templates/order-to-customer')
const { enforcePaymentExpiry } = require('./orderController')

// Does this order have to come with a shipping address?
// Admin setting `shipping_address_mode`: 'auto' (default: only when the cart has a physical product),
// 'off' (never asked) or 'always'. Returns an error message, or null when the order is fine.
const REQUIRED_ADDRESS_FIELDS = ['address', 'area', 'city', 'country', 'zipCode']

// true when every product in the cart is a digital product (decided from the database)
const isDigitalOnlyCart = async (body) => {
  const cart = body?.cart || []
  const ids = [
    ...new Set(
      cart.map((item) => String(item?.id || '').slice(0, 24)).filter((id) => mongoose.isValidObjectId(id)),
    ),
  ]
  if (!cart.length || !ids.length) return false
  const digital = await Product.find({ _id: { $in: ids }, isDigital: true }).select('_id').lean()
  const digitalIds = new Set(digital.map((p) => String(p._id)))
  return cart.every((item) => digitalIds.has(String(item?.id || '').slice(0, 24)))
}


// ---------------------------------------------------------------------------------------------------
// Prices are decided HERE, from the database. The browser only says what is in the cart (product, chosen
// options, quantity); every price, the shipping cost, the discount and the total it sends are ignored.
// ---------------------------------------------------------------------------------------------------
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100
const isObjectIdString = (v) => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)

// attribute value ids the customer picked: from item.variant, else from the composite cart id
// "<productId>-<valueId>-<valueId>" (same rule the payment webhook uses)
const selectedValueIds = (item) => {
  const fromVariant = Object.entries(item?.variant || {})
    .filter(([key, value]) => isObjectIdString(key) && isObjectIdString(value))
    .map(([, value]) => value)
  if (fromVariant.length) return fromVariant
  return String(item?.id || '')
    .slice(25)
    .split('-')
    .filter(isObjectIdString)
}

const findVariant = (variants, valueIds) => {
  const picked = [...valueIds].sort().join(',')
  return (variants || []).find((variant) => {
    const values = Object.entries(variant || {})
      .filter(([key, value]) => isObjectIdString(key) && isObjectIdString(value))
      .map(([, value]) => value)
    return values.length > 0 && values.sort().join(',') === picked
  })
}

// returns { cart, subTotal, shippingCost } or throws an Error with a message for the customer
const priceOrder = async (body) => {
  const cart = Array.isArray(body?.cart) ? body.cart : []
  if (!cart.length) throw new Error('ตะกร้าสินค้าว่างเปล่า (Cart is empty)')
  if (cart.length > 100) throw new Error('จำนวนรายการสินค้าในตะกร้ามากเกินไป')

  const ids = [
    ...new Set(
      cart.map((item) => String(item?.id || '').slice(0, 24)).filter((id) => mongoose.isValidObjectId(id)),
    ),
  ]
  const products = ids.length ? await Product.find({ _id: { $in: ids } }).lean() : []
  const byId = new Map(products.map((p) => [String(p._id), p]))

  let hasPhysical = false
  const priced = cart.map((item) => {
    const label = item?.title?.th || item?.title?.en || item?.title || 'สินค้า'
    const product = byId.get(String(item?.id || '').slice(0, 24))
    if (!product) throw new Error(`ไม่พบสินค้า "${label}" แล้ว กรุณานำออกจากตะกร้า`)
    if ((product.status || 'show') !== 'show') {
      throw new Error(`สินค้า "${label}" ไม่ได้วางขายแล้ว กรุณานำออกจากตะกร้า`)
    }

    const quantity = Math.floor(Number(item?.quantity))
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 9999) {
      throw new Error(`จำนวนสินค้า "${label}" ไม่ถูกต้อง`)
    }

    let unit
    if (Array.isArray(product.variants) && product.variants.length > 0) {
      const valueIds = selectedValueIds(item)
      const variant = valueIds.length ? findVariant(product.variants, valueIds) : null
      if (!variant) throw new Error(`ไม่พบตัวเลือกที่เลือกของสินค้า "${label}" กรุณาเลือกใหม่`)
      unit = Number(variant.price)
    } else {
      unit = Number(product.prices?.price)
    }
    if (!Number.isFinite(unit) || unit < 0) throw new Error(`สินค้า "${label}" ไม่มีราคา`)

    if (!product.isDigital) hasPhysical = true
    return { ...item, price: round2(unit), quantity, itemTotal: round2(unit * quantity) }
  })

  const subTotal = round2(priced.reduce((sum, item) => sum + item.itemTotal, 0))

  // shipping: same rule the checkout page uses (admin "Checkout" shipping setting + address mode)
  const globalDoc = await Setting.findOne({ name: 'globalSetting' }).lean()
  const g = globalDoc?.setting || {}
  const mode = g.shipping_address_mode || (g.shipping_address_enabled === false ? 'off' : 'auto')
  const chargesShipping = mode === 'always' || (mode === 'auto' && hasPhysical)
  let shippingCost = 0
  if (chargesShipping) {
    const customization = await Setting.findOne({ name: 'storeCustomizationSetting' }).lean()
    shippingCost = round2(Number(customization?.setting?.checkout?.shipping_one_cost) || 50)
  }

  return { cart: priced, subTotal, shippingCost }
}

const checkShippingAddress = async (body) => {
  const doc = await Setting.findOne({ name: 'globalSetting' }).lean()
  const setting = doc?.setting || {}
  const mode = setting.shipping_address_mode || (setting.shipping_address_enabled === false ? 'off' : 'auto')

  if (mode === 'off') return null

  if (mode === 'auto') {
    // decide from the database, never from what the browser says about the cart
    const ids = [
      ...new Set(
        (body?.cart || [])
          .map((item) => String(item?.id || '').slice(0, 24))
          .filter((id) => mongoose.isValidObjectId(id)),
      ),
    ]
    const digital = ids.length
      ? await Product.find({ _id: { $in: ids }, isDigital: true }).select('_id').lean()
      : []
    const digitalIds = new Set(digital.map((p) => String(p._id)))
    const hasPhysical = (body?.cart || []).some(
      (item) => !digitalIds.has(String(item?.id || '').slice(0, 24)),
    )
    if (!hasPhysical) return null
  }

  const info = body?.user_info || {}
  const missing = REQUIRED_ADDRESS_FIELDS.some((f) => !String(info[f] || '').trim())
  return missing ? 'กรุณากรอกที่อยู่จัดส่งให้ครบถ้วน (Shipping address is required)' : null
}

const addOrder = async (req, res) => {
  // checked before the transaction starts so nothing has to be rolled back
  if (rejectHtmlInFields(req, res, req.body?.user_info, [...ADDRESS_FIELDS, 'email'], 'add_order')) return

  try {
    const addressError = await checkShippingAddress(req.body)
    if (addressError) return res.status(400).send({ message: addressError })

    // digital-only order: the files and the receipt go to the signed-in account's e-mail,
    // whatever the browser sent
    if (await isDigitalOnlyCart(req.body)) {
      req.body.user_info = {
        ...(req.body.user_info || {}),
        email: req.user?.email || req.body.user_info?.email,
        name: req.body.user_info?.name || req.user?.name,
      }
    }
  } catch (err) {
    return res.status(500).send({ message: err.message })
  }

  let priced
  try {
    priced = await priceOrder(req.body)
  } catch (err) {
    logger.warn({ userId: req.user?._id, error: err.message }, 'order_pricing_failed')
    return res.status(400).send({ message: err.message })
  }

  const session = await mongoose.startSession()
  session.startTransaction()

  function generateRef1() {
    return (
      Date.now().toString() +
      Math.floor(Math.random() * 1000)
        .toString()
        .padStart(3, '0')
    ).slice(0, 16)
  }

  try {
    const coupon = req.body?.coupon
    let foundCoupon = null

    if (coupon?.couponCode) {
      const code = coupon.couponCode.toUpperCase()

      foundCoupon = await Coupon.findOne({
        couponCode: code,
      }).session(session)

      if (!foundCoupon) throw new Error('Invalid coupon code')

      if (foundCoupon.endTime && new Date(foundCoupon.endTime) < new Date()) {
        throw new Error('Coupon expired')
      }

      if ((foundCoupon.status || '').toLowerCase() !== 'show') {
        throw new Error('Coupon not active')
      }

      if (priced.subTotal < Number(foundCoupon.minimumAmount)) {
        throw new Error('Minimum amount not reached')
      }

      const usage = await CouponUsage.findOne({
        couponId: foundCoupon._id,
        userId: req.user._id,
      }).session(session)

      if (usage && usage.usedCount >= foundCoupon.perUserLimit) {
        throw new Error('Coupon usage limit reached')
      }

      if (usage) {
        usage.usedCount += 1
        await usage.save({ session })
      } else {
        const created = await CouponUsage.create(
          [
            {
              couponId: foundCoupon._id,
              userId: req.user._id,
              usedCount: 1,
            },
          ],
          { session },
        )
      }

      const checkAfter = await CouponUsage.findOne({
        couponId: foundCoupon._id,
        userId: req.user._id,
      }).session(session)

      await Coupon.updateOne({ _id: foundCoupon._id }, { $inc: { usedCount: 1 } }, { session })
    }

    // discount from the coupon the server just validated (never the number the browser sent)
    let discount = 0
    if (foundCoupon) {
      const type = foundCoupon.discountType?.type
      const value = Number(foundCoupon.discountType?.value) || 0
      discount = type === 'fixed' ? value : (priced.subTotal * value) / 100
      discount = round2(Math.min(Math.max(discount, 0), priced.subTotal))
    }
    const total = round2(Math.max(priced.subTotal + priced.shippingCost - discount, 0))

    if (Math.abs((Number(req.body.total) || 0) - total) > 0.01) {
      logger.warn(
        { userId: req.user?._id, clientTotal: req.body.total, serverTotal: total },
        'order_total_differs_from_browser',
      )
    }

    const lastOrder = await Order.findOne({})
      .sort({ invoice: -1 })
      .select('invoice')
      .lean()
      .session(session)

    const nextInvoice = lastOrder ? lastOrder.invoice + 1 : 10000

    const couponCode = coupon?.couponCode ? coupon.couponCode.toUpperCase() : null

    const now = new Date()
    const ref1 = generateRef1()

    const newOrder = new Order({
      ...req.body,
      // money fields always come from the server
      cart: priced.cart,
      subTotal: priced.subTotal,
      shippingCost: priced.shippingCost,
      discount,
      total,
      user: req.user._id,
      invoice: nextInvoice,
      couponCode,

      payment: {
        ref: ref1,
        status: 'pending',
        amount: total,
        code_image_base64: req.body.code_image_base64 || null,
        trans_ref1: req.body.trans_ref1 || null,
        qrCreatedAt: now,
        expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
      },
    })

    const order = await newOrder.save({ session })

    await session.commitTransaction()
    session.endSession()

    logger.info(
      {
        orderId: order._id,
        invoice: order.invoice,
        ref: order.payment?.ref,
        userId: req.user?._id,
        name: order.user_info?.name,
        total: order.total,
        paymentMethod: order.paymentMethod,
        couponCode,
      },
      'order_created',
    )

    res.status(201).send(order)

    const now_order = new Date().toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })

    telegramNotifyMessage(
      process.env.TELEGRAM_BOT_TOKEN_ORDER,
      process.env.TELEGRAM_CHAT_ID_ORDER,
      `🛒 New Order — ${process.env.STORE_URL}\n` +
        `─────────────────────\n` +
        `Invoice : #${order.invoice}\n` +
        `Ref : ${order.payment?.ref}\n` +
        `Email : ${order.user_info?.email}\n` +
        `Name : ${order.user_info?.name}\n` +
        `Amount : ${order.total} บาท\n` +
        `Time : ${now_order}\n` +
        `Address : ${addressText(order.user_info)}
` +
        `─────────────────────\n` +
        `Payment : ${order.payment?.status || 'pending'}\n`,
      { type: 'new_order', orderId: order._id, invoice: order.invoice },
    ).catch(() => {})
  } catch (err) {
    logger.warn(
      {
        userId: req.user?._id,
        name: req.body?.user_info?.name,
        total: req.body?.total,
        couponCode: req.body?.coupon?.couponCode,
        error: err.message,
      },
      'order_create_failed',
    )
    await session.abortTransaction()
    session.endSession()

    res.status(400).send({ message: err.message })
  }
}

// create payment intent for stripe
const createPaymentIntent = async (req, res) => {
  const { total: amount, cardInfo: payment_intent } = req.body

  if (!(amount >= process.env.MIN_AMOUNT && amount <= process.env.MAX_AMOUNT)) {
    return res.status(500).json({ message: 'Invalid amount.' })
  }

  const storeSetting = await Setting.findOne({ name: 'storeSetting' })
  const stripeSecret = storeSetting?.setting?.stripe_secret
  const stripeInstance = stripe(stripeSecret)

  if (payment_intent?.id) {
    try {
      const current_intent = await stripeInstance.paymentIntents.retrieve(payment_intent.id)

      // If PaymentIntent has been created, just update the amount.
      if (current_intent) {
        const updated_intent = await stripeInstance.paymentIntents.update(payment_intent.id, {
          amount: formatAmountForStripe(amount, 'usd'),
        })
        return res.send(updated_intent)
      }
    } catch (err) {
      if (err.code !== 'resource_missing') {
        const errorMessage = err instanceof Error ? err.message : 'Internal server error'
        return res.status(500).send({ message: errorMessage })
      }
    }
  }

  try {
    // Create PaymentIntent from body params.
    const payment_intent_new = await stripeInstance.paymentIntents.create({
      amount: formatAmountForStripe(amount, 'usd'),
      currency: 'usd',
      description: process.env.STRIPE_PAYMENT_DESCRIPTION || '',
      automatic_payment_methods: { enabled: true },
    })

    res.send(payment_intent_new)
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Internal server error'
    res.status(500).send({ message: errorMessage })
  }
}

const createOrderByRazorPay = async (req, res) => {
  try {
    const storeSetting = await Setting.findOne({ name: 'storeSetting' })

    const instance = new Razorpay({
      key_id: storeSetting?.setting?.razorpay_id,
      key_secret: storeSetting?.setting?.razorpay_secret,
    })

    const order = await instance.orders.create({
      amount: req.body.amount * 100,
      currency: 'INR',
    })

    if (!order) {
      return res.status(500).send({
        message: 'Error occurred when creating order!',
      })
    }

    res.send(order)
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const addRazorpayOrder = async (req, res) => {
  try {
    const order = await new Order({
      ...req.body,
      user: req.user._id,
    }).save()

    res.status(201).send(order)
    handleProductQuantity(order.cart)
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

// get all orders for the logged-in customer
// true for orders whose items are ALL digital products (decided from the database, not from the cart snapshot)
const withDigitalFlag = async (orders) => {
  const list = Array.isArray(orders) ? orders : [orders]
  const ids = new Set()
  for (const o of list)
    for (const item of o.cart || []) {
      const id = String(item?.id || '').slice(0, 24)
      if (mongoose.isValidObjectId(id)) ids.add(id)
    }
  const digital = ids.size
    ? await Product.find({ _id: { $in: [...ids] }, isDigital: true }).select('_id').lean()
    : []
  const digitalIds = new Set(digital.map((p) => String(p._id)))
  const out = list.map((o) => {
    const plain = typeof o.toObject === 'function' ? o.toObject() : o
    const cart = plain.cart || []
    return {
      ...plain,
      isDigitalOrder:
        cart.length > 0 && cart.every((item) => digitalIds.has(String(item?.id || '').slice(0, 24))),
    }
  })
  return Array.isArray(orders) ? out : out[0]
}

const getOrderCustomer = async (req, res) => {
  try {
    const { page = 1, limit = 8 } = req.query

    const pages = Number(page) || 1
    const limits = Number(limit) || 8
    const skip = (pages - 1) * limits

    const userId = new mongoose.Types.ObjectId(req.user._id)

    const totalDoc = await Order.countDocuments({ user: userId })

    // total pending order count/amount
    const totalPendingOrder = await Order.aggregate([
      {
        $match: {
          status: { $regex: `pending`, $options: 'i' },
          user: userId,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: { $sum: 1 },
        },
      },
    ])

    // total processing order count/amount
    const totalProcessingOrder = await Order.aggregate([
      {
        $match: {
          status: { $regex: `processing`, $options: 'i' },
          user: userId,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: { $sum: 1 },
        },
      },
    ])

    // total delivered order count/amount
    const totalDeliveredOrder = await Order.aggregate([
      {
        $match: {
          status: { $regex: `delivered`, $options: 'i' },
          user: userId,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$total' },
          count: { $sum: 1 },
        },
      },
    ])

    let orders = await Order.find({ user: userId }).sort({ _id: -1 }).skip(skip).limit(limits)

    for (let order of orders) {
      await enforcePaymentExpiry(order)
    }

    orders = await withDigitalFlag(orders)

    res.send({
      orders,
      totalDoc,
      page: pages,
      limit: limits,
      limits,
      pages,
      pending: totalPendingOrder.length === 0 ? 0 : totalPendingOrder[0].count,
      processing: totalProcessingOrder.length === 0 ? 0 : totalProcessingOrder[0].count,
      delivered: totalDeliveredOrder.length === 0 ? 0 : totalDeliveredOrder[0].count,
    })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const getOrderById = async (req, res) => {
  try {
    let order = await Order.findById(req.params.id)

    if (!order) {
      return res.status(404).send({ message: 'Order not found' })
    }

    order = await enforcePaymentExpiry(order)

    res.send(await withDigitalFlag(order))
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const sendEmailInvoiceToCustomer = async (req, res) => {
  try {
    const user = req.body.user_info

    // Validate email using MailChecker
    if (!MailChecker.isValid(user?.email)) {
      return res.status(400).send({
        message: 'Invalid or disposable email address. Please provide a valid email.',
      })
    }

    const pdf = await handleCreateInvoice(req.body, `${req.body.invoice}.pdf`)

    const option = {
      date: req.body.date,
      invoice: req.body.invoice,
      status: req.body.status,
      method: req.body.paymentMethod,
      subTotal: req.body.subTotal,
      total: req.body.total,
      discount: req.body.discount,
      shipping: req.body.shippingCost,
      currency: req.body.company_info.currency,
      company_name: req.body.company_info.company,
      company_address: req.body.company_info.address,
      company_phone: req.body.company_info.phone,
      company_email: req.body.company_info.email,
      company_website: req.body.company_info.website,
      vat_number: req.body?.company_info?.vat_number,
      name: user?.name,
      email: user?.email,
      phone: user?.phone,
      address: user?.address,
      cart: req.body.cart,
    }

    // Everything above is interpolated into the e-mail HTML: escape text so it can't inject markup
    for (const key of Object.keys(option)) option[key] = escapeHtml(option[key])
    if (Array.isArray(option.cart)) {
      option.cart = option.cart.map((item) => ({ ...item, title: escapeHtml(item?.title) }))
    }

    const body = {
      from: req.body.company_info?.from_email || 'sales@kachabazar.com',
      to: user.email,
      subject: `Your Order - ${req.body.invoice} at ${req.body.company_info.company}`,
      html: customerInvoiceEmailBody(option),
      attachments: [
        {
          filename: `${req.body.invoice}.pdf`,
          content: pdf,
        },
      ],
    }

    const message = `Invoice successfully sent to the customer ${user.name}`
    sendEmail(body, res, message)
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

module.exports = {
  checkShippingAddress,
  isDigitalOnlyCart,
  priceOrder,
  addOrder,
  getOrderById,
  getOrderCustomer,
  createPaymentIntent,
  createOrderByRazorPay,
  addRazorpayOrder,
  sendEmailInvoiceToCustomer,
}
