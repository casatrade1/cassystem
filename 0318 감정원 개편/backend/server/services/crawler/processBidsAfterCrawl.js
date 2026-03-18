async function processBidsAfterCrawl({
  pool,
  getBidDeductAmount,
  refundDeposit,
  refundLimit,
}) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query(
      `UPDATE live_bids lb
       JOIN values_items vi ON lb.item_id = vi.item_id
       SET lb.winning_price = vi.final_price
       WHERE lb.status = 'cancelled' AND (lb.winning_price IS NULL OR lb.winning_price < vi.final_price)`,
    );

    await conn.query(
      `UPDATE direct_bids db
       JOIN values_items vi ON db.item_id = vi.item_id
       SET db.winning_price = vi.final_price
       WHERE db.status = 'cancelled' AND (db.winning_price IS NULL OR db.winning_price < vi.final_price)`,
    );

    const [bidsToCancel] = await conn.query(
      `SELECT lb.id, lb.user_id, vi.final_price, u.account_type
       FROM live_bids lb
       JOIN values_items vi ON lb.item_id = vi.item_id
       JOIN user_accounts u ON lb.user_id = u.user_id
       WHERE lb.status = 'final' AND lb.final_price < vi.final_price`,
    );

    if (bidsToCancel.length > 0) {
      const bidIds = bidsToCancel.map((bid) => bid.id);
      const placeholders = bidIds.map(() => "?").join(",");

      for (const bid of bidsToCancel) {
        const deductAmount = await getBidDeductAmount(conn, bid.id, "live_bid");

        if (deductAmount > 0) {
          if (bid.account_type === "individual") {
            await refundDeposit(
              conn,
              bid.user_id,
              deductAmount,
              "live_bid",
              bid.id,
              "낙찰가 초과로 인한 취소 환불",
            );
          } else {
            await refundLimit(
              conn,
              bid.user_id,
              deductAmount,
              "live_bid",
              bid.id,
              "낙찰가 초과로 인한 취소 환불",
            );
          }
        }
      }

      await conn.query(
        `UPDATE live_bids lb
         JOIN values_items vi ON lb.item_id = vi.item_id
         SET lb.status = 'cancelled', lb.winning_price = vi.final_price
         WHERE lb.id IN (${placeholders})`,
        bidIds,
      );
    }

    await conn.commit();
    console.log("Winning_price updated successfully after crawl");
  } catch (error) {
    await conn.rollback();
    console.error("Error processing live bids after crawl:", error);
  } finally {
    conn.release();
  }
}

module.exports = { processBidsAfterCrawl };

