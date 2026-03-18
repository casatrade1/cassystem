const express = require("express");
const router = express.Router();

const {
  pool,
  requireAdminUser,
  USERS_LIST_CACHE_TTL_MS,
  usersListCache,
  getUsersListInFlight,
  setUsersListInFlight,
  USERS_VIP_CACHE_TTL_MS,
  usersVipTopCache,
} = require("./shared");
const {
  getAdminUsersList,
  getVipTop10,
} = require("../../services/users/getAdminUsersList");

// 회원 목록 조회 - 관리자 전용
router.get("/", requireAdminUser, async (req, res) => {
  try {
    const now = Date.now();
    if (usersListCache.data && usersListCache.expiresAt > now) {
      return res.json(usersListCache.data);
    }

    const inFlight = getUsersListInFlight();
    if (inFlight) {
      const result = await inFlight;
      return res.json(result);
    }

    const promise = (async () => {
      const users = await getAdminUsersList({ pool });
      usersListCache.data = users;
      usersListCache.expiresAt = Date.now() + USERS_LIST_CACHE_TTL_MS;
      return users;
    })();

    setUsersListInFlight(promise);
    const users = await promise;
    res.json(users);
  } catch (error) {
    console.error("회원 목록 조회 오류:", error);
    if (usersListCache.data) {
      return res.json(usersListCache.data);
    }
    res
      .status(500)
      .json({ message: "회원 목록을 불러오는 중 오류가 발생했습니다." });
  } finally {
    setUsersListInFlight(null);
  }
});

// 회원관리 페이지 VIP TOP 10 (최근 30일 매출 기준) - 대시보드 전체 요약 호출 분리
router.get("/vip-top10", requireAdminUser, async (req, res) => {
  try {
    const now = Date.now();
    if (usersVipTopCache.data && usersVipTopCache.expiresAt > now) {
      return res.json({ users: usersVipTopCache.data });
    }

    const rows = await getVipTop10({ pool });

    usersVipTopCache.data = rows || [];
    usersVipTopCache.expiresAt = Date.now() + USERS_VIP_CACHE_TTL_MS;
    return res.json({ users: rows || [] });
  } catch (error) {
    console.error("VIP TOP10 조회 오류:", error);
    if (usersVipTopCache.data) {
      return res.json({ users: usersVipTopCache.data });
    }
    return res.status(500).json({
      message: "VIP TOP10을 불러오는 중 오류가 발생했습니다.",
    });
  }
});

module.exports = router;
