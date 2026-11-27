const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const cloudinary = require('cloudinary').v2

const Admin = require('../models/Admin')
const Order = require('../models/Order')
const Product = require('../models/Product')
const DigitalAsset = require('../models/DigitalAsset')
const DownloadToken = require('../models/DownloadToken')
const { logger } = require('../utils/logger')

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
})

const UPLOAD_FOLDER = 'digital-products'

// isAuth in this project accepts customers too, so uploads/asset management check the Admin collection.
const isAdminUser = async (req, res, next) => {
  try {
    const token = (req.headers.authorization || '').split(' ')[1]
    const decoded = jwt.verify(token, process.env.JWT_SECRET)
    const admin = await Admin.findById(decoded._id).select('_id')
    if (!admin) return res.status(403).send({ message: 'Admin only' })
    req.user = decoded
    next()
  } catch (err) {
    res.status(401).send({ message: 'Session expired' })
  }
}

// Admin uploads straight to Cloudinary with this signature, so the API secret stays on the server
// and big files never pass through this server. Files are "authenticated" = not reachable by plain URL.
const getUploadSignature = (req, res) => {
  const timestamp = Math.round(Date.now() / 1000)
  const paramsToSign = { timestamp, folder: UPLOAD_FOLDER, type: 'authenticated' }
  const signature = cloudinary.utils.api_sign_request(paramsToSign, process.env.CLOUDINARY_API_SECRET)

  res.send({
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    timestamp,
    signature,
    folder: UPLOAD_FOLDER,
    type: 'authenticated',
  })
}

const getAssets = async (req, res) => {
  try {
    const assets = await DigitalAsset.find({ product: req.params.productId }).lean()
    res.send(assets)
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

// body: { assets: [{ variantKey: '', files: [{ name, publicId, resourceType, format, bytes }] }] }
// Replaces everything stored for this product.
const saveAssets = async (req, res) => {
  try {
    const { productId } = req.params
    const assets = Array.isArray(req.body?.assets) ? req.body.assets : []

    const isHttps = (u) => {
      try {
        return new URL(String(u)).protocol === 'https:'
      } catch (e) {
        return false
      }
    }

    // every file needs either a Cloudinary publicId or an https link
    const bad = assets
      .flatMap((a) => (Array.isArray(a?.files) ? a.files : []))
      .find((f) => !f?.publicId && !isHttps(f?.url))
    if (bad) {
      return res.status(400).send({ message: 'Each digital file needs a valid https link (e.g. a OneDrive share link).' })
    }

    await DigitalAsset.deleteMany({ product: productId })
    const docs = assets
      .filter((a) => Array.isArray(a?.files) && a.files.length > 0)
      .map((a) => ({
        product: productId,
        variantKey: String(a.variantKey || ''),
        files: a.files.map((f) => ({
          name: String(f.name || 'file'),
          publicId: f.publicId ? String(f.publicId) : '',
          url: f.publicId ? '' : String(f.url).trim(),
          resourceType: f.resourceType || 'image',
          format: f.format || '',
          bytes: Number(f.bytes) || 0,
        })),
      }))
    if (docs.length) await DigitalAsset.insertMany(docs)

    res.send({ message: 'Digital files saved!', count: docs.length })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const getLimits = () => {
  const days = Number(process.env.DOWNLOAD_LINK_EXPIRES_DAYS)
  const max = Number(process.env.DOWNLOAD_MAX_COUNT)
  return {
    expiresDays: Number.isFinite(days) && days >= 0 ? days : 7,
    maxDownloads: Number.isFinite(max) && max >= 0 ? max : 5,
  }
}

// Creates one download link per file for an order. Returns [{ fileName, url, expiresAt, maxDownloads }]
const createDownloadLinks = async (order, files) => {
  const { expiresDays, maxDownloads } = getLimits()
  const expiresAt = expiresDays > 0 ? new Date(Date.now() + expiresDays * 24 * 60 * 60 * 1000) : null
  const base = (process.env.SERVER_URL || '').replace(/\/$/, '')

  const links = []
  for (const file of files) {
    const token = crypto.randomBytes(24).toString('hex')
    await DownloadToken.create({
      token,
      order: order._id,
      email: order.user_info?.email,
      fileName: file.name,
      publicId: file.publicId || '',
      url: file.url || '',
      resourceType: file.resourceType,
      format: file.format,
      expiresAt,
      maxDownloads,
    })
    links.push({
      fileName: file.name,
      url: `${base}/v1/digital/download/${token}`,
      expiresAt,
      maxDownloads,
    })
  }
  return links
}

// Public link from the email: checks the order is still paid, link not expired, count not used up,
// then redirects to a short-lived Cloudinary download URL.
const download = async (req, res) => {
  try {
    const record = await DownloadToken.findOne({ token: String(req.params.token) })
    if (!record) return res.status(404).send('Download link not found')

    if (record.expiresAt && record.expiresAt < new Date()) {
      return res.status(410).send('This download link has expired')
    }
    if (record.maxDownloads > 0 && record.downloadCount >= record.maxDownloads) {
      return res.status(410).send('This download link has reached its download limit')
    }

    const order = await Order.findById(record.order).select('payment.status')
    if (!order || order.payment?.status !== 'paid') {
      return res.status(403).send('Order is not paid')
    }

    // count first (atomic) so parallel clicks can't exceed the limit
    const filter = { _id: record._id }
    if (record.maxDownloads > 0) filter.downloadCount = { $lt: record.maxDownloads }
    const updated = await DownloadToken.findOneAndUpdate(filter, { $inc: { downloadCount: 1 } })
    if (!updated) return res.status(410).send('This download link has reached its download limit')

    // external link (e.g. OneDrive share link): same checks as above, then send the customer there
    if (record.url) return res.redirect(record.url)

    const url = cloudinary.utils.private_download_url(record.publicId, record.format || '', {
      resource_type: record.resourceType || 'image',
      type: 'authenticated',
      attachment: true,
      expires_at: Math.round(Date.now() / 1000) + 5 * 60,
    })
    res.redirect(url)
  } catch (err) {
    logger.error({ error: err.message }, 'digital_download_failed')
    res.status(500).send('Download failed')
  }
}

// Public: which of these products are digital right now? The checkout asks this instead of trusting the
// `isDigital` flag saved in the customer's cart (which can be old if the product was edited meanwhile).
const getDigitalFlags = async (req, res) => {
  try {
    const mongoose = require('mongoose')
    const ids = [
      ...new Set(
        (Array.isArray(req.body?.ids) ? req.body.ids : [])
          .slice(0, 100)
          .map((id) => String(id).slice(0, 24))
          .filter((id) => mongoose.isValidObjectId(id)),
      ),
    ]
    const digital = ids.length
      ? await Product.find({ _id: { $in: ids }, isDigital: true }).select('_id').lean()
      : []
    res.send({ digitalIds: digital.map((p) => String(p._id)) })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

module.exports = {
  getDigitalFlags,
  isAdminUser,
  getUploadSignature,
  getAssets,
  saveAssets,
  createDownloadLinks,
  download,
}
