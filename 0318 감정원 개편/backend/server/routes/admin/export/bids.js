const express = require("express");
const router = express.Router();

const {
  pool,
  isAdmin,
  createWorkbook,
  streamWorkbookToResponse,
  formatDateForExcel,
  formatNumberForExcel,
  calculateTotalPrice,
  getExchangeRate,
  getStatusText,
} = require("./shared");
const { buildBidsExport } = require("../../../services/admin/export/buildBidsExport");

/**
 * GET /api/admin/export/bids
 * 입찰 항목 엑셀 내보내기 (현장 + 직접 통합)
 */
router.get("/export/bids", isAdmin, async (req, res) => {
  // 타임아웃 설정: 5분 (대용량 데이터 처리를 위해)
  req.setTimeout(300000);
  res.setTimeout(300000);

  try {
    console.log("입찰 항목 엑셀 내보내기 시작:", req.query);
    const { workbook, filename } = await buildBidsExport({
      query: req.query,
      pool,
      createWorkbook,
      formatDateForExcel,
      formatNumberForExcel,
      calculateTotalPrice,
      getExchangeRate,
      getStatusText,
    });

    // 응답 스트림
    await streamWorkbookToResponse(workbook, res, filename);

    console.log(`입찰 항목 엑셀 내보내기 완료: ${filename}`);
  } catch (error) {
    console.error("입찰 항목 엑셀 내보내기 오류:", error);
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
