const { requireAdmin } = require("../../../utils/adminAuth");

function isAdmin(req, res, next) {
  return requireAdmin(req, res, next);
}

module.exports = {
  isAdmin,
};

