const express = require("express");
const router = express.Router();

const {
  pool,
  isAdmin,
  createWorkbook,
  streamWorkbookToResponse,
  formatNumberForExcel,
  calculateTotalPrice,
  getExchangeRate,
  getPaymentStatusText,
} = require("./shared");
const { buildBidResultsExport } = require("../../../services/admin/export/buildBidResultsExport");

/**
 * GET /api/admin/export/bid-results
 * 입찰 결과(정산) 엑셀 내보내기
 */
router.get("/export/bid-results", isAdmin, async (req, res) => {
  // 타임아웃 설정: 5분 (대용량 데이터 처리를 위해)
  req.setTimeout(300000);
  res.setTimeout(300000);

  try {
    console.log("입찰 결과 엑셀 내보내기 시작:", req.query);
    const { workbook, filename } = await buildBidResultsExport({
      query: req.query,
      pool,
      createWorkbook,
      formatNumberForExcel,
      calculateTotalPrice,
      getExchangeRate,
      getPaymentStatusText,
    });

    // 응답 스트림
    await streamWorkbookToResponse(workbook, res, filename);

    console.log(`입찰 결과 엑셀 내보내기 완료: ${filename}`);
  } catch (error) {
    console.error("입찰 결과 엑셀 내보내기 오류:", error);
    console.error("오류 스택:", error.stack);
    console.error("요청 파라미터:", req.query);
    if (!res.headersSent) {
      res.status(500).json({
        message: "엑셀 내보내기 중 오류가 발생했습니다.",
        error:
          process.env.NODE_ENV === "development" ? error.message : undefined,
      });
    }
  }
});

module.exports = router;
