require('dotenv').config()
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const Customer = require('../models/Customer')
const { shippingAddressFormSchema } = require('../schemas/shippingAddressSchema')
const { rejectHtmlInFields, ADDRESS_FIELDS } = require('../utils/requestSecurity')
const { tokenForVerify, generateAccessToken, generateRefreshToken } = require('../config/auth')
const { sendEmail } = require('../lib/email-sender/sender')
const { getBrand } = require('../lib/email-sender/brand')
const { customerRegisterBody } = require('../lib/email-sender/templates/register')
const { forgetPasswordEmailBody } = require('../lib/email-sender/templates/forget-password')
const { sendVerificationCode } = require('../lib/phone-verification/sender')

const verifyEmailAddress = async (req, res) => {
  const isAdded = await Customer.findOne({ email: req.body.email })
  if (isAdded) {
    return res.status(403).send({
      message: 'This Email already Added!',
    })
  } else {
    const token = tokenForVerify(req.body)
    const brand = await getBrand()
    const option = {
      name: req.body.name,
      email: req.body.email,
      token: token,
      shopName: brand.name,
      logo: brand.logo,
      contactEmail: brand.email,
    }
    const body = {
      from: process.env.SMTP_USER,
      to: `${req.body.email}`,
      subject: 'Verify Your Email',
      html: customerRegisterBody(option),
    }

    const message = 'Please check your email to verify your account!'
    sendEmail(body, res, message)
  }
}

const verifyPhoneNumber = async (req, res) => {
  const phoneNumber = req.body.phone

  // console.log("verifyPhoneNumber", phoneNumber);

  // Check if phone number is provided and is in the correct format
  if (!phoneNumber) {
    return res.status(400).send({
      message: 'Phone number is required.',
    })
  }

  // Optional: Add phone number format validation here (if required)
  // const phoneRegex = /^[0-9]{10}$/; // Basic validation for 10-digit phone numbers
  // if (!phoneRegex.test(phoneNumber)) {
  //   return res.status(400).send({
  //     message: "Invalid phone number format. Please provide a valid number.",
  //   });
  // }

  try {
    // Check if the phone number is already associated with an existing customer
    const isAdded = await Customer.findOne({ phone: phoneNumber })

    if (isAdded) {
      return res.status(403).send({
        message: 'This phone number is already added.',
      })
    }

    // Generate a random 6-digit verification code
    const verificationCode = Math.floor(100000 + Math.random() * 900000).toString()

    // Send verification code via SMS
    const sent = await sendVerificationCode(phoneNumber, verificationCode)

    if (!sent) {
      return res.status(500).send({
        message: 'Failed to send verification code.',
      })
    }

    const message = 'Please check your phone for the verification code!'
    return res.send({ message })
  } catch (err) {
    console.error('Error during phone verification:', err)
    res.status(500).send({
      message: err.message,
    })
  }
}

const registerCustomer = async (req, res) => {
  try {
    const token = req.params.token

    // verify signature + expiry first (avoid trusting an unverified decode)
    const decoded = jwt.verify(token, process.env.JWT_SECRET_FOR_VERIFY)

    const { name, email, password } = decoded

    const existingUser = await Customer.findOne({ email })

    // ถ้ามีแล้ว → แค่ verify
    if (existingUser) {
      existingUser.isVerified = true
      const accessToken = generateAccessToken(existingUser)
      const refreshToken = generateRefreshToken(existingUser)
      await existingUser.save()

      return res.send({
        refreshToken,
        token: accessToken,
        _id: existingUser._id,
        name: existingUser.name,
        email: existingUser.email,
        message: 'Email verified successfully',
      })
    }

    // ถ้ายังไม่มี → สร้างใหม่
    const newUser = new Customer({
      name,
      email,
      password: bcrypt.hashSync(password, 10),
      isVerified: true,
    })

    await newUser.save()
    const accessToken = generateAccessToken(newUser)
    const refreshToken = generateRefreshToken(newUser)

    return res.send({
      refreshToken,
      token: accessToken,
      _id: newUser._id,
      name: newUser.name,
      email: newUser.email,
      message: 'Email verified successfully',
    })
  } catch (err) {
    return res.status(400).send({
      message: 'Invalid or expired token',
    })
  }
}

