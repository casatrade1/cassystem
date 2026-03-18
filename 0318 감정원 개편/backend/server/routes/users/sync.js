const express = require("express");
const router = express.Router();

const {
  GoogleSheetsManager,
  requireAdminUser,
  invalidateUsersListCache,
} = require("./shared");

// 스프레드시트와 동기화 - DB 우선으로 변경
router.post("/sync", requireAdminUser, async (req, res) => {
  try {
    // DB 정보를 우선으로 하는 동기화 메서드 호출
    await GoogleSheetsManager.syncUsersWithDB();
    invalidateUsersListCache();
    res.json({ message: "DB에서 스프레드시트로 동기화가 완료되었습니다." });
  } catch (error) {
    console.error("동기화 오류:", error);
    res.status(500).json({ message: "동기화 중 오류가 발생했습니다." });
  }
});

module.exports = router;

