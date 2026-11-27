const dayjs = require('dayjs')
const utc = require('dayjs/plugin/utc')
dayjs.extend(utc)
const CouponUsage = require('../models/CouponUsage')

// const { mongo_connection } = require('../config/db'); // CCDev
const Coupon = require('../models/Coupon')

// sanitize
const sanitizeCouponCode = (code) => {
  if (!code) return null
  return code.replace(/[^A-Za-z0-9]/g, '').trim()
}

const addCoupon = async (req, res) => {
  try {
    const couponCode = sanitizeCouponCode(req.body.couponCode)?.toUpperCase()
    const codeRegex = /^[A-Za-z0-9]{1,6}$/

    if (!couponCode || !codeRegex.test(couponCode)) {
      return res.status(400).send({
        message: 'Invalid coupon code',
      })
    }

    if (!req.body.minimumAmount || req.body.minimumAmount < 0) {
      return res.status(400).send({
        message: 'minimumAmount must be >= 0',
      })
    }

    if (!req.body.endTime) {
      return res.status(400).send({
        message: 'endTime is required',
      })
    }

    if (
      req.body.startTime &&
      new Date(req.body.startTime) > new Date(req.body.endTime)
    ) {
      return res.status(400).send({
        message: 'startTime must be before endTime',
      })
    }

    if (req.body.maxUsage !== undefined && req.body.maxUsage < 0) {
      return res.status(400).send({
        message: 'maxUsage must be >= 0',
      })
    }

    const existing = await Coupon.findOne({ couponCode })

    if (existing) {
      return res.status(400).send({
        message: 'Coupon code already exists',
      })
    }

    const newCoupon = new Coupon({
      ...req.body,
      couponCode,
    })
    await newCoupon.save()
    res.send({ message: 'Coupon Added Successfully!' })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const addAllCoupon = async (req, res) => {
  try {
    await Coupon.deleteMany()
    await Coupon.insertMany(req.body)
    res.status(200).send({
      message: 'Coupon Added successfully!',
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const getAllCoupons = async (req, res) => {
  // console.log('coupe')
  try {
    const queryObject = {}
    const { status } = req.query

    if (status) {
      queryObject.status = { $regex: `${status}`, $options: 'i' }
    }
    const coupons = await Coupon.find(queryObject).sort({ _id: -1 })
    // console.log('coups',coupons)
    res.send(coupons)
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const getShowingCoupons = async (req, res) => {
  // console.log("getShowingCoupons");
  try {
    const now = new Date()

    const coupons = await Coupon.find({
      status: 'show',
      endTime: { $gte: now },
      $or: [{ startTime: null }, { startTime: { $lte: now } }],
    }).sort({ _id: -1 })
    res.send(coupons)
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const getCouponById = async (req, res) => {
  try {
    const coupon = await Coupon.findById(req.params.id)
    res.send(coupon)
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const updateCoupon = async (req, res) => {
  try {
    const codeRegex = /^[A-Za-z0-9]{1,6}$/
    const couponCode = sanitizeCouponCode(req.body.couponCode)?.toUpperCase()

    if (!couponCode || !codeRegex.test(couponCode)) {
      return res.status(400).send({
        message: 'Invalid coupon code',
      })
    }

    if (req.body.minimumAmount && req.body.minimumAmount < 0) {
      return res.status(400).send({
        message: 'minimumAmount must be >= 0',
      })
    }

    if (req.body.startTime && req.body.endTime) {
      if (new Date(req.body.startTime) > new Date(req.body.endTime)) {
        return res.status(400).send({
          message: 'startTime must be before endTime',
        })
      }
    }

    const coupon = await Coupon.findById(req.params.id)

    if (!coupon) {
      return res.status(404).send({ message: 'Coupon not found!' })
    }

    const existing = await Coupon.findOne({
      couponCode,
      _id: { $ne: req.params.id },
    })

    if (existing) {
      return res.status(400).send({
        message: 'Coupon code already exists',
      })
    }

    coupon.title = { ...coupon.title, ...req.body.title }
    // coupon.title[req.body.lang] = req.body.title;
    // coupon.title = req.body.title;
    coupon.couponCode = couponCode
    coupon.endTime = dayjs(req.body.endTime).toDate()
    //coupon.endTime = dayjs().utc().format(req.body.endTime)
    // coupon.discountPercentage = req.body.discountPercentage;
    coupon.minimumAmount = req.body.minimumAmount
    coupon.productType = req.body.productType
    coupon.discountType = req.body.discountType
    coupon.logo = req.body.logo
    coupon.maxUsage = req.body.maxUsage
    coupon.perUserLimit = req.body.perUserLimit

    await coupon.save()
    res.send({ message: 'Coupon Updated Successfully!' })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const updateManyCoupons = async (req, res) => {
  try {
    if (!Array.isArray(req.body.ids)) {
      return res.status(400).send({ message: 'ids must be array' })
    }

    await Coupon.updateMany(
      { _id: { $in: req.body.ids } },
      {
        $set: {
          status: req.body.status,
          startTime: req.body.startTime,
          endTime: req.body.endTime,
        },
      },
      {
        multi: true,
      },
    )

    res.send({
      message: 'Coupons update successfully!',
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const updateStatus = async (req, res) => {
  try {
    if (!['show', 'hide'].includes(req.body.status)) {
      return res.status(400).send({ message: 'Invalid status' })
    }

    const newStatus = req.body.status

    await Coupon.updateOne(
      { _id: req.params.id },
      {
        $set: {
          status: newStatus,
        },
      },
    )
    res.status(200).send({
      message: `Coupon ${newStatus === 'show' ? 'Published' : 'Un-Published'} Successfully!`,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const deleteCoupon = async (req, res) => {
  try {
    // console.log("deleteCoupon", req.params.id);

    await Coupon.deleteOne({ _id: req.params.id })
    res.status(200).send({
      message: 'Coupon Deleted Successfully!',
    })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const deleteManyCoupons = async (req, res) => {
  try {
    if (!Array.isArray(req.body.ids)) {
      return res.status(400).send({ message: 'ids must be array' })
    }

    await Coupon.deleteMany({ _id: { $in: req.body.ids } })
    res.send({
      message: `Coupons Delete Successfully!`,
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

// new
const applyCoupon = async (req, res) => {
  try {
    const { couponCode, subTotal } = req.body
    const userId = req.user._id

    const coupon = await Coupon.findOne({
      couponCode: couponCode.toUpperCase(),
      status: 'show',
    })

    if (!coupon) {
      return res.status(404).send({
        valid: false,
        message: 'Invalid coupon',
      })
    }

    // expired
    if (new Date(coupon.endTime) < new Date()) {
      return res.status(400).send({
        valid: false,
        message: 'Coupon expired',
      })
    }

    // minimum amount
    if (Number(subTotal) < Number(coupon.minimumAmount)) {
      return res.status(400).send({
        valid: false,
        message: `Minimum amount is ${coupon.minimumAmount}`,
      })
    }

    // total usage
    const totalUsage = await CouponUsage.aggregate([
      {
        $match: {
          couponId: coupon._id,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$usedCount' },
        },
      },
    ])

    const usedTotal = totalUsage[0]?.total || 0

    if (coupon.maxUsage && usedTotal >= coupon.maxUsage) {
      return res.status(400).send({
        valid: false,
        message: 'Coupon usage limit reached',
      })
    }

    // user usage
    const userUsage = await CouponUsage.findOne({
      couponId: coupon._id,
      userId,
    })

    const usedCount = userUsage?.usedCount || 0

    if (coupon.perUserLimit && usedCount >= coupon.perUserLimit) {
      return res.status(400).send({
        valid: false,
        message: 'You already used this coupon',
      })
    }

    return res.status(200).send({
      valid: true,
      couponId: coupon._id,
      couponCode: coupon.couponCode,
      minimumAmount: coupon.minimumAmount,
      discountType: coupon.discountType,
    })
  } catch (err) {
    res.status(500).send({
      valid: false,
      message: err.message,
    })
  }
}

// ids of the coupons this customer has already used up (usedCount reached perUserLimit)
const getMyUsedCoupons = async (req, res) => {
  try {
    const usages = await CouponUsage.find({ userId: req.user._id }).lean()
    if (!usages.length) return res.send({ usedCouponIds: [] })
    const coupons = await Coupon.find({ _id: { $in: usages.map((u) => u.couponId) } })
      .select('_id perUserLimit')
      .lean()
    const limitById = new Map(coupons.map((c) => [String(c._id), Number(c.perUserLimit) || 1]))
    const usedCouponIds = usages
      .filter((u) => limitById.has(String(u.couponId)) && u.usedCount >= limitById.get(String(u.couponId)))
      .map((u) => String(u.couponId))
    res.send({ usedCouponIds })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

module.exports = {
  getMyUsedCoupons,
  addCoupon,
  addAllCoupon,
  getAllCoupons,
  getShowingCoupons,
  getCouponById,
  updateCoupon,
  updateStatus,
  deleteCoupon,
  updateManyCoupons,
  deleteManyCoupons,
  applyCoupon,
}
