const express = require("express");
const { handlePaymentWebhook } = require("../controller/webhookController");

const router = express.Router();

router.post("/payment", handlePaymentWebhook);

module.exports = router;
