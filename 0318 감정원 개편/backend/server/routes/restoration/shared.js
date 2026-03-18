const { pool } = require("../../utils/DB");
const { isAdminUser } = require("../../utils/adminAuth");

const isAuthenticated = (req, res, next) => {
  if (req.session.user) {
    next();
  } else {
    res.status(401).json({
      success: false,
      message: "인증되지 않은 사용자입니다.",
      code: "UNAUTHORIZED",
    });
  }
};

const isAdmin = (req, res, next) => {
  if (isAdminUser(req.session?.user)) {
    next();
  } else {
    res.status(403).json({
      success: false,
      message: "접근 권한이 없습니다.",
      code: "FORBIDDEN",
    });
  }
};

module.exports = {
  pool,
  isAuthenticated,
  isAdmin,
};

