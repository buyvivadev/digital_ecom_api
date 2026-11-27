const mongoose = require('mongoose')

// Downloadable files of a digital product.
// Kept in its own collection (not on Product) so file ids never leak through the public product API.
// variantKey = '' -> files of the product itself; otherwise the sorted attribute value ids of the
// variant joined by ',' (same key the payment webhook builds from the customer's chosen options).
const fileSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    // either a file stored in Cloudinary (publicId) or an external share link, e.g. OneDrive (url)
    publicId: { type: String, default: '' },
    url: { type: String, default: '' },
    resourceType: { type: String, default: 'image' },
    format: { type: String, default: '' },
    bytes: { type: Number, default: 0 },
  },
  { _id: false },
)

const digitalAssetSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    variantKey: { type: String, default: '' },
    files: { type: [fileSchema], default: [] },
  },
  { timestamps: true },
)

digitalAssetSchema.index({ product: 1, variantKey: 1 }, { unique: true })

module.exports = mongoose.model('DigitalAsset', digitalAssetSchema)
