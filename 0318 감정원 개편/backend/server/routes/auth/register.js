const express = require("express");

const { pool, hashPassword } = require("./shared");

const router = express.Router();

// 회원가입 API - appr 사용자용
router.post("/register", async (req, res) => {
  let conn;
  try {
    conn = await pool.getConnection();
    const { id, password, email, company_name, phone } = req.body;

    // 필수 필드 검증
    if (!id || !password || !email) {
      return res.status(400).json({
        success: false,
        message: "아이디, 비밀번호, 이메일은 필수 입력 항목입니다.",
      });
    }

    // 아이디 형식 검증
    if (!/^[a-zA-Z0-9]{3,20}$/.test(id)) {
      return res.status(400).json({
        success: false,
        message: "아이디는 영문, 숫자만 사용하여 3-20자로 입력해주세요.",
      });
    }

    // 비밀번호 길이 검증
    if (password.length < 4) {
      return res.status(400).json({
        success: false,
        message: "비밀번호는 최소 4자 이상 입력해주세요.",
      });
    }

    // 이메일 형식 검증
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message: "올바른 이메일 형식을 입력해주세요.",
      });
    }

    // 중복 아이디 확인 - login_id로 체크
    const [existingUser] = await conn.query(
      "SELECT id FROM users WHERE login_id = ?",
      [id],
    );

    if (existingUser.length > 0) {
      return res.status(400).json({
        success: false,
        message: "이미 사용 중인 아이디입니다.",
      });
    }

    // 중복 이메일 확인
    const [existingEmail] = await conn.query(
      "SELECT email FROM users WHERE email = ?",
      [email],
    );

    if (existingEmail.length > 0) {
      return res.status(400).json({
        success: false,
        message: "이미 사용 중인 이메일입니다.",
      });
    }

    // 전화번호 형식 정규화
    let normalizedPhone = null;
    if (phone) {
      normalizedPhone = phone.replace(/[^0-9]/g, "");
      if (normalizedPhone.startsWith("10")) {
        normalizedPhone = "0" + normalizedPhone;
      }
    }

    // 비밀번호 해싱
    const hashedPassword = hashPassword(password);

    // 회원 정보 저장 - login_id에 저장
    await conn.query(
      `INSERT INTO users (
        login_id, password, email, company_name, phone, 
        is_active, registration_date, role
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        hashedPassword,
        email,
        company_name || null,
        normalizedPhone || null,
        1,
        new Date().toISOString().split("T")[0],
        "appr",
      ],
    );

    res.status(201).json({
      success: true,
      message: "회원가입이 완료되었습니다. 로그인해주세요.",
    });
  } catch (error) {
    console.error("회원가입 오류:", error);
    res.status(500).json({
      success: false,
      message: "회원가입 중 오류가 발생했습니다. 잠시 후 다시 시도해주세요.",
    });
  } finally {
    if (conn) conn.release();
  }
});

module.exports = router;
