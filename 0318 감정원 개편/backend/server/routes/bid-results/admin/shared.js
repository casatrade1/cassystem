const { pool } = require("../../../utils/DB");
const { createAppraisalFromAuction } = require("../../../utils/appr");
const {
  createOrUpdateSettlement,
  adjustDepositBalance,
} = require("../../../utils/settlement");
const { calculateTotalPrice, calculateFee } = require("../../../utils/calculate-fee");
const { getExchangeRate } = require("../../../utils/exchange-rate");
const {
  deductDeposit,
  refundDeposit,
  deductLimit,
  refundLimit,
} = require("../../../utils/deposit");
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
  createAppraisalFromAuction,
  createOrUpdateSettlement,
  adjustDepositBalance,
  calculateTotalPrice,
  calculateFee,
  getExchangeRate,
  deductDeposit,
  refundDeposit,
  deductLimit,
  refundLimit,
  isAdminUser,
  isAdmin,
};
