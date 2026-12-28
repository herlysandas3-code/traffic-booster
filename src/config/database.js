const mysql = require("mysql2/promise");
const env = require("./env");

const pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
  waitForConnections: true,
  connectionLimit: 5,
  queueLimit: 20,
  charset: "utf8mb4",
  timezone: "Z"
});

// Keep session time zone aligned with UTC so DATETIME comparisons are stable.
// This uses an offset, so MySQL time-zone tables are not required.
pool.pool.on("connection", (connection) => {
  connection.query("SET time_zone = '+00:00'");
});

module.exports = pool;
