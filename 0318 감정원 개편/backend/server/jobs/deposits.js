const cron = require("node-cron");
const { pool } = require("../utils/DB");

async function resetCorporateDailyLimits() {
  const connection = await pool.getConnection();
  try {
    const today = new Date().toISOString().split("T")[0];
    const [result] = await connection.query(
      `UPDATE user_accounts 
       SET daily_used = 0, 
           limit_reset_date = ? 
       WHERE account_type = 'corporate'`,
      [today],
    );

    console.log(
      `[CRON] 기업 회원 한도 초기화 완료: ${result.affectedRows}개 계정 (${today})`,
    );
  } catch (err) {
    console.error("[CRON] 기업 회원 한도 초기화 실패:", err);
  } finally {
    connection.release();
  }
}

function start() {
  cron.schedule(
    "0 0 * * *",
    () => {
      console.log("[CRON] 기업 회원 한도 초기화 시작:", new Date().toISOString());
      resetCorporateDailyLimits();
    },
    { timezone: "Asia/Seoul" },
  );

  console.log("[CRON] 기업 회원 한도 초기화 스케줄러 활성화 (매일 00:00 KST)");
}

module.exports = { start };

