const { logger } = require("../../utils/logger");
const { sendDiscordErrorAlert } = require("../../utils/discordNotifier");

function registerPageErrorHandler(app) {
  // 최하단 에러 핸들링 미들웨어
  app.use((err, req, res, next) => {
    const errorMessage = err?.stack || err?.message || String(err);
    logger.error("Unhandled Express Error", {
      error_stack: errorMessage,
      method: req.method,
      url: req.originalUrl || req.url,
      ip: req.ip,
    });
    void sendDiscordErrorAlert({
      title: "Unhandled Express Error",
      message: errorMessage,
      level: "error",
      metadata: {
        method: req.method,
        url: req.originalUrl || req.url,
      },
    });

    if (!res.headersSent) {
      res.status(500).json({ message: "서버 내부 오류가 발생했습니다." });
    }
  });
}

module.exports = {
  registerPageErrorHandler,
};
