const crypto = require("crypto");

const { pool } = require("../../utils/DB");
const GoogleSheetsManager = require("../../utils/googleSheets");
const { isAdminUser } = require("../../utils/adminAuth");

// 비밀번호 해싱 함수
function hashPassword(password) {
  return crypto.createHash("sha256").update(password).digest("hex");
}

// 인증 미들웨어
const requireLoggedIn = (req, res, next) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }
  next();
};

const requireNormalUser = (req, res, next) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }
  if (req.session.user.role !== "normal") {
    return res.status(403).json({ message: "접근 권한이 없습니다." });
  }
  next();
};

const requireAdminUser = (req, res, next) => {
  if (!req.session.user) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }
  if (!isAdminUser(req.session.user)) {
    return res.status(403).json({ message: "관리자 권한이 필요합니다." });
  }
  next();
};

const requireSelfOrAdmin = (req, res, next) => {
  const sessionUser = req.session?.user;
  if (!sessionUser) {
    return res.status(401).json({ message: "로그인이 필요합니다." });
  }
  if (isAdminUser(sessionUser)) return next();
  if (
    String(sessionUser.role || "").toLowerCase() === "normal" &&
    String(sessionUser.id) === String(req.params.id)
  ) {
    return next();
  }
  return res.status(403).json({ message: "접근 권한이 없습니다." });
};

const USERS_LIST_CACHE_TTL_MS = 3 * 60 * 1000;
const usersListCache = {
  data: null,
  expiresAt: 0,
};
let usersListInFlight = null;

const USERS_VIP_CACHE_TTL_MS = 3 * 60 * 1000;
const usersVipTopCache = {
  data: null,
  expiresAt: 0,
};

function invalidateUsersListCache() {
  usersListCache.data = null;
  usersListCache.expiresAt = 0;
  usersVipTopCache.data = null;
  usersVipTopCache.expiresAt = 0;
  usersListInFlight = null;
}

function getUsersListInFlight() {
  return usersListInFlight;
}

function setUsersListInFlight(promise) {
  usersListInFlight = promise;
}

/**
 * 다양한 형식의 날짜 문자열을 YYYY-MM-DD 형식으로 변환
 */
function formatDateString(dateStr) {
  // 입력이 없거나 null이면 null 반환
  if (!dateStr) return null;

  // 이미 YYYY-MM-DD 형식이면 그대로 반환
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }

  // YYYY.MM.DD 또는 YYYY.M.D 형식 처리
  const dotFormat = /^(\d{4})\.(\d{1,2})\.(\d{1,2})$/;
  if (dotFormat.test(dateStr)) {
    const matches = dateStr.match(dotFormat);
    const year = matches[1];
    const month = matches[2].padStart(2, "0");
    const day = matches[3].padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  // YYYY/MM/DD 또는 YYYY/M/D 형식 처리
  const slashFormat = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;
  if (slashFormat.test(dateStr)) {
    const matches = dateStr.match(slashFormat);
    const year = matches[1];
    const month = matches[2].padStart(2, "0");
    const day = matches[3].padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  // YY.MM.DD 또는 YY.M.D 형식 처리 (20xx년으로 간주)
  const shortYearFormat = /^(\d{2})\.(\d{1,2})\.(\d{1,2})$/;
  if (shortYearFormat.test(dateStr)) {
    const matches = dateStr.match(shortYearFormat);
    const year = `20${matches[1]}`; // 20xx년으로 가정 (21세기)
    const month = matches[2].padStart(2, "0");
    const day = matches[3].padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  // 그 외 형식은 Date 객체로 파싱 시도
  try {
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) {
      return null; // 유효하지 않은 날짜
    }

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  } catch (e) {
    return null; // 파싱 실패
  }
}

module.exports = {
  pool,
  GoogleSheetsManager,
  isAdminUser,
  hashPassword,
  requireLoggedIn,
  requireNormalUser,
  requireAdminUser,
  requireSelfOrAdmin,
  USERS_LIST_CACHE_TTL_MS,
  usersListCache,
  getUsersListInFlight,
  setUsersListInFlight,
  USERS_VIP_CACHE_TTL_MS,
  usersVipTopCache,
  invalidateUsersListCache,
  formatDateString,
};
