// One line for notifications. Orders without an address (digital products) say so instead of showing "-, ต.-, อ.-".
const addressText = (info = {}) => {
  if (!info?.address && !info?.city && !info?.country) return 'ไม่มีที่อยู่จัดส่ง (สินค้าดิจิทัล)'
  return `${info.address || '-'}, ต.${info.area || '-'}, อ.${info.city || '-'}, จ.${info.country || '-'} ${info.zipCode || ''}`.trim()
}

module.exports = { addressText }
