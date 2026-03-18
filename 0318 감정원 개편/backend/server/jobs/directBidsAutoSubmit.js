const cron = require("node-cron");
const { pool } = require("../utils/DB");
const submitBid = require("../utils/submitBid");

function start() {
  // '0 * * * 1' = 월요일 매 시간 0분에 실행
  cron.schedule(
    "0 * * * 1",
    async () => {
      console.log("[Auto-Submit] 월요일 정기 재시도 작업 시작...");
      const connection = await pool.getConnection();
      try {
        const [unsubmittedBids] = await connection.query(
          `SELECT d.*, i.* FROM direct_bids d 
         JOIN crawled_items i ON d.item_id = i.item_id 
         WHERE d.status = 'active' 
         AND d.submitted_to_platform = FALSE
         AND i.starting_price != d.current_price`,
        );

        console.log(
          `[Auto-Submit] ${unsubmittedBids.length}건의 미제출 입찰 발견`,
        );

        for (const bid of unsubmittedBids) {
          try {
            await submitBid(
              { bid_id: bid.id, price: bid.current_price },
              bid,
            );
            console.log(`[Auto-Submit] 입찰 ${bid.id} 자동 제출 성공`);
          } catch (error) {
            console.error(`[Auto-Submit] 입찰 ${bid.id} 제출 실패:`, error);
          }
        }
      } catch (error) {
        console.error("[Auto-Submit] 스케줄러 오류:", error);
      } finally {
        connection.release();
      }
    },
    { timezone: "Asia/Seoul" },
  );

  console.log("[Auto-Submit] 스케줄러 시작됨 - 월요일 매 시간 정각 실행");
}

module.exports = { start };

