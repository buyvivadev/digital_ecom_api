const Setting = require('../../models/Setting')

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// Shop name (= "Company Name" in the admin Global Setting) and the uploaded logo.
const getBrand = async () => {
  try {
    const doc = await Setting.findOne({ name: 'globalSetting' }).lean()
    const s = doc?.setting || {}
    return {
      name: s.company_name || s.shop_name || 'Shop',
      // an e-mail can only show a public https image: the uploaded logo, else the default logo served by
      // the storefront (public/logo/default-logo.png) once STORE_URL is a real https domain
      logo: /^https:\/\//i.test(s.logo || '')
        ? s.logo
        : /^https:\/\//i.test(process.env.STORE_URL || '')
          ? `${process.env.STORE_URL.replace(/\/$/, '')}/logo/default-logo.png`
          : '',
      // the shop's contact e-mail from the admin Global Setting ('-' = not filled in)
      email: s.email && s.email !== '-' ? s.email : '',
    }
  } catch (e) {
    return { name: 'Shop', logo: '', email: '' }
  }
}

// Top-of-email header: logo (when uploaded) + shop name
const brandHeaderHtml = (brand) => `
  <div style="margin-bottom:20px;padding-bottom:16px;border-bottom:1px solid #e5e7eb">
    ${
      brand.logo
        ? `<img src="${esc(brand.logo)}" alt="${esc(brand.name)}" height="40" style="display:block;height:40px;width:auto;border:0" />`
        : `<div style="font-size:20px;font-weight:700;color:#12544F">${esc(brand.name)}</div>`
    }
  </div>`

module.exports = { getBrand, brandHeaderHtml }
