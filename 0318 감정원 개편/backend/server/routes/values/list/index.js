const express = require("express");

const { listValuesItems } = require("../../../services/values/listValuesItems");
const { pool, esManager, processItem, getPLimit } = require("../shared");

const router = express.Router();

// ===== 메인 데이터 조회 라우터 =====
router.get("/", async (req, res) => {
  try {
    const result = await listValuesItems({
      pool,
      esManager,
      processItem,
      getPLimit,
      query: req.query,
    });

    res.json(result);
  } catch (error) {
    console.error("Error fetching data from database:", error);
    res.status(500).json({ message: "Error fetching data" });
  }
});

module.exports = router;
