require("./src/config/env");

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const cookieParser = require("cookie-parser");
const express = require("express");
const helmet = require("helmet");

const env = require("./src/config/env");
const pool = require("./src/config/database");
const logger = require("./src/utils/logger");
const { asyncHandler } = require("./src/utils/response");
const { apiLimiter } = require("./src/middleware/rate-limit");
const { optionalAuth } = require("./src/middleware/auth");
const {
  notFoundHandler,
  errorHandler
} = require("./src/middleware/error-handler");

const healthRoutes = require("./src/routes/health.routes");
const authRoutes = require("./src/routes/auth.routes");
const sitesRoutes = require("./src/routes/sites.routes");
const integrationsRoutes = require("./src/routes/integrations.routes");
const googleRoutes = require("./src/routes/google.routes");
const analyticsRoutes = require("./src/routes/analytics.routes");
const researchRoutes = require("./src/routes/research.routes");
const contentRoutes = require("./src/routes/content.routes");
const socialRoutes = require("./src/routes/social.routes");
const jobsRoutes = require("./src/routes/jobs.routes");
const overviewRoutes = require("./src/routes/overview.routes");

const app = express();

app.disable("x-powered-by");
// cPanel and most hosting proxies add one forwarding hop.
app.set("trust proxy", 1);

app.use(
  helmet({
    // Next.js static export uses inline hydration scripts. CSP can be added
    // after the final dashboard domain and script policy are fixed.
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  })
);
app.use(cookieParser());
app.use(express.json({ limit: "100kb" }));

app.use((req, res, next) => {
  req.id = crypto.randomUUID();
  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs =
      Number(process.hrtime.bigint() - startedAt) / 1e6;
    // Log only the path. OAuth callback queries contain a code and state.
    logger.info(
      {
        requestId: req.id,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10
      },
      "http_request"
    );
  });

  next();
});

app.use("/api/health", healthRoutes);

app.use("/api", apiLimiter, optionalAuth);
app.use("/api/auth", authRoutes);
app.use("/api/sites", sitesRoutes);
app.use("/api/integrations", integrationsRoutes);
app.use("/api/integrations", googleRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/research", researchRoutes);
app.use("/api/content", contentRoutes);
app.use("/api/social", socialRoutes);
app.use("/api/jobs", jobsRoutes);
app.use("/api/overview", overviewRoutes);
app.use("/api", notFoundHandler);

const dashboardPath = path.join(__dirname, "apps/dashboard/out");
const dashboardBuilt = fs.existsSync(path.join(dashboardPath, "index.html"));

if (dashboardBuilt) {
  app.use(express.static(dashboardPath, { extensions: ["html"] }));
}

app.use(
  asyncHandler(async (req, res) => {
    if (!dashboardBuilt) {
      return res.status(503).type("text/plain").send(
        "Traffic Booster dashboard is not built yet. Run: npm run build:dashboard"
      );
    }
    return res.status(404).type("text/plain").send("Page not found.");
  })
);

app.use(errorHandler);

if (require.main === module) {
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(
      { host: env.HOST, port: env.PORT },
      "Traffic Booster server started"
    );
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, "Shutting down Traffic Booster server");
    server.close(async () => {
      try {
        await pool.end();
      } catch (error) {
        logger.error({ err: error }, "Error while closing database pool");
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

module.exports = app;
