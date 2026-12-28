const pino = require("pino");
const env = require("../config/env");

const logger = pino({
  level: env.LOG_LEVEL,
  base: {
    service: "traffic-booster",
    environment: env.NODE_ENV
  },
  redact: {
    paths: [
      "req.headers.cookie",
      "req.headers.authorization",
      "res.headers['set-cookie']",
      "password",
      "token",
      "refresh_token",
      "access_token"
    ],
    censor: "[REDACTED]"
  }
});

module.exports = logger;
