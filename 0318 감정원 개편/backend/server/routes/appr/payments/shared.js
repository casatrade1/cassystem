const { pool } = require("../../../utils/DB");
const { isAuthenticated, isAdmin } = require("../../../utils/middleware");
const { v4: uuidv4 } = require("uuid");
const crypto = require("crypto");
const axios = require("axios");
const Buffer = require("buffer").Buffer;

// 나이스페이 설정
const NICEPAY_CLIENT_KEY = process.env.NICEPAY_CLIENT_KEY;
const NICEPAY_SECRET_KEY = process.env.NICEPAY_SECRET_KEY;
const NICEPAY_API_URL =
  process.env.NODE_ENV === "production"
    ? "https://api.nicepay.co.kr/v1/payments"
    : "https://sandbox-api.nicepay.co.kr/v1/payments";

function generateBasicAuthHeader() {
  const credentials = `${NICEPAY_CLIENT_KEY}:${NICEPAY_SECRET_KEY}`;
  return `Basic ${Buffer.from(credentials).toString("base64")}`;
}

// 퀵링크 구독 처리 함수
async function handleQuickLinkSubscription(conn, userId) {
  const [userRows] = await conn.query(
    "SELECT * FROM appr_users WHERE user_id = ?",
    [userId],
  );

  if (userRows.length === 0) {
    await conn.query(
      `INSERT INTO appr_users (
        user_id, tier, quick_link_credits_remaining, quick_link_monthly_limit,
        quick_link_subscription_type, quick_link_subscription_expires_at, last_reset_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        "일반회원",
        10, // 기본 크레딧
        10, // 월 제한
        "paid",
        new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30일 후
        new Date(),
      ],
    );
  } else {
    const newExpiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30일 후

    await conn.query(
      `UPDATE appr_users SET 
        quick_link_credits_remaining = ?,
        quick_link_monthly_limit = ?,
        quick_link_subscription_type = ?,
        quick_link_subscription_expires_at = ?,
        last_reset_date = ?
      WHERE user_id = ?`,
      [
        10, // 기본 크레딧으로 리셋
        10, // 월 제한
        "paid",
        newExpiry,
        new Date(),
        userId,
      ],
    );
  }
}

// 감정서 발급 처리 함수
async function handleCertificateIssue(conn, appraisalId) {
  await conn.query(
    "UPDATE appraisals SET credit_deducted = true WHERE id = ?",
    [appraisalId],
  );
}

// 복원 서비스 처리 함수
async function handleRestorationService(conn, restorationId) {
  await conn.query(
    "UPDATE restoration_requests SET status = 'in_progress' WHERE id = ?",
    [restorationId],
  );
}

module.exports = {
  pool,
  isAuthenticated,
  isAdmin,
  uuidv4,
  crypto,
  axios,
  NICEPAY_CLIENT_KEY,
  NICEPAY_SECRET_KEY,
  NICEPAY_API_URL,
  generateBasicAuthHeader,
  handleQuickLinkSubscription,
  handleCertificateIssue,
  handleRestorationService,
};
