const { pool, ensureRepairTables } = require("../db");
const { executeBatchReconcile } = require("../batchReconcile");
const {
  startBatchReconcileJob,
  getBatchReconcileJobSnapshot,
} = require("../batchReconcileJob");

async function syncVendor(req, res) {
  const conn = await pool.getConnection();
  try {
    await ensureRepairTables(conn);
    const vendorId = Number(req.params?.id);
    if (!vendorId) {
      return res.status(400).json({ ok: false, message: "업체 id가 필요합니다." });
    }
    const [rows] = await conn.query(
      `
      SELECT id, name, is_active
      FROM wms_repair_vendors
      WHERE id = ?
      LIMIT 1
      `,
      [vendorId],
    );
    const vendor = rows[0] || null;
    if (!vendor || Number(vendor.is_active || 0) !== 1) {
      return res.status(404).json({ ok: false, message: "업체를 찾을 수 없습니다." });
    }

    const loginId = String(req.session?.user?.login_id || "admin");
    const cursorIndex = Math.max(0, Number(req.body?.cursorIndex ?? req.query?.cursorIndex ?? 0) || 0);
    const limitRaw = Number(req.body?.limit ?? req.query?.limit ?? 4) || 4;
    const maxTargets = Math.min(10, Math.max(1, limitRaw));
    const summary = await executeBatchReconcile(conn, loginId, {
      vendorNames: [vendor.name],
      includeOverviewSync: false,
      skipCleanup: true,
      skipSort: true,
      cursorIndex,
      maxTargets,
    });
    res.json({
      ok: true,
      message: `[${vendor.name}] 시트 동기화 완료`,
      result: {
        vendorId,
        vendorName: vendor.name,
        ...summary.result,
        summaryMessage: summary.message,
        limit: maxTargets,
      },
    });
  } catch (error) {
    console.error("repair sync-vendor error:", error);
    res.status(500).json({ ok: false, message: "업체 시트 동기화 실패" });
  } finally {
    conn.release();
  }
}

async function batchReconcile(req, res) {
  const loginId = String(req.session?.user?.login_id || "admin");
  const forceSync =
    String(req.query?.sync || req.body?.sync || "").trim().toLowerCase() === "true" ||
    String(req.query?.sync || req.body?.sync || "").trim() === "1";

  if (forceSync) {
    const conn = await pool.getConnection();
    try {
      const summary = await executeBatchReconcile(conn, loginId);
      return res.json({ ok: true, message: summary.message, result: summary.result });
    } catch (error) {
      console.error("repair batch reconcile sync error:", error);
      return res.status(500).json({ ok: false, message: "시트 일괄 업데이트 실패" });
    } finally {
      conn.release();
    }
  }

  const kickoff = startBatchReconcileJob({ loginId });
  const statusCode = kickoff.started ? 202 : 200;
  return res.status(statusCode).json({
    ok: true,
    message: kickoff.started
      ? "일괄 업데이트를 시작했습니다. 완료까지 시간이 걸릴 수 있습니다."
      : "이미 일괄 업데이트가 실행 중입니다.",
    result: {
      started: kickoff.started,
      job: kickoff.job,
    },
  });
}

async function getBatchReconcileStatus(req, res) {
  return res.json({
    ok: true,
    result: {
      job: getBatchReconcileJobSnapshot(),
    },
  });
}

module.exports = {
  syncVendor,
  batchReconcile,
  getBatchReconcileStatus,
};

