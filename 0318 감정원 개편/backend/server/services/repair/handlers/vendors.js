const repairDb = require("../db");
const repairConstants = require("../constants");
const repairUtils = require("../utils");
const overviewSync = require("../overviewSync");

const { pool, ensureRepairTables } = repairDb;
const { INTERNAL_VENDOR_NAME } = repairConstants;
const { parseGoogleSheetLink } = repairUtils;

async function listVendors(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const [rows] = await conn.query(
      `
      SELECT id, name, sheet_url, sheet_id, sheet_gid
      FROM wms_repair_vendors
      WHERE is_active = 1
      ORDER BY name ASC
      `,
    );
    res.json({ ok: true, vendors: rows });
  } catch (error) {
    console.error("repair vendors error:", error);
    res.status(500).json({ ok: false, message: "외주업체 목록 조회 실패" });
  } finally {
    conn.release();
  }
}

async function createVendor(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const name = String(req.body?.name || "").trim();
    const sheetUrl = String(req.body?.sheetUrl || req.body?.sheet_url || "").trim();
    if (!name) {
      return res.status(400).json({ ok: false, message: "업체명을 입력하세요." });
    }

    const parsed = parseGoogleSheetLink(sheetUrl);
    await conn.query(
      `
      INSERT INTO wms_repair_vendors (name, sheet_url, sheet_id, sheet_gid, is_active)
      VALUES (?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        is_active = 1,
        sheet_url = VALUES(sheet_url),
        sheet_id = VALUES(sheet_id),
        sheet_gid = VALUES(sheet_gid),
        updated_at = NOW()
      `,
      [name, parsed.sheetUrl, parsed.sheetId, parsed.sheetGid],
    );

    res.json({
      ok: true,
      message: "외주업체가 등록되었습니다.",
      vendor: {
        name,
        sheet_url: parsed.sheetUrl,
        sheet_id: parsed.sheetId,
        sheet_gid: parsed.sheetGid,
      },
    });
  } catch (error) {
    console.error("repair vendor create error:", error);
    res.status(500).json({ ok: false, message: "외주업체 등록 실패" });
  } finally {
    conn.release();
  }
}

async function updateVendor(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const vendorId = Number(req.params?.id);
    if (!vendorId) {
      return res.status(400).json({ ok: false, message: "업체 id가 필요합니다." });
    }

    const name = String(req.body?.name || req.body?.vendorName || "").trim();
    const sheetUrl = String(req.body?.sheetUrl || req.body?.sheet_url || "").trim();
    if (!name) {
      return res.status(400).json({ ok: false, message: "업체명을 입력하세요." });
    }

    await conn.beginTransaction();
    const [vendorRows] = await conn.query(
      `
      SELECT id, name
      FROM wms_repair_vendors
      WHERE id = ?
      LIMIT 1
      FOR UPDATE
      `,
      [vendorId],
    );
    const vendor = vendorRows[0];
    if (!vendor) {
      await conn.rollback();
      return res.status(404).json({ ok: false, message: "외주업체를 찾을 수 없습니다." });
    }
    if (vendor.name === INTERNAL_VENDOR_NAME && name !== INTERNAL_VENDOR_NAME) {
      await conn.rollback();
      return res.status(400).json({
        ok: false,
        message: "내부업체 이름은 변경할 수 없습니다. 시트 링크만 수정하세요.",
      });
    }
    const nextName = vendor.name === INTERNAL_VENDOR_NAME ? INTERNAL_VENDOR_NAME : name;

    const parsed = parseGoogleSheetLink(sheetUrl);
    await conn.query(
      `
      UPDATE wms_repair_vendors
      SET name = ?,
          sheet_url = ?,
          sheet_id = ?,
          sheet_gid = ?,
          is_active = 1,
          updated_at = NOW()
      WHERE id = ?
      `,
      [nextName, parsed.sheetUrl, parsed.sheetId, parsed.sheetGid, vendorId],
    );

    if (vendor.name !== nextName) {
      await conn.query(
        `
        UPDATE wms_repair_cases
        SET vendor_name = ?,
            updated_at = NOW()
        WHERE vendor_name = ?
        `,
        [nextName, vendor.name],
      );
    }

    await conn.commit();
    await overviewSync.syncRepairDailyOverviewSheetSafe(conn, "vendor-update");

    res.json({
      ok: true,
      message: "외주업체가 수정되었습니다.",
      vendor: {
        id: vendorId,
        name: nextName,
        sheet_url: parsed.sheetUrl,
        sheet_id: parsed.sheetId,
        sheet_gid: parsed.sheetGid,
      },
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error("repair vendor update error:", error);
    if (error?.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ ok: false, message: "같은 이름의 외주업체가 이미 존재합니다." });
    }
    res.status(500).json({ ok: false, message: "외주업체 수정 실패" });
  } finally {
    conn.release();
  }
}

async function deleteVendor(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const vendorId = Number(req.params?.id);
    if (!vendorId) {
      return res.status(400).json({ ok: false, message: "업체 id가 필요합니다." });
    }

    const [vendorRows] = await conn.query(
      `
      SELECT id, name
      FROM wms_repair_vendors
      WHERE id = ?
      LIMIT 1
      `,
      [vendorId],
    );
    const vendor = vendorRows[0];
    if (!vendor) {
      return res.status(404).json({ ok: false, message: "외주업체를 찾을 수 없습니다." });
    }
    if (vendor.name === INTERNAL_VENDOR_NAME) {
      return res.status(400).json({ ok: false, message: "내부업체는 삭제할 수 없습니다." });
    }

    await conn.query(
      `
      UPDATE wms_repair_vendors
      SET is_active = 0,
          updated_at = NOW()
      WHERE id = ?
      `,
      [vendorId],
    );

    res.json({
      ok: true,
      message: "외주업체가 삭제되었습니다.",
      result: { id: vendorId, name: vendor.name },
    });
  } catch (error) {
    console.error("repair vendor delete error:", error);
    res.status(500).json({ ok: false, message: "외주업체 삭제 실패" });
  } finally {
    conn.release();
  }
}

module.exports = {
  listVendors,
  createVendor,
  updateVendor,
  deleteVendor,
};