const signupCustomer = async (req, res) => {
  try {
    const { name, email, password } = req.body

    const safeName = name?.trim()
    const safeEmail = email?.trim().toLowerCase()
    const safePassword = password

    if (!safeName || !safeEmail || !safePassword) {
      return res.status(400).send({
        message: 'name, email, password are required',
      })
    }

    if (safePassword.length < 8) {
      return res.status(400).send({
        message: 'Password must be at least 8 characters',
      })
    }

    const isAdded = await Customer.findOne({ email: safeEmail })
    if (isAdded) {
      return res.status(403).send({
        message: 'This Email already Added!',
      })
    }

    const token = tokenForVerify({
      name: safeName,
      email: safeEmail,
      password: safePassword,
    })

    const verifyLink = `${process.env.CLIENT_URL}/verify-email/${token}`

    const brand = await getBrand()
    const body = {
      from: `"${brand.name}" <${process.env.SMTP_USER}>`,
      to: safeEmail,
      subject: 'Verify Your Email',
      html: customerRegisterBody({
        name: safeName,
        url: verifyLink,
        shopName: brand.name,
        logo: brand.logo,
        contactEmail: brand.email,
      }),
    }

    return sendEmail(body, res, 'Please check your email to verify!')
  } catch (err) {
    return res.status(500).send({ message: err.message })
  }
}

