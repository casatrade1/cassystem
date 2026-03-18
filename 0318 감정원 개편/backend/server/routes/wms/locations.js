const express = require("express");
const router = express.Router();

const { pool, isAdmin, ensureTables } = require("./shared");

router.get("/locations", isAdmin, async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await pool.query(
      `
      SELECT code, name, sort_order
      FROM wms_locations
      WHERE is_active = 1
        AND code <> 'INBOUND_ZONE'
      ORDER BY sort_order ASC
      `,
    );
    res.json({ ok: true, locations: rows });
  } catch (error) {
    console.error("WMS locations error:", error);
    res.status(500).json({ ok: false, message: error.message });
  }
});

module.exports = router;

