const { getTransporter } = require('./transport')
const { getBrand, brandHeaderHtml } = require('./brand')

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// Invoice / receipt only (orders with no download links, e.g. physical products).
// receiptHtml = visible copy in the body, attachments = the PDF.
const sendInvoiceEmail = async ({ to, name, invoice, receiptHtml = '', attachments = [] }) => {
  const transporter = getTransporter()

  const brand = await getBrand()
  const html = `
  <div style="font-family:Arial,'Noto Sans Thai',sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
    ${brandHeaderHtml(brand)}
    <h2 style="color:#12544F">ขอบคุณสำหรับการสั่งซื้อ</h2>
    <p>สวัสดีคุณ ${esc(name || '')} ชำระเงินคำสั่งซื้อ #${esc(invoice)} เรียบร้อยแล้ว ใบเสร็จรับเงินอยู่ด้านล่างและแนบเป็นไฟล์ PDF มาพร้อมอีเมลนี้</p>
    ${receiptHtml}
  </div>`

  await transporter.sendMail({
    from: process.env.SMTP_USER,
    to,
    subject: `ใบเสร็จรับเงินสำหรับคำสั่งซื้อ #${invoice}`,
    html,
    attachments,
  })
}

module.exports = { sendInvoiceEmail }
