const express = require("express");

const router = express.Router();

const { pool, isAuthenticated, isAdmin } = require("../shared");

// 복원 서비스 비활성화 - DELETE /api/appr/admin/restoration-services/:id
router.delete(
  "/restoration-services/:id",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    let conn;
    try {
      const service_id = req.params.id;

      conn = await pool.getConnection();

      // 서비스 존재 여부 확인
      const [serviceRows] = await conn.query(
        "SELECT * FROM restoration_services WHERE id = ?",
        [service_id],
      );

      if (serviceRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 복원 서비스를 찾을 수 없습니다.",
        });
      }

      // 서비스 비활성화 (실제 삭제하지 않음)
      await conn.query(
        "UPDATE restoration_services SET is_active = ? WHERE id = ?",
        [false, service_id],
      );

      res.json({
        success: true,
        message: "복원 서비스가 비활성화되었습니다.",
      });
    } catch (err) {
      console.error("복원 서비스 비활성화 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "복원 서비스 비활성화 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
