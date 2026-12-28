/*
 * Creates an administrator, or resets the password of an existing one.
 *
 * Usage:
 *   ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="a-long-password" npm run admin:create
 *   npm run admin:create -- you@example.com "a-long-password"
 */
const { z } = require("zod");
const pool = require("../src/config/database");
const { hashPassword } = require("../src/services/password.service");

const schema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters.")
    .max(200, "Password must be at most 200 characters.")
});

async function main() {
  const email = process.env.ADMIN_EMAIL || process.argv[2] || "";
  const password = process.env.ADMIN_PASSWORD || process.argv[3] || "";

  if (!email || !password) {
    console.error("Admin email and password are required.");
    console.error(
      'Usage: ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="a-long-password" npm run admin:create'
    );
    process.exitCode = 1;
    return;
  }

  const input = schema.parse({ email, password });
  const passwordHash = await hashPassword(input.password);

  await pool.query(
    `INSERT INTO users (email, password_hash, role, is_active)
     VALUES (?, ?, 'admin', 1)
     ON DUPLICATE KEY UPDATE
       password_hash = VALUES(password_hash),
       role = 'admin',
       is_active = 1`,
    [input.email, passwordHash]
  );

  console.log(`Administrator ready: ${input.email}`);
  console.log("Existing sessions for this user are not removed automatically.");
}

main()
  .catch((error) => {
    if (error && error.issues) {
      console.error(error.issues.map((issue) => issue.message).join(" "));
    } else {
      console.error(`Could not create administrator: ${error.message}`);
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
