require('dotenv').config()
const nodemailer = require('nodemailer')

// One shared SMTP transporter with a small connection pool: the TLS + login handshake with the mail
// server (~1.5 s for Gmail) is paid once and the open connection is reused for the next e-mails.
let transporter = null

const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.MAIL_HOST,
      port: Number(process.env.MAIL_PORT),
      secure: true,
      pool: true,
      maxConnections: 2,
      maxMessages: 50,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
  }
  return transporter
}

module.exports = { getTransporter }
