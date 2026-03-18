const express = require("express");
const path = require("path");

const sitemapRoutes = require("./sitemap");
const { registerFaviconRoute } = require("./pages/favicon");
const { registerStaticAssets } = require("./pages/staticAssets");
const { registerDomainPrefixMiddleware } = require("./pages/domainPrefix");
const { registerCommonFiles } = require("./pages/commonFiles");
const { registerDebugRoutes } = require("./pages/debug");
const { registerMainPages } = require("./pages/mainPages");
const { registerAdminPages } = require("./pages/adminPages");
const { registerApprPages } = require("./pages/apprPages");
const { registerPageErrorHandler } = require("./pages/errorHandler");

function registerPageRoutes(app, { projectRoot, pool }) {
  // --- 정적 파일 및 HTML 페이지 서빙 ---
  const publicPath = path.join(projectRoot, "public");
  const mainPagesPath = path.join(projectRoot, "pages");
  const apprPagesPath = path.join(projectRoot, "pages", "appr");

  registerFaviconRoute(app, { projectRoot });
  registerStaticAssets(app, { publicPath });
  registerDomainPrefixMiddleware(app);

  app.use(sitemapRoutes);

  registerCommonFiles(app, { projectRoot });
  registerDebugRoutes(app, { pool });
  registerMainPages(app, { mainPagesPath });
  registerAdminPages(app, { mainPagesPath });
  registerApprPages(app, { apprPagesPath, pool });
  registerPageErrorHandler(app);
}

module.exports = {
  registerPageRoutes,
};
