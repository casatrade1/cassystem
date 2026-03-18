const { isAdminUser } = require("../../utils/adminAuth");

const isAdmin = (req, res, next) => {
  if (isAdminUser(req.session?.user)) {
    next();
  } else {
    res.status(403).json({ message: "Access denied. Admin only." });
  }
};

const SHIPPING_STATUSES = new Set([
  "pending",
  "completed",
  "domestic_arrived",
  "processing",
  "shipped",
]);

module.exports = { isAdmin, SHIPPING_STATUSES };

