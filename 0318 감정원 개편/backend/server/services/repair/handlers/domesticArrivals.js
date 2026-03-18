const { pool, ensureRepairTables } = require("../db");
const { reconcileDoneCasesToRepairDoneZone } = require("../reconcileDoneZone");
const { backfillCompletedWmsItemsByBidStatus } = require("../../../utils/wms-bid-sync");

async function hideInvalidDomesticArrivals(conn) {
  // 잘못 스캔되어 생성된 잡음 데이터는 운영 목록에서 제외한다.
  await conn.query(
    `
    UPDATE wms_items i
    LEFT JOIN wms_repair_cases rc
      ON rc.item_id = i.id
    SET i.current_status = 'COMPLETED',
        i.updated_at = NOW()
    WHERE i.current_location_code = 'DOMESTIC_ARRIVAL_ZONE'
      AND i.current_status <> 'COMPLETED'
      AND rc.id IS NULL
      AND (
        NULLIF(TRIM(i.source_item_id), '') IS NULL
        AND (
          i.source_bid_type IS NULL
          OR i.source_bid_type NOT IN ('live', 'direct')
          OR i.source_bid_id IS NULL
        )
      )
      AND (
        COALESCE(
          NULLIF(TRIM(i.internal_barcode), ''),
          NULLIF(TRIM(i.external_barcode), '')
        ) IS NULL
        OR CHAR_LENGTH(
          COALESCE(
            NULLIF(TRIM(i.internal_barcode), ''),
            NULLIF(TRIM(i.external_barcode), '')
          )
        ) < 6
        OR COALESCE(
          NULLIF(TRIM(i.internal_barcode), ''),
          NULLIF(TRIM(i.external_barcode), '')
        ) NOT REGEXP '[0-9]'
      )
    `,
  );

  // WMS를 COMPLETED로 바꾼 것들의 shipping_status도 동기화
  await conn.query(
    `
    UPDATE direct_bids d
    INNER JOIN wms_items wi
      ON wi.source_bid_type = 'direct' AND wi.source_bid_id = d.id
    SET d.shipping_status = 'completed',
        d.updated_at = NOW()
    WHERE d.status = 'completed'
      AND wi.current_status = 'COMPLETED'
      AND d.shipping_status <> 'completed'
    `,
  );

  await conn.query(
    `
    UPDATE live_bids l
    INNER JOIN wms_items wi
      ON wi.source_bid_type = 'live' AND wi.source_bid_id = l.id
    SET l.shipping_status = 'completed',
        l.updated_at = NOW()
    WHERE l.status = 'completed'
      AND wi.current_status = 'COMPLETED'
      AND l.shipping_status <> 'completed'
    `,
  );
}

async function getDomesticArrivals(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    await backfillCompletedWmsItemsByBidStatus(conn);
    await hideInvalidDomesticArrivals(conn);
    await reconcileDoneCasesToRepairDoneZone(conn);

    const q = String(req.query?.q || "").trim();
    const limit = Math.min(Math.max(Number(req.query?.limit) || 300, 50), 1000);

    const where = [
      "i.current_location_code = 'DOMESTIC_ARRIVAL_ZONE'",
      "i.current_status IN ('DOMESTIC_ARRIVED', 'DOMESTIC_ARRIVAL_IN_PROGRESS', 'NEW')",
      "(NULLIF(TRIM(i.internal_barcode), '') IS NOT NULL OR NULLIF(TRIM(i.external_barcode), '') IS NOT NULL)",
      `CHAR_LENGTH(
        COALESCE(
          NULLIF(TRIM(i.internal_barcode), ''),
          NULLIF(TRIM(i.external_barcode), '')
        )
      ) >= 6`,
      `COALESCE(
        NULLIF(TRIM(i.internal_barcode), ''),
        NULLIF(TRIM(i.external_barcode), '')
      ) REGEXP '[0-9]'`,
      "(COALESCE(d.id, l.id) IS NOT NULL OR ci.item_id IS NOT NULL)",
    ];
    const params = [];

    if (q) {
      where.push(
        `(
          i.internal_barcode LIKE ?
          OR i.external_barcode LIKE ?
          OR COALESCE(u.company_name, i.member_name, '') LIKE ?
          OR COALESCE(i.source_item_id, d.item_id, l.item_id, '') LIKE ?
          OR COALESCE(ci.original_title, ci.title, '') LIKE ?
        )`,
      );
      const k = `%${q}%`;
      params.push(k, k, k, k, k);
    }

    params.push(limit);

    const [rows] = await conn.query(
      `
      SELECT
        i.id,
        COALESCE(u.company_name, i.member_name) AS member_name,
        COALESCE(NULLIF(i.internal_barcode, ''), NULLIF(i.external_barcode, '')) AS internal_barcode,
        i.external_barcode,
        COALESCE(
          NULLIF(i.source_bid_type, ''),
          CASE
            WHEN d.id IS NOT NULL THEN 'direct'
            WHEN l.id IS NOT NULL THEN 'live'
            ELSE NULL
          END
        ) AS source_bid_type,
        COALESCE(i.source_bid_id, d.id, l.id) AS source_bid_id,
        COALESCE(i.source_item_id, d.item_id, l.item_id) AS source_item_id,
        ci.auc_num AS auc_num,
        i.auction_lot_no,
        i.current_status,
        i.current_location_code,
        i.created_at,
        i.updated_at,
        COALESCE(
          NULLIF(TRIM(ci.image), ''),
          CASE
            WHEN JSON_VALID(ci.additional_images) THEN
              NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ci.additional_images, '$[0]'))), '')
            ELSE NULL
          END,
          ''
        ) AS product_image,
        COALESCE(ci.original_scheduled_date, ci.scheduled_date, i.source_scheduled_date) AS scheduled_at,
        COALESCE(ci.original_title, ci.title) AS product_title,
        ci.brand,
        ci.category,
        ci.rank,
        ci.accessory_code,
        ci.additional_info,
        rc.id AS repair_case_id,
        rc.case_state,
        rc.decision_type,
        rc.vendor_name,
        rc.repair_note,
        rc.repair_amount,
        rc.repair_eta,
        rc.proposal_text,
        rc.proposed_at,
        rc.accepted_at,
        rc.rejected_at,
        rc.external_sent_at,
        rc.external_synced_at,
        rc.internal_sent_at,
        rc.internal_synced_at,
        rc.updated_at AS repair_updated_at,
        rv.sheet_url AS vendor_sheet_url
      FROM wms_items i
      LEFT JOIN direct_bids d
        ON i.source_bid_type = 'direct'
       AND i.source_bid_id = d.id
      LEFT JOIN live_bids l
        ON i.source_bid_type = 'live'
       AND i.source_bid_id = l.id
      LEFT JOIN wms_repair_cases rc
        ON rc.item_id = i.id
      LEFT JOIN wms_repair_vendors rv
        ON rv.name = rc.vendor_name
      LEFT JOIN users u
        ON u.id = COALESCE(d.user_id, l.user_id)
      LEFT JOIN crawled_items ci
        ON CONVERT(ci.item_id USING utf8mb4) =
           CONVERT(COALESCE(i.source_item_id, d.item_id, l.item_id) USING utf8mb4)
      WHERE ${where.join(" AND ")}
      ORDER BY scheduled_at ASC, i.updated_at ASC, i.id ASC
      LIMIT ?
      `,
      params,
    );

    res.json({ ok: true, items: rows });
  } catch (error) {
    console.error("repair domestic arrivals error:", error);
    res.status(500).json({ ok: false, message: "국내도착 물건 조회 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  getDomesticArrivals,
};

