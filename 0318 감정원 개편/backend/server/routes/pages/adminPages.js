const path = require("path");

const { isAdminUser } = require("../../utils/adminAuth");
const {
  canAccessAdminMenu,
  isSuperAdminUser,
  parseAllowedMenus,
} = require("../../utils/adminAccess");

function registerAdminPages(app, { mainPagesPath }) {
  // 메인 서비스 관리자 페이지
  const ADMIN_MENU_PATH_BY_KEY = {
    dashboard: "/admin",
    "live-bids": "/admin/live-bids",
    "direct-bids": "/admin/direct-bids",
    "instant-purchases": "/admin/instant-purchases",
    "all-bids": "/admin/all-bids",
    "bid-results": "/admin/bid-results",
    transactions: "/admin/transactions",
    invoices: "/admin/invoices",
    users: "/admin/users",
    "recommend-filters": "/admin/recommend-filters",
    settings: "/admin/settings",
    wms: "/admin/wms",
    "repair-management": "/admin/repair-management",
    "activity-logs": "/admin/activity-logs",
    shipping: "/admin/shipping",
  };

  function getFirstAllowedAdminPath(user) {
    if (!isAdminUser(user)) return "/signinPage";
    if (isSuperAdminUser(user)) return "/admin";

    const allowedMenus = parseAllowedMenus(user.allowed_menus);
    for (const key of Object.keys(ADMIN_MENU_PATH_BY_KEY)) {
      if (allowedMenus.includes(key)) return ADMIN_MENU_PATH_BY_KEY[key];
    }
    return "/signinPage";
  }

  function sendAdminPage(pageFile, menuKey) {
    return (req, res) => {
      const user = req.session.user;
      if (!isAdminUser(user)) return res.redirect("/signinPage");
      if (menuKey === "__superadmin__" && !isSuperAdminUser(user)) {
        return res.redirect(getFirstAllowedAdminPath(user));
      }
      if (!canAccessAdminMenu(user, menuKey)) {
        return res.redirect(getFirstAllowedAdminPath(user));
      }
      return res.sendFile(path.join(mainPagesPath, "admin", pageFile));
    };
  }

  app.get("/admin", sendAdminPage("index.html", "dashboard"));
  app.get("/admin/live-bids", sendAdminPage("live-bids.html", "live-bids"));
  app.get(
    "/admin/direct-bids",
    sendAdminPage("direct-bids.html", "direct-bids"),
  );
  app.get(
    "/admin/instant-purchases",
    sendAdminPage("instant-purchases.html", "instant-purchases"),
  );
  app.get("/admin/all-bids", sendAdminPage("all-bids.html", "all-bids"));
  app.get(
    "/admin/bid-results",
    sendAdminPage("bid-results.html", "bid-results"),
  );
  app.get(
    "/admin/transactions",
    sendAdminPage("transactions.html", "transactions"),
  );
  app.get("/admin/invoices", sendAdminPage("invoices.html", "invoices"));
  app.get(
    "/admin/recommend-filters",
    sendAdminPage("recommend-filters.html", "recommend-filters"),
  );
  app.get("/admin/settings", sendAdminPage("settings.html", "settings"));
  app.get("/admin/users", sendAdminPage("users.html", "users"));
  app.get("/admin/wms", sendAdminPage("wms.html", "wms"));
  app.get(
    "/admin/repair-management",
    sendAdminPage("repair-management.html", "repair-management"),
  );
  app.get(
    "/admin/activity-logs",
    sendAdminPage("activity-logs.html", "activity-logs"),
  );
  app.get("/admin/shipping", sendAdminPage("shipping.html", "shipping"));
  app.get(
    "/admin/admin-permissions",
    sendAdminPage("admin-permissions.html", "__superadmin__"),
  );
}

module.exports = {
  registerAdminPages,
};
