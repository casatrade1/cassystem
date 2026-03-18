const express = require("express");
const router = express.Router();

const { isAdmin, ensureTables } = require("./shared");

router.post("/init", isAdmin, async (req, res) => {
  try {
    await ensureTables();
    res.json({ ok: true, message: "WMS tables initialized" });
  } catch (error) {
    console.error("WMS init error:", error);
    res.status(500).json({ ok: false, message: error.message });
  }
});

module.exports = router;

