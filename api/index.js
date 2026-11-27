// Run the whole API in Thailand time so every server-side "local" date (dashboard day/month
// boundaries, invoice PDF dates, dayjs formatting) uses Thai calendar days. Must stay above all
// other code. Stored Dates are unaffected: MongoDB always keeps absolute UTC instants.
process.env.TZ = 'Asia/Bangkok'

require('dotenv').config()
const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
// const path = require("path");
// const http = require("http");
// const { Server } = require("socket.io");

const { connectDB } = require('../config/db')
const productRoutes = require('../routes/productRoutes')
const digitalRoutes = require('../routes/digitalRoutes')
const reviewRoutes = require('../routes/reviewRoutes')
const customerRoutes = require('../routes/customerRoutes')
const adminRoutes = require('../routes/adminRoutes')
const orderRoutes = require('../routes/orderRoutes')
const customerOrderRoutes = require('../routes/customerOrderRoutes')
const categoryRoutes = require('../routes/categoryRoutes')
const couponRoutes = require('../routes/couponRoutes')
const attributeRoutes = require('../routes/attributeRoutes')
const settingRoutes = require('../routes/settingRoutes')
const currencyRoutes = require('../routes/currencyRoutes')
const languageRoutes = require('../routes/languageRoutes')
const notificationRoutes = require('../routes/notificationRoutes')
const { isAuth, isAdmin } = require('../config/auth')
const { logger, logFatalSync } = require('../utils/logger')
const { sanitizeRequest } = require('../utils/requestSecurity')
const bannerRoutes = require('../routes/bannerRoutes')

// payment
const paymentRoutes = require('../routes/paymentRoutes')
const webhookRoutes = require('../routes/webhookRoutes')

// const {
//   getGlobalSetting,
//   getStoreCustomizationSetting,
// } = require("../lib/notification/setting");

connectDB()
const app = express()

// We are using this for the express-rate-limit middleware
// See: https://github.com/nfriedly/express-rate-limit
// app.enable('trust proxy');
app.set('trust proxy', 1)

// Log every webhook hit BEFORE body parsing, so a callback that arrives with a body express.json()
// cannot parse (answered 400 by the error handler below) still leaves a trace.
app.use('/webhook', (req, res, next) => {
  logger.info(
    {
      method: req.method,
      path: req.originalUrl,
      ip: req.ip,
      contentType: req.headers['content-type'],
      contentLength: req.headers['content-length'],
      userAgent: req.headers['user-agent'],
    },
    'webhook_hit',
  )
  next()
})

app.use(express.json({ limit: '4mb' }))
// Drop MongoDB operator keys ("$ne", "$gt"...) from every request before it reaches a route
app.use(sanitizeRequest)
app.use(helmet())
app.options('*', cors()) // include before other routes
app.use(cors())

//root route
app.get('/', (req, res) => {
  res.send('App works properly!')
})

//this for route will need for store front, also for admin dashboard
app.use('/v1/products/', productRoutes)
app.use('/v1/reviews/', isAuth, reviewRoutes)
app.use('/v1/category/', categoryRoutes)
app.use('/v1/coupon/', couponRoutes)
app.use('/v1/customer/', customerRoutes)
// alias for storefront clients expecting non-versioned path
app.use('/customer/', customerRoutes)
app.use('/v1/order/', isAuth, customerOrderRoutes)
app.use('/v1/attributes/', attributeRoutes)
app.use('/v1/setting/', settingRoutes)
app.use('/v1/currency/', isAuth, currencyRoutes)
app.use('/v1/language/', languageRoutes)
app.use('/v1/notification/', isAuth, notificationRoutes)

// banners
app.use('/v1/banners/', bannerRoutes)
app.use('/v1/digital/', digitalRoutes)
// payment
app.use('/api', paymentRoutes)
app.use('/webhook', webhookRoutes)

//if you not use admin dashboard then these two route will not needed.
app.use('/v1/admin/', adminRoutes)
app.use('/v1/orders/', isAuth, orderRoutes)

// Use express's default error handling middleware
app.use((err, req, res, next) => {
  logger.warn(
    {
      method: req.method,
      path: req.originalUrl,
      error: err.message,
      type: err.type, // e.g. 'entity.parse.failed' for invalid JSON bodies
      headersSent: res.headersSent,
    },
    'request_error',
  )
  if (res.headersSent) return next(err)
  res.status(400).json({ message: err.message })
})

// Serve static files from the "dist" directory
app.use('/static', express.static('public'))

// Serve the index.html file for all routes
// app.get("*", (req, res) => {
//   res.sendFile(path.join(__dirname, "build", "index.html"));
// });

const PORT = process.env.PORT || 5000

// const server = http.createServer(app);

app.listen(PORT, () => {
  console.log(`server running on port ${PORT}`)
  logger.info({ port: PORT, pid: process.pid, node: process.version }, 'server_started')
})

// Observe-only: does not change Node's default crash behaviour, just records why the process died.
process.on('uncaughtExceptionMonitor', (err, origin) => {
  logFatalSync({ origin, error: err?.message, stack: err?.stack }, 'process_crash')
})

// app.listen(PORT, () => console.log(`server running on port ${PORT}`));

// set up socket
// const io = new Server(server, {
//   cors: {
//     origin: [
//       "http://localhost:3000",
//       "http://localhost:4100",
//       "https://admin-kachabazar.vercel.app",
//       "https://dashtar-admin.vercel.app",
//       "https://kachabazar-store.vercel.app",
//       "https://kachabazar-admin.netlify.app",
//       "https://dashtar-admin.netlify.app",
//       "https://kachabazar-store-nine.vercel.app",
//     ], //add your origin here instead of this
//     methods: ["PUT", "GET", "POST", "DELETE", "PATCH", "OPTIONS"],
//     credentials: false,
//     transports: ["websocket"],
//   },
// });

// io.on("connection", (socket) => {
//   // console.log(`Socket ${socket.id} connected!`);

//   socket.on("notification", async (data) => {
//     console.log("data", data);
//     try {
//       let updatedData = data;

//       if (data?.option === "storeCustomizationSetting") {
//         const storeCustomizationSetting = await getStoreCustomizationSetting(
//           data
//         );
//         updatedData = {
//           ...data,
//           storeCustomizationSetting: storeCustomizationSetting,
//         };
//       }
//       if (data?.option === "globalSetting") {
//         const globalSetting = await getGlobalSetting(data);
//         updatedData = {
//           ...data,
//           globalSetting: globalSetting,
//         };
//       }
//       io.emit("notification", updatedData);
//     } catch (error) {
//       console.error("Error handling notification:", error);
//     }
//   });

//   socket.on("disconnect", () => {
//     console.log(`Socket ${socket.id} disconnected!`);
//   });
// });
// server.listen(PORT, () => console.log(`server running on port ${PORT}`));
