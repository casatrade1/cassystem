const express = require("express");
const router = express.Router();

const { pool, createOrUpdateSettlement } = require("./shared");

/**
 * DELETE /api/bid-results/live/:id/repair
 * 현장 경매 수선 접수 취소 (어드민 전용)
 */
router.delete("/live/:id/repair", async (req, res) => {
  const bidId = req.params.id;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;

  // 어드민만 취소 가능
  if (req.session.user.login_id !== "admin") {
    return res
      .status(403)
      .json({ message: "관리자만 수선 접수를 취소할 수 있습니다." });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [bids] = await connection.query(
      `SELECT l.*, i.scheduled_date
       FROM live_bids l 
       JOIN crawled_items i ON l.item_id = i.item_id 
       WHERE l.id = ?`,
      [bidId],
    );

    if (bids.length === 0) {
      await connection.rollback();
      return res.status(404).json({
        message: "입찰을 찾을 수 없습니다.",
      });
    }

    const bid = bids[0];

    if (!bid.repair_requested_at) {
      await connection.rollback();
      return res.status(400).json({
        message: "수선이 접수되지 않은 상품입니다.",
      });
    }

    // 수선 정보 삭제
    await connection.query(
      `UPDATE live_bids 
       SET repair_requested_at = NULL, 
           repair_details = NULL, 
           repair_fee = NULL 
       WHERE id = ?`,
      [bidId],
    );

    await connection.commit();

    // 정산 업데이트
    if (bid.scheduled_date) {
      const settlementDate = new Date(bid.scheduled_date)
        .toISOString()
        .split("T")[0];
      createOrUpdateSettlement(bid.user_id, settlementDate).catch(
        console.error,
      );
    }

    res.status(200).json({
      message: "수선 접수가 취소되었습니다.",
    });
  } catch (err) {
    await connection.rollback();
    console.error("수선 취소 중 오류 발생:", err);
    res.status(500).json({
      message: err.message || "수선 취소 중 오류가 발생했습니다.",
    });
  } finally {
    connection.release();
  }
});

/**
 * DELETE /api/bid-results/direct/:id/repair
 * 직접 경매 수선 접수 취소 (어드민 전용)
 */
router.delete("/direct/:id/repair", async (req, res) => {
  const bidId = req.params.id;

  if (!req.session.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const userId = req.session.user.id;

  // 어드민만 취소 가능
  if (req.session.user.login_id !== "admin") {
    return res
      .status(403)
      .json({ message: "관리자만 수선 접수를 취소할 수 있습니다." });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [bids] = await connection.query(
      `SELECT d.*, i.scheduled_date
       FROM direct_bids d 
       JOIN crawled_items i ON d.item_id = i.item_id 
       WHERE d.id = ?`,
      [bidId],
    );

    if (bids.length === 0) {
      await connection.rollback();
      return res.status(404).json({
        message: "입찰을 찾을 수 없습니다.",
      });
    }

    const bid = bids[0];

    if (!bid.repair_requested_at) {
      await connection.rollback();
      return res.status(400).json({
        message: "수선이 접수되지 않은 상품입니다.",
      });
    }

    // 수선 정보 삭제
    await connection.query(
      `UPDATE direct_bids 
       SET repair_requested_at = NULL, 
           repair_details = NULL, 
           repair_fee = NULL 
       WHERE id = ?`,
      [bidId],
    );

    await connection.commit();

    // 정산 업데이트
    if (bid.scheduled_date) {
      const settlementDate = new Date(bid.scheduled_date)
        .toISOString()
        .split("T")[0];
      createOrUpdateSettlement(bid.user_id, settlementDate).catch(
        console.error,
      );
    }

    res.status(200).json({
      message: "수선 접수가 취소되었습니다.",
    });
  } catch (err) {
    await connection.rollback();
    console.error("수선 취소 중 오류 발생:", err);
    res.status(500).json({
      message: err.message || "수선 취소 중 오류가 발생했습니다.",
    });
  } finally {
    connection.release();
  }
});

module.exports = router;
