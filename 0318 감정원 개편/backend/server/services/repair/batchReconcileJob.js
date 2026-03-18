const { pool } = require("./db");
const { executeBatchReconcile } = require("./batchReconcile");

const batchReconcileJobState = {
  runId: 0,
  running: false,
  requestedBy: null,
  startedAt: null,
  finishedAt: null,
  summary: null,
  error: null,
};

function getBatchReconcileJobSnapshot() {
  return {
    runId: batchReconcileJobState.runId,
    running: !!batchReconcileJobState.running,
    requestedBy: batchReconcileJobState.requestedBy || null,
    startedAt: batchReconcileJobState.startedAt || null,
    finishedAt: batchReconcileJobState.finishedAt || null,
    summary: batchReconcileJobState.summary || null,
    error: batchReconcileJobState.error || null,
  };
}

function startBatchReconcileJob({ loginId }) {
  if (batchReconcileJobState.running) {
    return { started: false, job: getBatchReconcileJobSnapshot() };
  }

  batchReconcileJobState.runId += 1;
  const runId = batchReconcileJobState.runId;
  batchReconcileJobState.running = true;
  batchReconcileJobState.requestedBy = String(loginId || "admin");
  batchReconcileJobState.startedAt = new Date().toISOString();
  batchReconcileJobState.finishedAt = null;
  batchReconcileJobState.summary = null;
  batchReconcileJobState.error = null;

  setImmediate(async () => {
    const conn = await pool.getConnection();
    try {
      const summary = await executeBatchReconcile(conn, batchReconcileJobState.requestedBy);
      if (batchReconcileJobState.runId === runId) {
        batchReconcileJobState.summary = summary;
        batchReconcileJobState.error = null;
      }
    } catch (error) {
      console.error("repair batch reconcile job error:", error);
      if (batchReconcileJobState.runId === runId) {
        batchReconcileJobState.summary = null;
        batchReconcileJobState.error = error?.message || "시트 일괄 업데이트 실패";
      }
    } finally {
      conn.release();
      if (batchReconcileJobState.runId === runId) {
        batchReconcileJobState.running = false;
        batchReconcileJobState.finishedAt = new Date().toISOString();
      }
    }
  });

  return { started: true, job: getBatchReconcileJobSnapshot() };
}

module.exports = {
  getBatchReconcileJobSnapshot,
  startBatchReconcileJob,
};

