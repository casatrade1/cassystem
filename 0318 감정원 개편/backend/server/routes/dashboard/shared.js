const { pool } = require("../../utils/DB");
const { isAdminUser } = require("../../utils/adminAuth");

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function getNextKstMidnightTimestamp(baseTs = Date.now()) {
  const kstNow = new Date(baseTs + KST_OFFSET_MS);
  const y = kstNow.getUTCFullYear();
  const m = kstNow.getUTCMonth();
  const d = kstNow.getUTCDate();
  return Date.UTC(y, m, d + 1, 0, 0, 0) - KST_OFFSET_MS;
}

// 관리자 권한 확인 미들웨어
const isAdmin = (req, res, next) => {
  if (isAdminUser(req.session?.user)) {
    next();
  } else {
    res.status(403).json({ message: "Access denied. Admin only." });
  }
};

module.exports = { pool, isAdmin, KST_OFFSET_MS, getNextKstMidnightTimestamp };

