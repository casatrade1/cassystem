const express = require("express");
const router = express.Router();

const { pool, isAdmin, ensureTables } = require("./shared");

router.get("/auction-completed", isAdmin, async (req, res) => {
  const { scheduledDate, aucNum } = req.query || {};
  if (!scheduledDate) {
    return res
      .status(400)
      .json({ ok: false, message: "scheduledDate(YYYY-MM-DD) is required" });
  }

  try {
    await ensureTables();

    const params = [scheduledDate];
    const aucCondition = aucNum ? "AND i.auc_num = ?" : "";
    if (aucNum) params.push(String(aucNum));

    const [liveRows] = await pool.query(
      `
      SELECT
        'live' AS bid_type,
        l.id AS bid_id,
        l.item_id,
        l.status,
        l.winning_price,
        i.auc_num,
        i.original_title,
        i.brand,
        i.category,
        COALESCE(i.original_scheduled_date, i.scheduled_date) AS scheduled_at,
        u.company_name,
        w.id AS wms_item_id,
        w.internal_barcode
      FROM live_bids l
      JOIN crawled_items i ON l.item_id = i.item_id
      LEFT JOIN users u ON l.user_id = u.id
      LEFT JOIN wms_items w
        ON w.source_bid_type = 'live' AND w.source_bid_id = l.id
      WHERE DATE(COALESCE(i.original_scheduled_date, i.scheduled_date)) = ?
        ${aucCondition}
        AND l.status = 'completed'
      ORDER BY i.auc_num ASC, i.original_scheduled_date ASC, l.id ASC
      `,
      params,
    );

    const [directRows] = await pool.query(
      `
      SELECT
        'direct' AS bid_type,
        d.id AS bid_id,
        d.item_id,
        d.status,
        d.winning_price,
        i.auc_num,
        i.original_title,
        i.brand,
        i.category,
        COALESCE(i.original_scheduled_date, i.scheduled_date) AS scheduled_at,
        u.company_name,
        w.id AS wms_item_id,
        w.internal_barcode
      FROM direct_bids d
      JOIN crawled_items i ON d.item_id = i.item_id
      LEFT JOIN users u ON d.user_id = u.id
      LEFT JOIN wms_items w
        ON w.source_bid_type = 'direct' AND w.source_bid_id = d.id
      WHERE DATE(COALESCE(i.original_scheduled_date, i.scheduled_date)) = ?
        ${aucCondition}
        AND d.status = 'completed'
      ORDER BY i.auc_num ASC, i.original_scheduled_date ASC, d.id ASC
      `,
      params,
    );

    const rows = [...liveRows, ...directRows];
    res.json({ ok: true, items: rows });
  } catch (error) {
    console.error("WMS auction-completed error:", error);
    res.status(500).json({ ok: false, message: error.message });
  }
});

module.exports = router;

