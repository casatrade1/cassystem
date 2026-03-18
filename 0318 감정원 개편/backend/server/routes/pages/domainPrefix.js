function registerDomainPrefixMiddleware(app) {
  // 메인 서비스 페이지(도메인에 따라 /appr prefix)
  app.use((req, res, next) => {
    const host = req.headers.host;
    if (host === "cassystem.com" || host === "www.cassystem.com") {
      if (
        !req.path.startsWith("/appr") &&
        !req.path.startsWith("/api") &&
        !req.path.startsWith("/sitemap") &&
        !req.path.startsWith("/robots")
      ) {
        req.url = "/appr" + req.url;
      }
    }
    next();
  });
}

module.exports = {
  registerDomainPrefixMiddleware,
};

