// server.js
require("dotenv").config();
const http = require("http");
const path = require("path");
const { pool, sessionPool } = require("./utils/DB");
const { adminActivityLogger } = require("./utils/adminActivityLogger");
const { startStartupJobs } = require("./jobs/startup");
const {
  sendDiscordErrorAlert,
  sendDiscordDeployAlert,
} = require("./utils/discordNotifier");
const {
  logger,
  withRequestContext,
  requestLoggerMiddleware,
  installConsoleBridge,
  installProcessErrorHandlers,
} = require("./utils/logger");

const { createApp } = require("./app/createApp");
const { createSessionMiddleware } = require("./middleware/session");

const { registerApiRoutes, initializeSocket } = require("./routes/api");
const { registerPageRoutes } = require("./routes/pages");
const { startMetricsJobs } = require("./jobs/metrics");
const { registerSwagger } = require("./docs/swagger");

// utils
const metricsModule = require("./utils/metrics");

// init
installConsoleBridge();
installProcessErrorHandlers();

const app = createApp();
const server = http.createServer(app);
global.io = initializeSocket(server);

const projectRoot = path.join(__dirname, "..");

const sessionMiddleware = createSessionMiddleware({ sessionPool });
app.use(sessionMiddleware);
app.use(withRequestContext);
app.use(adminActivityLogger);
app.use(requestLoggerMiddleware);

app.use(metricsModule.metricsMiddleware);

registerApiRoutes(app);
registerSwagger(app, { port: process.env.PORT || 3000 });
registerPageRoutes(app, { projectRoot, pool });

startMetricsJobs();
const PORT = process.env.PORT || 3000;

// 서버는 즉시 시작하고, ES 초기화는 백그라운드에서 진행한다.
server.listen(PORT, "0.0.0.0", () => {
  logger.info(`HTTP server started on port ${PORT}`);
  void sendDiscordDeployAlert({
    title: "Server Started",
    message: `Casa server boot completed on port ${PORT}`,
    metadata: {
      port: PORT,
      env: process.env.NODE_ENV || "development",
    },
  });

  try {
    startStartupJobs({ port: PORT });
  } catch (error) {
    const message = error?.stack || error?.message || String(error);
    logger.error("Failed to start startup jobs", { error: message });
    void sendDiscordErrorAlert({
      title: "Startup Jobs Failed",
      message,
      level: "error",
      metadata: { port: PORT },
    });
  }
});
