const express = require('express')
const { createBanner, getBanners, deleteBanner } = require('../controller/bannerController')

const router = express.Router()

// Create
router.post('/', createBanner)

// Get
router.get('/', getBanners)

// Delete
router.delete('/:id', deleteBanner)

module.exports = router
