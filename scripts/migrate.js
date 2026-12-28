/* Applies pending SQL migrations in filename order. Safe to run again. */
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const env = require("../src/config/env");

async function migrate() {
  const migrationsDir = path.join(__dirname, "../src/database/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  const connection = await mysql.createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL,
    charset: "utf8mb4",
    timezone: "Z",
    multipleStatements: true
  });

  try {
    await connection.query("SET time_zone = '+00:00'");
    await connection.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [rows] = await connection.query(
      "SELECT name FROM schema_migrations"
    );
    const applied = new Set(rows.map((row) => row.name));
    let appliedCount = 0;

    for (const file of files) {
      if (applied.has(file)) {
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      console.log(`Applying ${file} ...`);
      await connection.query(sql);
      await connection.query(
        "INSERT INTO schema_migrations (name) VALUES (?)",
        [file]
      );
      appliedCount += 1;
      console.log(`Applied ${file}`);
    }

    console.log(
      appliedCount === 0
        ? "Database is up to date. No migrations applied."
        : `Migration complete. ${appliedCount} file(s) applied.`
    );
  } finally {
    await connection.end();
  }
}

migrate().catch((error) => {
  console.error(`Migration failed: ${error.message}`);
  process.exit(1);
});
