const pino = require("pino");
const fs = require("fs");
const path = require("path");

const logDir = path.join(__dirname, "../logs");

if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

// All log times are Thailand time (Asia/Bangkok, UTC+7, no daylight saving), independent of the
// server's timezone. The "+07:00" suffix keeps every timestamp an unambiguous instant.
const TH_OFFSET_MS = 7 * 60 * 60 * 1000;

function thaiIsoTime(date = new Date()) {
  return new Date(date.getTime() + TH_OFFSET_MS).toISOString().replace("Z", "+07:00");
}

// create file ( payment_ddmmyyyy.log ), split at midnight Thailand time
function getLogFileName() {
  const th = new Date(Date.now() + TH_OFFSET_MS);

  const day = String(th.getUTCDate()).padStart(2, "0");
  const month = String(th.getUTCMonth() + 1).padStart(2, "0");
  const year = th.getUTCFullYear();

  return `payment_${day}${month}${year}.log`;
}

let currentFile = getLogFileName();

let transport = pino.destination({
  dest: path.join(logDir, currentFile),
  sync: false,
});

const logger = pino(
  {
    level: process.env.LOG_LEVEL || "info",

    base: null,

    redact: {
      paths: [
        // auth
        "req.headers.authorization",
        "headers.authorization",

        // card
        "*.cardNumber",
        "*.card_number",
        "*.card_no",
        "*.cardno",
        "*.pan",
        "*.full_pan",
        "*.masked_pan",

        // cvv
        "*.cvv",
        "*.cvv2",
        "*.cvc",

        // expiry
        "*.expiry",
        "*.expiry_date",
        "*.exp",
        "*.exp_month",
        "*.exp_year",

        // token
        "*.token",
        "*.card_token",

        // auth code
        "*.authorization",
        "*.authorization_code",
        "*.auth_code",

        // password
        "*.password",
        "*.pin",

        // track
        "*.track1",
        "*.track2",

        // signature
        "*.signature",
      ],

      censor: "[REDACTED]",
    },

    timestamp: () => `,"time":"${thaiIsoTime()}"`,
  },
  transport,
);

function rotateIfNeeded() {
  const newFile = getLogFileName();

  if (newFile !== currentFile) {
    transport.end();

    currentFile = newFile;

    transport = pino.destination({
      dest: path.join(logDir, currentFile),
      sync: false,
    });

    logger[pino.symbols.streamSym] = transport;
  }
}

const wrappedLogger = new Proxy(logger, {
  get(target, prop) {
    if (typeof target[prop] === "function") {
      return (...args) => {
        rotateIfNeeded();
        return target[prop](...args);
      };
    }

    return target[prop];
  },
});

// The pino destination is async (sync: false), so lines still buffered when the process dies are lost.
// Use this only right before a crash: it appends one line synchronously, in the same JSON shape.
function logFatalSync(obj, msg) {
  try {
    const line = JSON.stringify({ level: 60, time: thaiIsoTime(), ...obj, msg });
    fs.appendFileSync(path.join(logDir, getLogFileName()), line + "\n");
  } catch {
    // never throw from a crash handler
  }
}

module.exports = {
  logger: wrappedLogger,
  logFatalSync,
};
