const { renderActionEmail } = require('../actionEmail')

// option: { name, url, shopName, logo, contactEmail }
const customerRegisterBody = (option = {}) =>
  renderActionEmail({
    shop: option.shopName,
    logo: option.logo,
    title: 'ยืนยันอีเมลของคุณ',
    name: option.name,
    lead: 'กดปุ่มด้านล่างเพื่อยืนยันอีเมลและเปิดใช้งานบัญชีของคุณ',
    buttonLabel: 'ยืนยันอีเมล',
    url: option.url,
    note: 'ลิงก์ใช้ได้ <strong>15 นาที</strong> หลังจากนั้นต้องสมัครใหม่อีกครั้ง',
    reason: 'คุณได้รับอีเมลนี้เพราะมีการสมัครสมาชิกด้วยอีเมลนี้ ถ้าไม่ใช่คุณ ไม่ต้องทำอะไร',
    contactEmail: option.contactEmail,
  })

module.exports = { customerRegisterBody }
