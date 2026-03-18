const express = require("express");
const { v4: uuidv4 } = require("uuid");

const { pool, isAuthenticated } = require("../shared");

const router = express.Router();

// 3.3.2 복원 서비스 신청
router.post("/requests", isAuthenticated, async (req, res) => {
  const { appraisal_id, items, delivery_info, payment_info } = req.body;
  const user_id = req.session.user.id;

  if (
    !appraisal_id ||
    !items ||
    !Array.isArray(items) ||
    items.length === 0 ||
    !delivery_info
  ) {
    return res.status(400).json({
      success: false,
      message:
        "필수 정보(감정 ID, 복원 항목, 배송 정보)가 누락되었거나 형식이 잘못되었습니다.",
      code: "INVALID_INPUT",
    });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [appraisalRows] = await conn.query(
      "SELECT id FROM appraisals WHERE id = ?",
      [appraisal_id],
    );
    if (appraisalRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        success: false,
        message: "유효한 감정 ID를 찾을 수 없습니다.",
        code: "APPRAISAL_NOT_FOUND",
      });
    }

    let total_price = 0;
    let max_estimated_days = 0;
    const processedItems = [];

    for (const item of items) {
      if (!item.service_id || typeof item.price !== "number") {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message:
            "각 복원 항목에는 service_id와 price가 포함되어야 합니다.",
          code: "INVALID_ITEM_FORMAT",
        });
      }
      const [serviceRows] = await conn.query(
        "SELECT name, price, estimated_days FROM restoration_services WHERE id = ? AND is_active = TRUE",
        [item.service_id],
      );
      if (serviceRows.length === 0) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: `서비스 ID '${item.service_id}'를 찾을 수 없거나 비활성화된 서비스입니다.`,
          code: "SERVICE_NOT_FOUND_OR_INACTIVE",
        });
      }
      const service = serviceRows[0];
      if (service.price !== item.price) {
        await conn.rollback();
        return res.status(400).json({
          success: false,
          message: `서비스 '${service.name}'의 가격이 일치하지 않습니다. (요청: ${item.price}, 실제: ${service.price})`,
          code: "PRICE_MISMATCH",
        });
      }
      total_price += service.price;
      if (service.estimated_days > max_estimated_days) {
        max_estimated_days = service.estimated_days;
      }
      processedItems.push({
        service_id: item.service_id,
        service_name: service.name,
        price: service.price,
        status: "pending",
      });
    }

    const requestId = uuidv4();
    const estimated_completion_date = new Date();
    estimated_completion_date.setDate(
      estimated_completion_date.getDate() + max_estimated_days,
    );

    const initialStatus = payment_info ? "pending" : "pending_payment";

    const sql = `
      INSERT INTO restoration_requests (
        id, appraisal_id, user_id, items, status, total_price, 
        delivery_info, payment_info, estimated_completion_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())
    `;
    await conn.query(sql, [
      requestId,
      appraisal_id,
      user_id,
      JSON.stringify(processedItems),
      initialStatus,
      total_price,
      JSON.stringify(delivery_info),
      payment_info ? JSON.stringify(payment_info) : null,
      estimated_completion_date,
    ]);

    await conn.commit();
    res.status(201).json({
      success: true,
      message: "복원 서비스 신청이 완료되었습니다.",
      request: {
        id: requestId,
        status: initialStatus,
        total_price: total_price,
        estimated_completion_date: estimated_completion_date,
      },
    });
  } catch (error) {
    if (conn) await conn.rollback();
    console.error("복원 서비스 신청 중 오류:", error);
    res.status(500).json({
      success: false,
      message: "복원 서비스 신청 중 오류가 발생했습니다.",
      code: "SERVER_ERROR",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
