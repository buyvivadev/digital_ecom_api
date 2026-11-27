const { getTransporter } = require('./transport')
const { getBrand, brandHeaderHtml } = require('./brand')

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const fmtDate = (d) =>
  d
    ? new Date(d).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric' })
    : null

// deliveries: [{ title, links: [{ fileName, url, expiresAt, maxDownloads }] }]
const sendDigitalDeliveryEmail = async ({ to, name, invoice, deliveries, receiptHtml = '', attachments = [] }) => {
  const transporter = getTransporter()

  const first = deliveries.flatMap((d) => d.links)[0]
  const expiresText = first?.expiresAt ? `ลิงก์ใช้ได้ถึงวันที่ ${fmtDate(first.expiresAt)}` : 'ลิงก์ไม่มีวันหมดอายุ'
  const limitText =
    first?.maxDownloads > 0 ? ` และดาวน์โหลดได้ไม่เกิน ${first.maxDownloads} ครั้งต่อไฟล์` : ''

  const sections = deliveries
    .map(
      (d) => `
      <h3 style="margin:24px 0 8px;font-size:16px;color:#12544F">${esc(d.title)}</h3>
      ${d.links
        .map(
          (l) => `<p style="margin:6px 0">
            <a href="${esc(l.url)}" style="display:inline-block;background:#2A835F;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px">ดาวน์โหลด ${esc(l.fileName)}</a>
          </p>`,
        )
        .join('')}`,
    )
    .join('')

  const brand = await getBrand()
  const html = `
  <div style="font-family:Arial,'Noto Sans Thai',sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
    ${brandHeaderHtml(brand)}
    <h2 style="color:#12544F">ขอบคุณสำหรับการสั่งซื้อ</h2>
    <p>สวัสดีคุณ ${esc(name || '')} ชำระเงินคำสั่งซื้อ #${esc(invoice)} เรียบร้อยแล้ว ดาวน์โหลดไฟล์ของคุณได้จากลิงก์ด้านล่าง</p>
    ${sections}
    <p style="margin-top:28px;font-size:13px;color:#6b7280">${esc(expiresText)}${esc(limitText)}<br/>อย่าส่งต่อลิงก์นี้ให้ผู้อื่น</p>
    ${receiptHtml}
  </div>`

  await transporter.sendMail({
    from: process.env.SMTP_USER,
    to,
    subject: `ไฟล์ดาวน์โหลดและใบเสร็จสำหรับคำสั่งซื้อ #${invoice}`,
    html,
    attachments,
  })
}

module.exports = { sendDigitalDeliveryEmail }
