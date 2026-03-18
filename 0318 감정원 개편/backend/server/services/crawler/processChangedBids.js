async function processChangedBids({
  pool,
  changedItems,
  getBidDeductAmount,
  refundDeposit,
  refundLimit,
  sendHigherBidAlerts,
}) {
  if (!changedItems || changedItems.length === 0) return;

  const priceChangedItems = changedItems.filter((item) => item.starting_price);
  if (priceChangedItems.length === 0) return;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [activeBids] = await conn.query(
      "SELECT db.id, db.item_id, db.user_id, db.current_price, ci.starting_price, u.account_type " +
        "FROM direct_bids db " +
        "JOIN crawled_items ci ON db.item_id = ci.item_id " +
        "JOIN user_accounts u ON db.user_id = u.user_id " +
        "WHERE db.current_price < ci.starting_price AND db.status = 'active'",
    );

    const bidsToCancel = activeBids.map((bid) => bid.id);

    let cancelledBidsData = [];
    if (bidsToCancel.length > 0) {
      [cancelledBidsData] = await conn.query(
        `SELECT db.user_id, i.title 
        FROM direct_bids db 
        JOIN crawled_items i ON db.item_id = i.item_id 
        WHERE db.id IN (${bidsToCancel.map(() => "?").join(",")})`,
        bidsToCancel,
      );
    }

    for (let i = 0; i < activeBids.length; i += 100) {
      const batch = activeBids.slice(i, i + 100);

      if (batch.length > 0) {
        for (const bid of batch) {
          const deductAmount = await getBidDeductAmount(
            conn,
            bid.id,
            "direct_bid",
          );

          if (deductAmount > 0) {
            if (bid.account_type === "individual") {
              await refundDeposit(
                conn,
                bid.user_id,
                deductAmount,
                "direct_bid",
                bid.id,
                "가격 변경으로 인한 취소 환불",
              );
            } else {
              await refundLimit(
                conn,
                bid.user_id,
                deductAmount,
                "direct_bid",
                bid.id,
                "가격 변경으로 인한 취소 환불",
              );
            }
          }
        }

        const batchIds = batch.map((b) => b.id);
        await conn.query(
          "UPDATE direct_bids SET status = 'cancelled' WHERE id IN (?) AND status = 'active'",
          [batchIds],
        );

        console.log(
          `Cancelled batch ${Math.floor(i / 100) + 1}: ${
            batch.length
          } bids due to price changes (deposits/limits refunded)`,
        );
      }
    }

    await conn.commit();

    if (cancelledBidsData.length > 0) {
      sendHigherBidAlerts(cancelledBidsData);
    }

    console.log(
      `Total cancelled due to price changes: ${bidsToCancel.length} bids`,
    );
  } catch (error) {
    await conn.rollback();
    console.error("Error cancelling bids:", error);
  } finally {
    conn.release();
  }
}

module.exports = { processChangedBids };

