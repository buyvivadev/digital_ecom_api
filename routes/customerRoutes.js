const express = require("express");
const router = express.Router();
const {
  loginCustomer,
  refreshToken,
  registerCustomer,
  signupCustomer,
  verifyPhoneNumber,
  signUpWithOauthProvider,
  verifyEmailAddress,
  forgetPassword,
  changePassword,
  resetPassword,
  getAllCustomers,
  getCustomerById,
  updateCustomer,
  deleteCustomer,
  addAllCustomers,
  addShippingAddress,
  getShippingAddress,
  updateShippingAddress,
  deleteShippingAddress,
} = require("../controller/customerController");
const {
  passwordVerificationLimit,
  emailVerificationLimit,
  phoneVerificationLimit,
} = require("../lib/email-sender/sender");

//verify email
router.post("/verify-email", emailVerificationLimit, verifyEmailAddress);

//verify phone number
router.post("/verify-phone", phoneVerificationLimit, verifyPhoneNumber);

// shipping address send to array
router.post("/shipping/address/:id", addShippingAddress);

// get all shipping address
router.get("/shipping/address/:id", getShippingAddress);

// shipping address update/delete (store: single sub-document id)
router.put("/shipping/address/:id", updateShippingAddress);
router.delete("/shipping/address/:id", deleteShippingAddress);

// shipping address update/delete (admin: legacy userId/shippingId pair, kept for admin-app compatibility)
router.put("/shipping/address/:userId/:shippingId", updateShippingAddress);
router.delete("/shipping/address/:userId/:shippingId", deleteShippingAddress);

//register a user
router.post("/register/:token", registerCustomer);

// signup a user (send email verification)
router.post("/signup", signupCustomer);

// verify
//router.post("/register/:token", registerCustomer);
router.get("/register/:token", registerCustomer);

//login a user
router.post("/login", loginCustomer);

// refresh token
router.post("/refresh", refreshToken);

//register or login with google and fb
router.post("/signup/oauth", signUpWithOauthProvider);

//forget-password
router.post("/forget-password", passwordVerificationLimit, forgetPassword);
router.put("/forget-password", passwordVerificationLimit, forgetPassword);

//reset-password
router.post("/reset-password", resetPassword);
router.put("/reset-password", resetPassword);

//change password
router.post("/change-password", changePassword);

//add all users
router.post("/add/all", addAllCustomers);

//get all user
router.get("/", getAllCustomers);

//get a user
router.get("/:id", getCustomerById);

//update a user
router.put("/:id", updateCustomer);

//delete a user
router.delete("/:id", deleteCustomer);

module.exports = router;
