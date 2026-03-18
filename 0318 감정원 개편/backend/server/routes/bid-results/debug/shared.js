const { pool } = require("../../../utils/DB");
const { createOrUpdateSettlement } = require("../../../utils/settlement");
const { isAdminUser } = require("../../../utils/adminAuth");

const isAdmin = (req, res, next) => {
  if (isAdminUser(req.session?.user)) {
    next();
  } else {
    res.status(403).json({ message: "Access denied. Admin only." });
  }
};

module.exports = {
  pool,
  createOrUpdateSettlement,
  isAdmin,
};

