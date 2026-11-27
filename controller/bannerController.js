const Banner = require('../models/Banner')
const cloudinary = require('cloudinary').v2

// Max Banner 5 Image
const MAX_BANNERS = 5

const createBanner = async (req, res) => {
  try {
    const count = await Banner.countDocuments({ isActive: true })

    if (count >= MAX_BANNERS) {
      return res.status(400).json({
        message: 'You can only have maximum 5 active banners',
      })
    }

    const { title, type, target, order, image } = req.body

    if (!image) {
      return res.status(400).json({
        message: 'Image URL is required',
      })
    }

    const validTypes = ['product', 'category', 'external', 'none']
    const bannerType = type || 'none'

    if (!validTypes.includes(bannerType)) {
      return res.status(400).json({ message: 'Invalid banner type' })
    }

    let finalOrder = order ? Number(order) : undefined

    if (finalOrder !== undefined) {
      const existingOrder = await Banner.findOne({ order: finalOrder })

      if (existingOrder) {
        return res.status(400).json({ message: 'Order already exists' })
      }
    } else {
      const lastBanner = await Banner.findOne().sort({ order: -1 })
      finalOrder = lastBanner ? lastBanner.order + 1 : 1
    }

    // extract public_id from cloudinary url
    let public_id = ''

    try {
      const url = new URL(image)

      const parts = url.pathname.split('/')

      // remove version (v123456)
      const uploadIndex = parts.findIndex((p) => p === 'upload')

      const publicIdParts = parts.slice(uploadIndex + 2)

      const fileName = publicIdParts.pop()

      const fileWithoutExt = fileName.split('.')[0]

      public_id = [...publicIdParts, fileWithoutExt].join('/')
    } catch (err) {
      console.log('public_id parse error', err)
    }

    const banner = await Banner.create({
      title,
      image,
      public_id,

      type: bannerType,
      target,
      order: finalOrder,
    })

    res.status(201).json(banner)
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

const getBanners = async (req, res) => {
  try {
    const banners = await Banner.find({ isActive: true }).sort({ order: 1 })
    res.json(banners)
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

const deleteBanner = async (req, res) => {
  try {
    const banner = await Banner.findById(req.params.id)

    if (!banner) {
      return res.status(404).json({ message: 'Banner not found' })
    }

    // delete image from cloudinary
    if (banner.public_id) {
      try {
        await cloudinary.uploader.destroy(banner.public_id)
      } catch (cloudErr) {
        console.log('Cloudinary delete error:', cloudErr)
      }
    }

    await Banner.findByIdAndDelete(req.params.id)

    res.json({ message: 'Deleted successfully' })
  } catch (err) {
    res.status(500).json({ message: err.message })
  }
}

module.exports = {
  createBanner,
  getBanners,
  deleteBanner,
}
