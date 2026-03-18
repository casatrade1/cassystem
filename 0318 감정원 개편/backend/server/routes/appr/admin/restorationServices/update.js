const express = require("express");

const router = express.Router();

const {
  pool,
  isAuthenticated,
  isAdmin,
  restorationUpload,
} = require("../shared");

// 복원 서비스 수정 - PUT /api/appr/admin/restoration-services/:id
router.put(
  "/restoration-services/:id",
  isAuthenticated,
  isAdmin,
  restorationUpload.fields([
    { name: "before_image", maxCount: 1 },
    { name: "after_image", maxCount: 1 },
  ]),
  async (req, res) => {
    let conn;
    try {
      const service_id = req.params.id;
      const { name, description, price, estimated_days } = req.body;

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

      const service = serviceRows[0];
      let before_image = service.before_image;
      let after_image = service.after_image;

      // 이미지 처리
      if (req.files) {
        if (req.files.before_image && req.files.before_image.length > 0) {
          before_image = `/images/restorations/${req.files.before_image[0].filename}`;
        }

        if (req.files.after_image && req.files.after_image.length > 0) {
          after_image = `/images/restorations/${req.files.after_image[0].filename}`;
        }
      }

      // 업데이트할 필드 구성
      const updateData = {};
      const updateFields = [];
      const updateValues = [];

      if (name) {
        updateFields.push("name = ?");
        updateValues.push(name);
        updateData.name = name;
      }

      if (description) {
        updateFields.push("description = ?");
        updateValues.push(description);
        updateData.description = description;
      }

      if (price) {
        updateFields.push("price = ?");
        updateValues.push(price); // 문자열로 저장
        updateData.price = price;
      }

      if (estimated_days) {
        updateFields.push("estimated_days = ?");
        updateValues.push(estimated_days); // 문자열로 저장 (변경됨)
        updateData.estimated_days = estimated_days;
      }

      if (before_image !== service.before_image) {
        updateFields.push("before_image = ?");
        updateValues.push(before_image);
        updateData.before_image = before_image;
      }

      if (after_image !== service.after_image) {
        updateFields.push("after_image = ?");
        updateValues.push(after_image);
        updateData.after_image = after_image;
      }

      if (updateFields.length === 0) {
        return res.status(400).json({
          success: false,
          message: "업데이트할 정보가 없습니다.",
        });
      }

      // 업데이트 쿼리 실행
      const query = `UPDATE restoration_services SET ${updateFields.join(
        ", ",
      )} WHERE id = ?`;
      updateValues.push(service_id);

      await conn.query(query, updateValues);

      res.json({
        success: true,
        service: {
          id: service_id,
          ...service,
          ...updateData,
        },
      });
    } catch (err) {
      console.error("복원 서비스 수정 중 오류 발생:", err);
      res.status(500).json({
        success: false,
        message: "복원 서비스 수정 중 서버 오류가 발생했습니다.",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;
