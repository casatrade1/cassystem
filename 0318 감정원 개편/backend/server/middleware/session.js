const session = require("express-session");
const MySQLStore = require("express-mysql-session")(session);

function createSessionMiddleware({ sessionPool }) {
  const sessionStore = new MySQLStore(
    {
      host: process.env.DB_HOST,
      port: process.env.DB_PORT || 3306,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      clearExpired: true,
      checkExpirationInterval: 900000, // 15분마다 만료된 세션 정리
      expiration: 86400000, // 24시간
      createDatabaseTable: false,
      connectionLimit: 3, // 세션 스토어 내부 연결 제한
      reconnect: true, // 자동 재연결
      schema: {
        tableName: "sessions",
        columnNames: {
          session_id: "session_id",
          expires: "expires",
          data: "data",
        },
      },
    },
    sessionPool,
  );

  return session({
    key: "session_cookie_name",
    secret: process.env.SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    rolling: true, // 요청마다 세션 만료 시간 갱신
    cookie: {
      maxAge: 24 * 60 * 60 * 1000,
      secure: true,
      httpOnly: true,
      sameSite: "none",
      // secure: process.env.NODE_ENV === "production",
      // sameSite: "lax",
    },
  });
}

module.exports = {
  createSessionMiddleware,
};