const addAllCustomers = async (req, res) => {
  try {
    await Customer.deleteMany()
    await Customer.insertMany(req.body)
    res.send({
      message: 'Added all users successfully!',
    })
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const loginCustomer = async (req, res) => {
  try {
    const safeEmail = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : ''

    const safePassword = typeof req.body.password === 'string' ? req.body.password : ''

    const customer = await Customer.findOne({
      email: safeEmail,
    })

    if (!customer) {
      return res.status(401).send({
        message: 'User not found',
        error: 'Invalid user or password!',
      })
    }

    if (!customer.isVerified) {
      return res.status(403).send({
        message: 'Please verify your email first',
      })
    }

    if (customer.password && bcrypt.compareSync(safePassword, customer.password)) {
      const accessToken = generateAccessToken(customer)

      const refreshToken = generateRefreshToken(customer)

      await customer.save()

      return res.send({
        token: accessToken,

        refreshToken,

        // 🔥 สำคัญมาก
        expiresIn: 900,

        _id: customer._id,

        name: customer.name,

        email: customer.email,

        address: customer.address,

        phone: customer.phone,

        image: customer.image,
      })
    } else {
      return res.status(401).send({
        message: 'Invalid user or password!',
        error: 'Invalid user or password!',
      })
    }
  } catch (err) {
    return res.status(500).send({
      message: err.message,
      error: 'Invalid user or password!',
    })
  }
}

const refreshToken = async (req, res) => {
  const { refreshToken } = req.body

  if (!refreshToken) {
    return res.status(401).json({ message: 'Refresh token required' })
  }

  try {
    // Verify refresh token
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET)

    const user = await Customer.findById(decoded.id)
    if (!user) return res.status(401).json({ message: 'User not found' })

    // (Optional) check against DB if you store refresh tokens
    // if (user.refreshToken !== refreshToken) {
    //   return res.status(401).json({ message: "Invalid refresh token" });
    // }

    // Issue new access token
    const accessToken = generateAccessToken(user)

    res.json({
      accessToken,
      expiresIn: 900, // 15 min
      refreshToken, // reuse old, or generateRefreshToken(user) for rotation
    })
  } catch (err) {
    return res.status(401).json({ message: 'Invalid refresh token' })
  }
}

const forgetPassword = async (req, res) => {
  try {
    const safeEmail = req.body.email?.trim().toLowerCase()

    // console.log("EMAIL FROM FRONTEND:", safeEmail);

    const isAdded = await Customer.findOne({
      email: safeEmail,
    })

    if (!isAdded) {
      return res.status(404).send({
        message: 'User Not found with this email!',
      })
    }

    const token = tokenForVerify({
      _id: isAdded._id,
    })

    const resetLink = `${process.env.CLIENT_URL}/forget-password/${token}`

    const brand = await getBrand()
    const option = {
      name: isAdded.name,
      email: isAdded.email,
      token,
      resetLink,
      shopName: brand.name,
      logo: brand.logo,
      contactEmail: brand.email,
    }

    // console.log("RESET LINK:", resetLink);
    const body = {
      from: `"${brand.name}" <${process.env.SMTP_USER}>`,
      to: safeEmail,
      subject: 'Password Reset',
      html: forgetPasswordEmailBody(option),
    }

    const message = 'Please check your email to reset password!'

    sendEmail(body, res, message)
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const resetPassword = async (req, res) => {
  try {
    const { token, newPassword } = req.body

    const decoded = jwt.verify(token, process.env.JWT_SECRET_FOR_VERIFY)
    // console.log(decoded)

    const customer = await Customer.findById(decoded._id)

    if (!customer) {
      return res.status(404).send({
        message: 'User not found',
      })
    }

    customer.password = bcrypt.hashSync(newPassword, 10)

    await customer.save()

    return res.send({
      message: 'Your password changed successfully!',
    })
  } catch (err) {
    return res.status(400).send({
      message: 'Token expired or invalid',
    })
  }
}

const changePassword = async (req, res) => {
  try {
    // console.log("changePassword", req.body);
    const customer = await Customer.findOne({ email: req.body.email })
    if (!customer.password) {
      return res.status(403).send({
        message: 'For change password,You need to sign up with email & password!',
      })
    } else if (customer && bcrypt.compareSync(req.body.currentPassword, customer.password)) {
      customer.password = bcrypt.hashSync(req.body.newPassword)
      await customer.save()
      res.send({
        message: 'Your password change successfully!',
      })
    } else {
      res.status(401).send({
        message: 'Invalid email or current password!',
      })
    }
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

const signUpWithOauthProvider = async (req, res) => {
  try {
    const isAdded = await Customer.findOne({ email: req.body.email })
    let user

    if (isAdded) {
      user = isAdded
    } else {
      user = new Customer({
        name: req.body.name,
        email: req.body.email,
        image: req.body.image,
      })
      await user.save()
    }

    const accessToken = generateAccessToken(user)
    const refreshToken = generateRefreshToken(user)
    await user.save()

    res.send({
      refreshToken,
      expiresIn: 900,
      token: accessToken,
      _id: user._id,
      name: user.name,
      email: user.email,
      image: user.image,
    })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const getAllCustomers = async (req, res) => {
  try {
    const users = await Customer.find({}).sort({ _id: -1 })
    res.send(users)
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const getCustomerById = async (req, res) => {
  try {
    const customer = await Customer.findById(req.params.id)
    res.send(customer)
  } catch (err) {
    res.status(500).send({
      message: err.message,
    })
  }
}

// Shipping address create or update
// NOTE: Customer.shippingAddress is an array of sub-documents (see models/Customer.js).
// Routes support two shapes (see routes/customerRoutes.js): "/:id" (customerId only —
// operates on the first/only saved address, for callers that only ever kept one) and
// "/:userId/:shippingId" (operates on one specific address in the array).
const addShippingAddress = async (req, res) => {
  try {
    if (rejectHtmlInFields(req, res, req.body, ADDRESS_FIELDS, 'add_shipping_address')) return

    const customerId = req.params.id

    const customer = await Customer.findById(customerId)

    if (!customer) {
      return res.status(404).send({
        message: 'Customer not found',
      })
    }

    customer.shippingAddress.push({
      name: req.body.name,
      contact: req.body.contact,
      address: req.body.address,
      country: req.body.country,
      city: req.body.city,
      area: req.body.area,
      zipCode: req.body.zipCode,
    })

    await customer.save()

    return res.send({
      message: 'Shipping address saved successfully',
      shippingAddress: customer.shippingAddress,
    })
  } catch (err) {
    return res.status(500).send({
      message: err.message,
    })
  }
}

const getShippingAddress = async (req, res) => {
  try {
    const customer = await Customer.findById(req.params.id)

    if (!customer) {
      return res.status(404).send({
        message: 'Customer not found',
      })
    }

    return res.send({
      shippingAddress: customer.shippingAddress || [],
    })
  } catch (err) {
    return res.status(500).send({
      message: err.message,
    })
  }
}

const updateShippingAddress = async (req, res) => {
  try {
    if (rejectHtmlInFields(req, res, req.body, ADDRESS_FIELDS, 'update_shipping_address')) return

    const customerId = req.params.userId || req.params.id
    const shippingId = req.params.shippingId

    const customer = await Customer.findById(customerId)

    if (!customer) {
      return res.status(404).send({
        message: 'Customer not found',
      })
    }

    let target
    if (shippingId) {
      target = customer.shippingAddress.id(shippingId)
      if (!target) {
        return res.status(404).send({
          message: 'Shipping address not found',
        })
      }
    } else {
      target = customer.shippingAddress[0]
      if (!target) {
        customer.shippingAddress.push({})
        target = customer.shippingAddress[0]
      }
    }

    target.name = req.body.name ?? target.name
    target.contact = req.body.contact ?? target.contact
    target.address = req.body.address ?? target.address
    target.country = req.body.country ?? target.country
    target.city = req.body.city ?? target.city
    target.area = req.body.area ?? target.area
    target.zipCode = req.body.zipCode ?? target.zipCode

    await customer.save()

    return res.status(200).json({
      success: true,
      message: 'Shipping address updated successfully',
      shippingAddress: customer.shippingAddress,
    })
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    })
  }
}

const deleteShippingAddress = async (req, res) => {
  try {
    const customerId = req.params.userId || req.params.id
    const shippingId = req.params.shippingId

    const customer = await Customer.findById(customerId)

    if (!customer) {
      return res.status(404).send({
        message: 'Customer not found',
      })
    }

    if (shippingId) {
      customer.shippingAddress.pull({ _id: shippingId })
    } else {
      customer.shippingAddress = []
    }

    await customer.save()

    return res.send({
      message: 'Shipping address deleted successfully',
    })
  } catch (err) {
    return res.status(500).send({
      message: err.message,
    })
  }
}

const updateCustomer = async (req, res) => {
  try {
    if (rejectHtmlInFields(req, res, req.body, ['name', 'address', 'phone'], 'update_customer')) return

    const { name, email, address, phone, image } = req.body

    const customer = await Customer.findById(req.params.id)
    if (!customer) {
      return res.status(404).send({ message: 'Customer not found!' })
    }

    const existingCustomer = await Customer.findOne({ email })
    if (existingCustomer && existingCustomer._id.toString() !== customer._id.toString()) {
      return res.status(400).send({ message: 'Email already exists.' })
    }

    customer.name = name
    customer.email = email
    customer.address = address
    customer.phone = phone
    customer.image = image

    await customer.save()

    const accessToken = generateAccessToken(customer)
    const refreshToken = generateRefreshToken(customer)
    await customer.save()

    res.send({
      refreshToken,
      expiresIn: 900,
      token: accessToken,
      _id: customer._id,
      name: customer.name,
      email: customer.email,
      address: customer.address,
      phone: customer.phone,
      image: customer.image,
      message: 'Customer updated successfully!',
    })
  } catch (err) {
    res.status(500).send({ message: err.message })
  }
}

const deleteCustomer = (req, res) => {
  Customer.deleteOne({ _id: req.params.id }, (err) => {
    if (err) {
      res.status(500).send({
        message: err.message,
      })
    } else {
      res.status(200).send({
        message: 'User Deleted Successfully!',
      })
    }
  })
}

module.exports = {
  loginCustomer,
  refreshToken,
  verifyPhoneNumber,
  registerCustomer,
  signupCustomer,
  verifyEmailAddress,
  addAllCustomers,
  signUpWithOauthProvider,
  forgetPassword,
  changePassword,
  resetPassword,
  getAllCustomers,
  getCustomerById,
  updateCustomer,
  deleteCustomer,
  addShippingAddress,
  getShippingAddress,
  updateShippingAddress,
  deleteShippingAddress,
}
