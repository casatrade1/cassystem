const express = require("express");
const router = express.Router();

const { pool, isAdmin, createOrUpdateSettlement } = require("./shared");
const { fixSettlementMismatch } = require("../../../services/bidResults/fixSettlementMismatch");

/**
 * POST /api/bid-results/debug/fix-settlement-mismatch
 * Settlement 불일치 수정 (누락된 정산만 생성, 기존 환율 최대한 활용)
 */
router.post("/debug/fix-settlement-mismatch", isAdmin, async (req, res) => {
  try {
    const results = await fixSettlementMismatch({ pool, createOrUpdateSettlement });

    res.json({
      success: true,
      summary: {
        created_count: results.created.length,
        deleted_count: results.deleted.length,
        skipped_count: results.skipped.length,
        error_count: results.errors.length,
      },
      details: results,
    });
  } catch (err) {
    console.error("Error fixing settlement mismatch:", err);
    res.status(500).json({ message: "Error fixing settlement mismatch" });
  }
});

module.exports = router;
