const express = require('express')
const router = express.Router()

const {
  isAdminUser,
  getUploadSignature,
  getAssets,
  saveAssets,
  download,
  getDigitalFlags,
} = require('../controller/digitalController')

// public: link from the email
router.get('/download/:token', download)

// public: which products are digital (used by the checkout)
router.post('/flags', getDigitalFlags)

// admin only
router.get('/upload-signature', isAdminUser, getUploadSignature)
router.get('/assets/:productId', isAdminUser, getAssets)
router.put('/assets/:productId', isAdminUser, saveAssets)

module.exports = router
