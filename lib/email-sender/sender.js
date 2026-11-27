require('dotenv').config()

const { getTransporter } = require('./transport')
const rateLimit = require('express-rate-limit')

const sendEmail = async (body, res, message) => {
  // No separate transporter.verify() first: it opened a whole extra connection + login (~1.5 s) just to
  // check what sendMail checks anyway. A wrong login or an unreachable server fails right here instead.
  try {
    await getTransporter().sendMail(body)

    return res.send({
      message,
    })
  } catch (err) {
    console.error('Error sending email:', err)

    return res.status(403).send({
      message: `Error sending email: ${err.message}`,
    })
  }
}
//limit email verification and forget password
const minutes = 30
const emailVerificationLimit = rateLimit({
  windowMs: minutes * 60 * 1000,
  max: 3,
  handler: (req, res) => {
    res.status(429).send({
      success: false,
      message: `You made too many requests. Please try again after ${minutes} minutes.`,
    })
  },
})

const passwordVerificationLimit = rateLimit({
  windowMs: minutes * 60 * 1000,
  max: 3,
  handler: (req, res) => {
    res.status(429).send({
      success: false,
      message: `You made too many requests. Please try again after ${minutes} minutes.`,
    })
  },
})

const supportMessageLimit = rateLimit({
  windowMs: minutes * 60 * 1000,
  max: 5,
  handler: (req, res) => {
    res.status(429).send({
      success: false,
      message: `You made too many requests. Please try again after ${minutes} minutes.`,
    })
  },
})

const phoneVerificationLimit = rateLimit({
  windowMs: minutes * 60 * 1000,
  max: 2,
  handler: (req, res) => {
    res.status(429).send({
      success: false,
      message: `You made too many requests. Please try again after ${minutes} minutes.`,
    })
  },
})

module.exports = {
  sendEmail,
  emailVerificationLimit,
  passwordVerificationLimit,
  supportMessageLimit,
  phoneVerificationLimit,
}
