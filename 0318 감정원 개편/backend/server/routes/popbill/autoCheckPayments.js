const { pool, popbillService } = require("./shared");
const {
  autoCheckPayments: autoCheckPaymentsService,
} = require("../../services/popbill/autoCheckPayments");

// ===== 공통 자동 확인 함수 =====
async function autoCheckPayments(type) {
  await autoCheckPaymentsService({ pool, popbillService, type });
}

module.exports = { autoCheckPayments };
