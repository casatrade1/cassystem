const { pool } = require("../../../utils/DB");
const { requireAdmin } = require("../../../utils/adminAuth");
const {
  createWorkbook,
  streamWorkbookToResponse,
  formatDateForExcel,
  formatNumberForExcel,
} = require("../../../utils/excel");
const { calculateTotalPrice } = require("../../../utils/calculate-fee");
const { getExchangeRate } = require("../../../utils/exchange-rate");

const isAdmin = requireAdmin;

function getStatusText(status, type) {
  if (type === "live") {
    const statusMap = {
      first: "1차 입찰",
      second: "2차 제안",
      final: "최종 입찰",
      completed: "완료",
      cancelled: "낙찰 실패",
    };
    return statusMap[status] || status;
  } else {
    const statusMap = {
      active: "활성",
      completed: "완료",
      cancelled: "낙찰 실패",
    };
    return statusMap[status] || status;
  }
}

function getPaymentStatusText(status) {
  const statusMap = {
    unpaid: "결제 필요",
    pending: "입금 확인 중",
    paid: "정산 완료",
  };
  return statusMap[status] || status;
}

module.exports = {
  pool,
  isAdmin,
  createWorkbook,
  streamWorkbookToResponse,
  formatDateForExcel,
  formatNumberForExcel,
  calculateTotalPrice,
  getExchangeRate,
  getStatusText,
  getPaymentStatusText,
};

