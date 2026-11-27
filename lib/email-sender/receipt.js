const path = require('path')
const PDFDocument = require('pdfkit')

// Receipt for a paid order: data object -> HTML (email body) and PDF (attachment).
// Thai text needs a Thai font, the PDF uses Sarabun (assets/fonts, SIL Open Font License).
const FONT_REGULAR = path.join(__dirname, '../../assets/fonts/Sarabun-Regular.ttf')
const LOGO = path.join(__dirname, '../../assets/logo/default-logo.png')
const FONT_BOLD = path.join(__dirname, '../../assets/fonts/Sarabun-Bold.ttf')

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const money = (value, currency = '฿') => {
  const n = Math.round((Number(value) || 0) * 100) / 100
  const hasFraction = !Number.isInteger(n)
  const digits = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  })
  return `${n < 0 ? '-' : ''}${currency}${digits}`
}

// DD/MM/YYYY in Thailand time, same as the storefront PDF
const fmtDate = (d) => {
  if (!d) return '-'
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(new Date(d))
  const get = (t) => parts.find((p) => p.type === t)?.value
  return `${get('day')}/${get('month')}/${get('year')}`
}

// order: Order document / lean object; shop: globalSetting.setting (may be missing)
const buildReceiptData = (order, shop = {}) => {
  const items = (order.cart || []).map((item) => {
    const quantity = Number(item.quantity) || 1
    const price = Number(item.price) || 0
    return {
      title: item.title?.en || item.title || item.name || '-',
      quantity,
      price,
      amount: price * quantity,
    }
  })

  return {
    invoice: order.invoice,
    date: order.createdAt || order.updatedAt,
    paymentMethod: order.paymentMethod,
    customer: {
      name: order.user_info?.name,
      email: order.user_info?.email,
    },
    shop: { name: shop.company_name || shop.shop_name || 'Shop', logo: shop.logo || '' },
    currency: shop.default_currency || '฿',
    items,
    subTotal: Number(order.subTotal) || items.reduce((s, i) => s + i.amount, 0),
    shippingCost: Number(order.shippingCost) || 0,
    discount: Number(order.discount) || 0,
    total: Number(order.total) || 0,
  }
}

const GREEN = '#8BBB92'
const HEAD_FILL = '#e8f3ea'

