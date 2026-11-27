require("dotenv").config();
const mongoose = require("mongoose");
const { logger } = require("../utils/logger");

// Observe-only listeners: record when MongoDB drops or comes back, so gaps in order/payment
// handling can be matched against DB outages later.
mongoose.connection.on("disconnected", () => logger.warn("mongo_disconnected"));
mongoose.connection.on("reconnected", () => logger.info("mongo_reconnected"));
mongoose.connection.on("error", (err) =>
  logger.error({ error: err?.message }, "mongo_error"),
);

const connectDB = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log("mongodb connection success!");
    logger.info("mongo_connected");
  } catch (err) {
    console.log("mongodb connection failed!", err.message);
    logger.error({ error: err.message }, "mongo_connect_failed");
  }
};

module.exports = {
  connectDB,
};
