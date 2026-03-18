const express = require("express");

const {
  pool,
  requireSelfOrAdmin,
  isAdminUser,
  hashPassword,
  invalidateUsersListCache,
  formatDateString,
} = require("../shared");

const router = express.Router();

// 회원 수정 - 본인 또는 관리자 (권한별 필드 제한)
router.put("/:id", requireSelfOrAdmin, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const sessionUser = req.session?.user || {};
    const isAdminRequest = isAdminUser(sessionUser);
    const id = req.params.id;
    const {
      new_login_id,
      email,
      password,
      is_active,
      registration_date,
      business_number,
      company_name,
      phone,
      address,
      commission_rate,
      document_type,
    } = req.body;

    // 일반 회원은 본인 정보 중 제한된 항목만 수정 가능
    if (!isAdminRequest) {
      if (
        new_login_id !== undefined ||
        is_active !== undefined ||
        commission_rate !== undefined ||
        document_type !== undefined ||
        registration_date !== undefined
      ) {
        return res.status(403).json({
          message: "해당 항목은 관리자만 수정할 수 있습니다.",
        });
      }
    }

    // 회원 존재 확인 - normal 사용자만
    const [existing] = await conn.query(
      "SELECT id FROM users WHERE id = ? AND role = 'normal'",
      [id],
    );
    if (existing.length === 0) {
      return res.status(404).json({ message: "회원을 찾을 수 없습니다." });
    }

    // login_id 변경 시 중복 확인
    if (new_login_id !== undefined) {
      const [duplicateCheck] = await conn.query(
        "SELECT id FROM users WHERE login_id = ? AND id != ?",
        [new_login_id, id],
      );
      if (duplicateCheck.length > 0) {
        return res
          .status(400)
          .json({ message: "이미 사용 중인 아이디입니다." });
      }
    }

    // 날짜 형식 변환
    const formattedDate = registration_date
      ? formatDateString(registration_date)
      : null;

    // 전화번호 형식 정규화
    let normalizedPhone = null;
    if (phone !== undefined) {
      normalizedPhone = phone ? phone.replace(/[^0-9]/g, "") : null;
      if (normalizedPhone && normalizedPhone.startsWith("10")) {
        normalizedPhone = "0" + normalizedPhone;
      }
    }

    // 업데이트할 필드 설정
    const updateFields = [];
    const updateValues = [];

    if (new_login_id !== undefined) {
      updateFields.push("login_id = ?");
      updateValues.push(new_login_id);
    }

    if (registration_date !== undefined) {
      updateFields.push("registration_date = ?");
      updateValues.push(formattedDate);
    }

    if (email !== undefined) {
      updateFields.push("email = ?");
      updateValues.push(email);
    }

    if (password) {
      updateFields.push("password = ?");
      updateValues.push(hashPassword(password));
    }

    if (business_number !== undefined) {
      updateFields.push("business_number = ?");
      updateValues.push(business_number);
    }

    if (company_name !== undefined) {
      updateFields.push("company_name = ?");
      updateValues.push(company_name);
    }

    if (phone !== undefined) {
      updateFields.push("phone = ?");
      updateValues.push(normalizedPhone);
    }

    if (address !== undefined) {
      updateFields.push("address = ?");
      updateValues.push(address);
    }

    if (is_active !== undefined) {
      updateFields.push("is_active = ?");
      updateValues.push(is_active ? 1 : 0);
    }

    if (commission_rate !== undefined) {
      updateFields.push("commission_rate = ?");
      updateValues.push(commission_rate);
    }

    if (document_type !== undefined) {
      const validDocType =
        document_type === "taxinvoice" ? "taxinvoice" : "cashbill";
      updateFields.push("document_type = ?");
      updateValues.push(validDocType);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({ message: "수정할 정보가 없습니다." });
    }

    // 회원 정보 업데이트 - normal 사용자만
    await conn.query(
      `UPDATE users SET ${updateFields.join(
        ", ",
      )} WHERE id = ? AND role = 'normal'`,
      [...updateValues, id],
    );

    invalidateUsersListCache();
    res.json({ message: "회원 정보가 수정되었습니다." });
  } catch (error) {
    console.error("회원 수정 오류:", error);
    res.status(500).json({ message: "회원 정보 수정 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
