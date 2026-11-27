const mongoose = require('mongoose')

// One token = one downloadable file of one paid order.
const downloadTokenSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    email: { type: String },
    fileName: { type: String, required: true },
    publicId: { type: String, default: '' },
    url: { type: String, default: '' }, // external link (OneDrive...): the download route redirects here after its checks
    resourceType: { type: String, default: 'image' },
    format: { type: String, default: '' },
    expiresAt: { type: Date, default: null }, // null = never expires
    maxDownloads: { type: Number, default: 0 }, // 0 = unlimited
    downloadCount: { type: Number, default: 0 },
  },
  { timestamps: true },
)

module.exports = mongoose.model('DownloadToken', downloadTokenSchema)
