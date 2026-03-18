const { pool } = require("../../utils/DB");
const popbillService = require("../../utils/popbill");
const { isAdminUser } = require("../../utils/adminAuth");

// 관리자 체크 미들웨어
const isAdmin = (req, res, next) => {
  if (isAdminUser(req.session?.user)) {
    next();
  } else {
    res.status(403).json({ message: "Access denied. Admin only." });
  }
};

module.exports = { pool, popbillService, isAdmin };

