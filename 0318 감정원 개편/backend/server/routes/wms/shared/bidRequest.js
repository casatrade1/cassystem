function inferAuctionSource(crawledRow) {
  const raw =
    `${crawledRow?.auc_num || ""} ${crawledRow?.additional_info || ""}`.toLowerCase();
  if (raw.includes("eco")) return "ecoring";
  if (raw.includes("oak")) return "oaknet";
  return null;
}

async function fetchBidRequestInfo(conn, bidType, bidId) {
  if (!bidType || !bidId) {
    return {
      requestType: 0,
      requestLabel: "없음",
      hasAppraisal: false,
      hasRepair: false,
    };
  }

  const tableName = bidType === "live" ? "live_bids" : "direct_bids";
  const [rows] = await conn.query(
    `
    SELECT appr_id, repair_requested_at
    FROM ${tableName}
    WHERE id = ?
    LIMIT 1
    `,
    [Number(bidId)],
  );

  const row = rows[0] || {};
  const hasAppr = Boolean(row.appr_id);
  const hasRepair = Boolean(row.repair_requested_at);

  if (hasAppr && hasRepair) {
    return {
      requestType: 3,
      requestLabel: "감정+수선",
      hasAppraisal: true,
      hasRepair: true,
    };
  }
  if (hasAppr) {
    return {
      requestType: 1,
      requestLabel: "감정",
      hasAppraisal: true,
      hasRepair: false,
    };
  }
  if (hasRepair) {
    return {
      requestType: 2,
      requestLabel: "수선",
      hasAppraisal: false,
      hasRepair: true,
    };
  }
  return {
    requestType: 0,
    requestLabel: "없음",
    hasAppraisal: false,
    hasRepair: false,
  };
}

module.exports = {
  inferAuctionSource,
  fetchBidRequestInfo,
};

