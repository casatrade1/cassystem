const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

// 완료됨 기준 국내도착 미반영 상세 아이템 조회
router.get("/pending-domestic-items", isAdmin, async (req, res) => {
  const connection = await pool.getConnection();
  try {
    const completedDate = String(req.query?.date || "").trim();
    const aucNumRaw = String(req.query?.aucNum || "").trim();

    if (!completedDate) {
      return res
        .status(400)
        .json({ message: "date(YYYY-MM-DD) 파라미터가 필요합니다." });
    }

    const where = ["DATE(z.completed_at) = DATE(?)"];
    const params = [completedDate];

    if (aucNumRaw && aucNumRaw !== "-" && aucNumRaw.toLowerCase() !== "null") {
      where.push("CAST(z.auc_num AS CHAR) = ?");
      params.push(aucNumRaw);
    }

    const [rows] = await connection.query(
      `
      SELECT
        z.bid_type AS bidType,
        z.bid_id AS bidId,
        z.item_id AS itemId,
        z.auc_num AS aucNum,
        z.completed_at AS completedAt,
        COALESCE(ci.original_title, ci.title) AS productTitle,
        COALESCE(u.company_name, '-') AS companyName,
        COALESCE(
          NULLIF(TRIM(wi.internal_barcode), ''),
          NULLIF(TRIM(wi.external_barcode), ''),
          '-'
        ) AS internalBarcode
      FROM (
        SELECT
          'live' AS bid_type,
          l.id AS bid_id,
          l.item_id,
          l.user_id,
          i.auc_num,
          COALESCE(l.completed_at, l.updated_at, l.created_at) AS completed_at
        FROM live_bids l
        LEFT JOIN crawled_items i
          ON CONVERT(i.item_id USING utf8mb4) = CONVERT(l.item_id USING utf8mb4)
        WHERE l.status = 'completed'
          AND l.shipping_status = 'completed'
        UNION ALL
        SELECT
          'direct' AS bid_type,
          d.id AS bid_id,
          d.item_id,
          d.user_id,
          i.auc_num,
          COALESCE(d.completed_at, d.updated_at, d.created_at) AS completed_at
        FROM direct_bids d
        LEFT JOIN crawled_items i
          ON CONVERT(i.item_id USING utf8mb4) = CONVERT(d.item_id USING utf8mb4)
        WHERE d.status = 'completed'
          AND d.shipping_status = 'completed'
      ) z
      LEFT JOIN users u
        ON u.id = z.user_id
      LEFT JOIN crawled_items ci
        ON CONVERT(ci.item_id USING utf8mb4) = CONVERT(z.item_id USING utf8mb4)
      LEFT JOIN wms_items wi
        ON (
          (wi.source_bid_type = z.bid_type AND wi.source_bid_id = z.bid_id)
          OR CONVERT(wi.source_item_id USING utf8mb4) = CONVERT(z.item_id USING utf8mb4)
        )
      WHERE ${where.join(" AND ")}
      ORDER BY z.completed_at DESC, z.bid_type ASC, z.bid_id DESC
      LIMIT 500
      `,
      params,
    );

    res.status(200).json({
      items: rows || [],
      summary: {
        date: completedDate,
        aucNum: aucNumRaw || "-",
        total: Number(rows?.length || 0),
      },
    });
  } catch (err) {
    console.error("Error fetching pending domestic detail items:", err);
    res.status(500).json({ message: "상세 목록 조회 중 오류가 발생했습니다." });
  } finally {
    connection.release();
  }
});

module.exports = router;