// Same arrangement as the storefront PDF:
// title | customer (ใบเสร็จสำหรับ) | receipt no. + date | items table | totals | payment method
const renderReceiptHtml = (r) => {
  const th = (label, align) =>
    `<th align="${align}" style="padding:8px;background:${HEAD_FILL};border-bottom:1px solid #a7f3d0;font-weight:700">${label}</th>`
  const td = (v, align, extra = '') =>
    `<td align="${align}" style="padding:8px;border-bottom:1px solid #e5e7eb;${extra}">${v}</td>`

  const rows = r.items
    .map(
      (i, n) => `<tr>
        ${td(n + 1, 'center')}${td(esc(i.title), 'left')}${td(i.quantity, 'center')}
        ${td(money(i.price, r.currency), 'right', 'white-space:nowrap')}
        ${td(money(i.amount, r.currency), 'right', `white-space:nowrap;font-weight:600;color:#4d8a57`)}
      </tr>`,
    )
    .join('')

  const line = (label, value, strong) => `<tr>
      <td style="padding:3px 0;${strong ? 'font-size:16px;font-weight:700;color:#4d8a57;padding-top:10px' : ''}">${label}</td>
      <td style="padding:3px 0;text-align:right;${strong ? 'font-size:16px;font-weight:700;color:#4d8a57;padding-top:10px' : ''}">${value}</td>
    </tr>`

  return `
  <div style="margin-top:32px;padding-top:24px;border-top:1px solid #d1d5db;color:#111827;font-size:14px">
    <div style="font-size:20px;font-weight:700;color:${GREEN}">ใบเสร็จรับเงิน</div>

    <div style="margin-top:16px">
      <div style="font-size:14px;font-weight:700;color:${GREEN}">ใบเสร็จสำหรับ</div>
      <div style="margin-top:6px">${esc(r.customer.name)}</div>
      <div style="font-size:12px;color:#4b5563">${esc(r.customer.email)}</div>
    </div>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px"><tr>
      <td>เลขที่ใบเสร็จ: #${esc(r.invoice)}</td>
      <td align="right">วันที่: ${esc(fmtDate(r.date))}</td>
    </tr></table>

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:12px">
      <thead><tr>${th('ลำดับที่', 'center')}${th('รายการ', 'left')}${th('จำนวน', 'center')}${th('ราคา', 'right')}${th('จำนวนเงิน', 'right')}</tr></thead>
      <tbody>${rows}</tbody>
    </table>

    <table role="presentation" width="240" align="right" cellspacing="0" cellpadding="0" style="margin-top:16px">
      ${line('ยอดรวมสินค้า', money(r.subTotal, r.currency))}
      ${r.shippingCost > 0 ? line('ค่าจัดส่ง', money(r.shippingCost, r.currency)) : ''}
      ${r.discount > 0 ? line('ส่วนลด', `-${money(r.discount, r.currency)}`) : ''}
      ${line('ยอดรวม', money(r.total, r.currency), true)}
    </table>
    <div style="clear:both;padding-top:20px">วิธีการชำระเงิน: ${esc(r.paymentMethod || '-')}</div>
  </div>`
}

// pdfkit draws PNG/JPEG only: download the uploaded logo, or fall back to the built-in one
const loadLogo = async (url) => {
  if (/^https:\/\//i.test(url || '') && /\.(png|jpe?g)(\?|$)/i.test(url)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) })
      if (res.ok) return Buffer.from(await res.arrayBuffer())
    } catch (e) {
      // use the built-in logo below
    }
  }
  return LOGO
}

// returns a Buffer
const buildReceiptPdf = async (r) => {
  const logoSource = await loadLogo(r.shop.logo)
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 30, info: { Title: `ใบเสร็จรับเงิน #${r.invoice}` } })
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    doc.registerFont('r', FONT_REGULAR)
    doc.registerFont('b', FONT_BOLD)

    const left = doc.page.margins.left
    const right = doc.page.width - doc.page.margins.right
    const width = right - left
    const ink = '#111827'
    const muted = '#4b5563'

    // header: title left, logo right
    doc.font('b').fontSize(20).fillColor(GREEN).text('ใบเสร็จรับเงิน', left, 30, { width: width * 0.6 })
    try {
      doc.image(logoSource, right - 150, 26, { fit: [150, 48], align: 'right' })
    } catch (e) {
      doc.font('b').fontSize(14).fillColor(ink).text(r.shop.name, left, 30, { width, align: 'right' })
    }

    // customer
    let y = 90
    doc.font('b').fontSize(12).fillColor(GREEN).text('ใบเสร็จสำหรับ', left, y)
    doc.font('r').fontSize(12).fillColor(ink).text(String(r.customer.name || '-'), left, doc.y + 4, { width })
    doc.fontSize(10).fillColor(muted).text(String(r.customer.email || ''), left, doc.y + 2, { width })

    // info row
    y = doc.y + 16
    doc.font('r').fontSize(12).fillColor(ink)
    doc.text(`เลขที่ใบเสร็จ: #${r.invoice}`, left, y, { width: width / 2 })
    doc.text(`วันที่: ${fmtDate(r.date)}`, left + width / 2, y, { width: width / 2, align: 'right' })

    // table
    const c1 = 0.11, c2 = 0.39, c3 = 0.15, c4 = 0.15, c5 = 0.2
    const x = [left, left + width * c1, left + width * (c1 + c2), left + width * (c1 + c2 + c3), left + width * (c1 + c2 + c3 + c4)]
    const w = [c1, c2, c3, c4, c5].map((c) => width * c)
    const cell = (i, text, align, pad = 6) =>
      doc.text(String(text), x[i] + pad, ty, { width: w[i] - pad * 2, align })

    let ty = doc.y + 16
    doc.rect(left, ty - 6, width, 26).fill(HEAD_FILL)
    doc.moveTo(left, ty + 20).lineTo(right, ty + 20).lineWidth(1).strokeColor('#a7f3d0').stroke()
    doc.font('b').fontSize(12).fillColor(ink)
    cell(0, 'ลำดับที่', 'center'); cell(1, 'รายการ', 'left'); cell(2, 'จำนวน', 'center')
    cell(3, 'ราคา', 'right'); cell(4, 'จำนวนเงิน', 'right')
    ty += 30

    r.items.forEach((item, n) => {
      if (ty > doc.page.height - 200) {
        doc.addPage()
        ty = doc.page.margins.top
      }
      doc.font('r').fontSize(12).fillColor(ink)
      const h = Math.max(doc.heightOfString(item.title, { width: w[1] - 12 }), 16)
      cell(0, n + 1, 'center'); cell(1, item.title, 'left'); cell(2, item.quantity, 'center')
      cell(3, money(item.price, r.currency), 'right')
      doc.font('b').fillColor('#4d8a57')
      cell(4, money(item.amount, r.currency), 'right')
      ty += h + 8
      doc.moveTo(left, ty - 2).lineTo(right, ty - 2).lineWidth(0.5).strokeColor('#e5e7eb').stroke()
      ty += 4
    })

    // totals (right block 240pt wide)
    const bx = right - 240
    let sy = ty + 12
    const sum = (label, value, strong) => {
      doc.font(strong ? 'b' : 'r').fontSize(strong ? 14 : 12).fillColor(strong ? '#4d8a57' : ink)
      doc.text(label, bx, sy, { width: 120 })
      doc.text(value, bx + 120, sy, { width: 120, align: 'right' })
      sy += strong ? 22 : 18
    }
    sum('ยอดรวมสินค้า', money(r.subTotal, r.currency))
    if (r.shippingCost > 0) sum('ค่าจัดส่ง', money(r.shippingCost, r.currency))
    if (r.discount > 0) sum('ส่วนลด', `-${money(r.discount, r.currency)}`)
    doc.moveTo(bx, sy + 2).lineTo(right, sy + 2).lineWidth(1).strokeColor('#d1d5db').stroke()
    sy += 10
    sum('ยอดรวม', money(r.total, r.currency), true)

    doc.font('r').fontSize(12).fillColor(ink).text(`วิธีการชำระเงิน: ${r.paymentMethod || '-'}`, left, sy + 16, { width })

    doc.end()
  })
}

module.exports = { buildReceiptData, renderReceiptHtml, buildReceiptPdf }
