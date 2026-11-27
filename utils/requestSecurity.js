const { logger } = require('./logger')

// ---------------------------------------------------------------------------
// NoSQL injection: MongoDB has no SQL, but a JSON body such as {"email": {"$ne": null}} turns a
// plain lookup into an operator query. No client of this API ever sends keys starting with "$",
// so they are removed from req.body / req.query / req.params before any route runs.
// ---------------------------------------------------------------------------
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

const stripMongoOperators = (value, removed, path = '') => {
  if (Array.isArray(value)) {
    value.forEach((item, i) => stripMongoOperators(item, removed, `${path}[${i}]`))
    return value
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (key.startsWith('$')) {
        removed.push(path ? `${path}.${key}` : key)
        delete value[key]
      } else {
        stripMongoOperators(value[key], removed, path ? `${path}.${key}` : key)
      }
    }
  }
  return value
}

const sanitizeRequest = (req, res, next) => {
  const removed = []
  // mutate in place: works whether or not req.query is a getter
  for (const part of ['body', 'query', 'params']) {
    if (req[part] && typeof req[part] === 'object') stripMongoOperators(req[part], removed, part)
  }
  if (removed.length) {
    logger.warn(
      { method: req.method, path: req.originalUrl, ip: req.ip, removed },
      'blocked_mongo_operator',
    )
  }
  next()
}

// ---------------------------------------------------------------------------
// Script / HTML injection in customer text (names, addresses...). React escapes output, but the
// same text also goes into HTML e-mails, so "<" and ">" are simply not allowed in these fields.
// ---------------------------------------------------------------------------
const HTML_CHARS = /[<>]/

const findHtmlFields = (obj, fields) =>
  fields.filter((field) => typeof obj?.[field] === 'string' && HTML_CHARS.test(obj[field]))

const rejectHtmlInFields = (req, res, obj, fields, context) => {
  const bad = findHtmlFields(obj, fields)
  if (!bad.length) return false
  logger.warn({ path: req.originalUrl, fields: bad, userId: req.user?._id, context }, 'blocked_html_input')
  res.status(400).send({ message: 'Invalid characters (< or >) are not allowed.', fields: bad })
  return true
}

const escapeHtml = (value) =>
  typeof value === 'string'
    ? value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
    : value

const ADDRESS_FIELDS = ['name', 'contact', 'address', 'country', 'city', 'area', 'zipCode']

module.exports = {
  sanitizeRequest,
  stripMongoOperators,
  findHtmlFields,
  rejectHtmlInFields,
  escapeHtml,
  ADDRESS_FIELDS,
}
