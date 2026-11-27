const { renderActionEmail } = require('../actionEmail')

// option: { name, resetLink, shopName, logo, contactEmail }
const forgetPasswordEmailBody = (option = {}) =>
  renderActionEmail({
    shop: option.shopName,
    logo: option.logo,
    title: 'ตั้งรหัสผ่านใหม่',
    name: option.name,
    lead: 'เราได้รับคำขอเปลี่ยนรหัสผ่านของบัญชีคุณ กดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่',
    buttonLabel: 'ตั้งรหัสผ่านใหม่',
    url: option.resetLink,
    note: 'ลิงก์ใช้ได้ <strong>15 นาที</strong> ถ้าคุณไม่ได้ขอเปลี่ยนรหัสผ่าน ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้ตามปกติ',
    reason: 'คุณได้รับอีเมลนี้เพราะมีการขอรีเซ็ตรหัสผ่านของบัญชีที่ใช้อีเมลนี้',
    contactEmail: option.contactEmail,
  })

module.exports = { forgetPasswordEmailBody }
