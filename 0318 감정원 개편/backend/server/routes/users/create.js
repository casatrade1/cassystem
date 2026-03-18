const express = require("express");
const router = express.Router();

const {
  pool,
  requireAdminUser,
  hashPassword,
  invalidateUsersListCache,
  formatDateString,
} = require("./shared");

// 회원 추가 - 관리자 전용
router.post("/", requireAdminUser, async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const {
      id,
      password,
      email,
      is_active,
      registration_date,
      business_number,
      company_name,
      phone,
      address,
      commission_rate,
      document_type,
    } = req.body;

    // 필수 필드 검증
    if (!id || !password) {
      return res
        .status(400)
        .json({ message: "아이디와 비밀번호는 필수 입력 항목입니다." });
    }

    // 중복 아이디 확인 - login_id로 체크
    const [existing] = await conn.query(
      "SELECT id FROM users WHERE login_id = ?",
      [id],
    );
    if (existing.length > 0) {
      return res.status(400).json({ message: "이미 사용 중인 아이디입니다." });
    }

    // 날짜 형식 변환
    const formattedDate = registration_date
      ? formatDateString(registration_date)
      : null;

    // 전화번호 형식 정규화
    let normalizedPhone = phone ? phone.replace(/[^0-9]/g, "") : null;
    if (normalizedPhone) {
      // 10으로 시작하면 010으로 변경
      if (normalizedPhone.startsWith("10")) {
        normalizedPhone = "0" + normalizedPhone;
      }
    }

    // 비밀번호 해싱
    const hashedPassword = hashPassword(password);

    // 유효한 document_type 검증 (기본값: cashbill)
    const validDocumentType =
      document_type === "taxinvoice" ? "taxinvoice" : "cashbill";

    // 회원 추가 - normal role로 설정, login_id 사용
    const [result] = await conn.query(
      `INSERT INTO users (
        login_id, 
        registration_date,
        password, 
        email, 
        business_number,
        company_name,
        phone,
        address,
        is_active,
        commission_rate,
        document_type,
        role
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        formattedDate,
        hashedPassword,
        email || null,
        business_number || null,
        company_name || null,
        normalizedPhone || null,
        address || null,
        is_active === false ? 0 : 1,
        commission_rate || null,
        validDocumentType,
        "normal", // normal role로 설정
      ],
    );

    // 생성된 사용자의 auto-increment ID 반환
    const newUserId = result.insertId;

    invalidateUsersListCache();

    res.status(201).json({
      message: "회원이 등록되었습니다.",
      userId: newUserId,
    });
  } catch (error) {
    console.error("회원 추가 오류:", error);
    res.status(500).json({ message: "회원 등록 중 오류가 발생했습니다." });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;

