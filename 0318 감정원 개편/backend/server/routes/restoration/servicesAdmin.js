const express = require("express");
const router = express.Router();
const { v4: uuidv4 } = require("uuid");

const { pool, isAuthenticated, isAdmin } = require("./shared");

// --- 관리자용 복원 서비스 관리 ---
// 3.3.5 (관리자용) 복원 서비스 추가
router.post("/services", isAuthenticated, isAdmin, async (req, res) => {
  const {
    name,
    description,
    price,
    estimated_days,
    before_image,
    after_image,
    is_active = true,
  } = req.body;

  if (
    !name ||
    !description ||
    typeof price !== "number" ||
    typeof estimated_days !== "number"
  ) {
    return res.status(400).json({
      success: false,
      message:
        "필수 정보(이름, 설명, 가격, 예상 소요일)가 누락되었거나 형식이 잘못되었습니다.",
      code: "INVALID_INPUT",
    });
  }
  const serviceId = uuidv4();
  let conn;
  try {
    conn = await pool.getConnection();
    const sql = `
            INSERT INTO restoration_services 
            (id, name, description, price, estimated_days, before_image, after_image, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
        `;
    await conn.query(sql, [
      serviceId,
      name,
      description,
      price,
      estimated_days,
      before_image || null,
      after_image || null,
      is_active,
    ]);

    const [newService] = await conn.query(
      "SELECT * FROM restoration_services WHERE id = ?",
      [serviceId],
    );
    res.status(201).json({
      success: true,
      message: "복원 서비스가 성공적으로 추가되었습니다.",
      service: newService[0],
    });
  } catch (error) {
    console.error("복원 서비스 추가 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "복원 서비스 추가 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

// 3.3.6 (관리자용) 복원 서비스 수정
router.put(
  "/services/:serviceId",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    const { serviceId } = req.params;
    const {
      name,
      description,
      price,
      estimated_days,
      before_image,
      after_image,
      is_active,
    } = req.body;

    const fieldsToUpdate = {};
    if (name !== undefined) fieldsToUpdate.name = name;
    if (description !== undefined) fieldsToUpdate.description = description;
    if (price !== undefined) fieldsToUpdate.price = price;
    if (estimated_days !== undefined)
      fieldsToUpdate.estimated_days = estimated_days;
    if (before_image !== undefined) fieldsToUpdate.before_image = before_image;
    if (after_image !== undefined) fieldsToUpdate.after_image = after_image;
    if (is_active !== undefined) fieldsToUpdate.is_active = is_active;

    if (Object.keys(fieldsToUpdate).length === 0) {
      return res.status(400).json({
        success: false,
        message: "수정할 내용이 없습니다.",
        code: "NO_CONTENT_TO_UPDATE",
      });
    }
    fieldsToUpdate.updated_at = new Date();

    let conn;
    try {
      conn = await pool.getConnection();
      const [result] = await conn.query(
        "UPDATE restoration_services SET ? WHERE id = ?",
        [fieldsToUpdate, serviceId],
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 복원 서비스를 찾을 수 없습니다.",
          code: "NOT_FOUND",
        });
      }

      const [updatedService] = await conn.query(
        "SELECT * FROM restoration_services WHERE id = ?",
        [serviceId],
      );
      res.json({
        success: true,
        message: "복원 서비스가 성공적으로 수정되었습니다.",
        service: updatedService[0],
      });
    } catch (error) {
      console.error("복원 서비스 수정 중 오류:", error);
      res.status(500).json({
        success: false,
        message: "복원 서비스 수정 중 오류가 발생했습니다.",
        code: "SERVER_ERROR",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

// 3.3.7 (관리자용) 복원 서비스 삭제
router.delete(
  "/services/:serviceId",
  isAuthenticated,
  isAdmin,
  async (req, res) => {
    const { serviceId } = req.params;
    let conn;
    try {
      conn = await pool.getConnection();
      const [result] = await conn.query(
        "DELETE FROM restoration_services WHERE id = ?",
        [serviceId],
      );
      if (result.affectedRows === 0) {
        return res.status(404).json({
          success: false,
          message: "해당 복원 서비스를 찾을 수 없습니다.",
          code: "NOT_FOUND",
        });
      }
      res.json({
        success: true,
        message: "복원 서비스가 성공적으로 삭제되었습니다.",
      });
    } catch (error) {
      console.error("복원 서비스 삭제 중 오류:", error);
      res.status(500).json({
        success: false,
        message:
          "복원 서비스 삭제 중 오류가 발생했습니다. 해당 서비스를 참조하는 요청이 있을 수 있습니다.",
        code: "SERVER_ERROR",
      });
    } finally {
      if (conn) conn.release();
    }
  },
);

module.exports = router;

