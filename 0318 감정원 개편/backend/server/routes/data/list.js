const express = require("express");
const router = express.Router();

const { pool, esManager, processItem, getPLimit } = require("./shared");
const { listDataItems } = require("../../services/data/listItems");

// ===== 메인 데이터 조회 라우터 =====
router.get("/", async (req, res) => {
  const userId = req.session.user?.id;

  try {
    const payload = await listDataItems({
      query: req.query,
      userId,
      pool,
      esManager,
      processItem,
      getPLimit,
    });

    res.json(payload);
  } catch (error) {
    console.error("Error fetching data from database:", error);
    res.status(500).json({ message: "Error fetching data" });
  }
});

module.exports = router;
