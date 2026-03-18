const { pool, ensureRepairTables } = require("../db");

async function listCases(req, res) {
  const conn = await pool.getConnection();
  try {
    const selectSql = `
      SELECT
        rc.id,
        rc.item_id,
        rc.case_state,
        rc.repair_requested,
        rc.decision_type,
        rc.vendor_name,
        rc.note,
        rc.repair_note,
        rc.repair_images,
        rc.repair_amount,
        rc.repair_eta,
        rc.proposal_text,
        rc.internal_note,
        rc.proposed_at,
        rc.accepted_at,
        rc.rejected_at,
        rc.completed_at,
        rc.external_sent_at,
        rc.external_synced_at,
        rc.internal_sent_at,
        rc.internal_synced_at,
        rc.updated_by,
        rc.updated_at,
        COALESCE(i.source_item_id, d.item_id, l.item_id) AS source_item_id,
        ci.auc_num AS auc_num,
        COALESCE(NULLIF(i.internal_barcode, ''), NULLIF(i.external_barcode, '')) AS internal_barcode,
        COALESCE(u.company_name, i.member_name) AS member_name,
        i.current_location_code,
        i.current_status,
        COALESCE(ci.original_title, ci.title) AS product_title,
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
        ci.brand,
        ci.category,
        ci.rank,
        ci.accessory_code,
        ci.additional_info,
        rv.sheet_url AS vendor_sheet_url
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
      LEFT JOIN direct_bids d
        ON i.source_bid_type = 'direct'
       AND i.source_bid_id = d.id
      LEFT JOIN live_bids l
        ON i.source_bid_type = 'live'
       AND i.source_bid_id = l.id
      LEFT JOIN users u
        ON u.id = COALESCE(d.user_id, l.user_id)
      LEFT JOIN crawled_items ci
        ON ci.item_id = COALESCE(
          NULLIF(i.source_item_id, '') COLLATE utf8mb4_unicode_ci,
          CONVERT(d.item_id USING utf8mb4),
          CONVERT(l.item_id USING utf8mb4)
        )
      LEFT JOIN wms_repair_vendors rv
        ON rv.name = rc.vendor_name
      ORDER BY scheduled_at ASC, rc.updated_at ASC, rc.id ASC
      LIMIT 1000
    `;

    let rows;
    try {
      const [queryRows] = await conn.query(selectSql);
      rows = queryRows;
    } catch (error) {
      if (error?.code !== "ER_BAD_FIELD_ERROR") throw error;
      await ensureRepairTables(conn);
      const [queryRows] = await conn.query(selectSql);
      rows = queryRows;
    }

    res.json({ ok: true, cases: rows });
  } catch (error) {
    console.error("repair cases error:", error);
    res.status(500).json({ ok: false, message: "수선제안 목록 조회 실패" });
  } finally {
    conn.release();
  }
}

async function exportCsv(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);

    const [rows] = await conn.query(
      `
      SELECT
        rc.id,
        rc.item_id,
        i.internal_barcode,
        i.member_name,
        COALESCE(ci.original_title, ci.title) AS product_title,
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
        rc.completed_at,
        rc.external_sent_at,
        rc.external_synced_at,
        rc.internal_sent_at,
        rc.internal_synced_at,
        rc.updated_by,
        rc.updated_at
      FROM wms_repair_cases rc
      INNER JOIN wms_items i
        ON i.id = rc.item_id
      LEFT JOIN crawled_items ci
        ON BINARY ci.item_id = BINARY i.source_item_id
      ORDER BY rc.updated_at DESC
      LIMIT 5000
      `,
    );

    const headers = [
      "case_id",
      "item_id",
      "internal_barcode",
      "member_name",
      "product_title",
      "case_state",
      "decision_type",
      "vendor_name",
      "repair_note",
      "repair_amount",
      "repair_eta",
      "proposal_text",
      "proposed_at",
      "accepted_at",
      "rejected_at",
      "completed_at",
      "external_sent_at",
      "external_synced_at",
      "internal_sent_at",
      "internal_synced_at",
      "updated_by",
      "updated_at",
    ];

    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [headers.join(",")];
    for (const row of rows) {
      lines.push(headers.map((key) => esc(row[key])).join(","));
    }

    const csv = `\uFEFF${lines.join("\n")}`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=repair_cases_${Date.now()}.csv`,
    );
    res.send(csv);
  } catch (error) {
    console.error("repair export error:", error);
    res.status(500).json({ ok: false, message: "CSV 내보내기 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  listCases,
  exportCsv,
};
