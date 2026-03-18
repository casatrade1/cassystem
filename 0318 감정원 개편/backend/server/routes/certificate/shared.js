const { pool } = require("../../utils/DB");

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

async function generateCertificateNumber(conn, brand) {
  const brandInitial = brand ? brand.substring(0, 1).toUpperCase() : "X";
  const year = new Date().getFullYear().toString().slice(-2);
  const prefix = `CAS-${brandInitial}${year}-`;

  const [countResult] = await conn.query(
    "SELECT COUNT(*) as count FROM certificates WHERE certificate_number LIKE ?",
    [`${prefix}%`],
  );
  const nextSerial = (countResult[0].count + 1).toString().padStart(4, "0");
  return `${prefix}${nextSerial}`;
}

module.exports = {
  pool,
  isAuthenticated,
  generateCertificateNumber,
};

