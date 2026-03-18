const path = require("path");

const { isAuthenticated } = require("../../utils/middleware");
const { isAdminUser } = require("../../utils/adminAuth");

function registerApprPages(app, { apprPagesPath, pool }) {
  // 감정 시스템 페이지
  app.get("/appr", (req, res) => {
    res.sendFile(path.join(apprPagesPath, "index.html"));
  });
  app.get("/appr/signin", (req, res) => {
    if (req.session.user) {
      res.redirect("/appr");
    } else {
      res.sendFile(path.join(apprPagesPath, "signin.html"));
    }
  });
  app.get("/appr/signup", (req, res) => {
    if (req.session.user) {
      res.redirect("/appr");
    } else {
      res.sendFile(path.join(apprPagesPath, "signup.html"));
    }
  });
  app.get("/appr/request", (req, res) => {
    res.sendFile(path.join(apprPagesPath, "request.html"));
  });
  app.get("/appr/request-repair/:certificateNumber", (req, res) => {
    res.sendFile(path.join(apprPagesPath, "request-repair.html"));
  });
  app.get("/appr/result", (req, res) => {
    res.sendFile(path.join(apprPagesPath, "result.html"));
  });
  app.get("/appr/result/:certificateNumber", async (req, res) => {
    try {
      const certificateNumber = req.params.certificateNumber;

      const conn = await pool.getConnection();

      try {
        const [appraisal] = await conn.query(
          `SELECT appraisal_type, certificate_number FROM appraisals WHERE certificate_number = ?`,
          [certificateNumber],
        );

        if (appraisal.length > 0) {
          if (appraisal[0].appraisal_type === "quicklink") {
            return res.sendFile(path.join(apprPagesPath, "quick-result.html"));
          } else {
            return res.sendFile(
              path.join(apprPagesPath, "result-detail.html"),
            );
          }
        } else {
          const [appraisalById] = await conn.query(
            `SELECT appraisal_type, certificate_number FROM appraisals WHERE id = ?`,
            [certificateNumber],
          );

          if (appraisalById.length > 0) {
            return res.redirect(
              `/appr/result/${appraisalById[0].certificate_number}`,
            );
          } else {
            return res.redirect(
              `/appr/result?error=not_found&id=${encodeURIComponent(
                certificateNumber,
              )}`,
            );
          }
        }
      } finally {
        conn.release();
      }
    } catch (error) {
      console.error("감정서 조회 중 오류:", error);
      return res.redirect(`/appr/result?error=server_error`);
    }
  });
  app.get("/appr/repair", (req, res) => {
    res.sendFile(path.join(apprPagesPath, "repair.html"));
  });
  app.get("/appr/authenticity", (req, res) => {
    res.sendFile(path.join(apprPagesPath, "authenticity.html"));
  });
  app.get("/appr/issue/:appraisalId", (req, res) => {
    res.sendFile(path.join(apprPagesPath, "issue.html"));
  });
  app.get("/appr/mypage", (req, res) => {
    if (req.session.user) {
      res.sendFile(path.join(apprPagesPath, "mypage.html"));
    } else {
      res.redirect("/appr/signin");
    }
  });
  app.get("/appr/admin", (req, res) => {
    if (isAdminUser(req.session.user)) {
      res.sendFile(path.join(apprPagesPath, "admin.html"));
    } else {
      res.redirect(req.session.user ? "/appr" : "/appr/signin");
    }
  });
  app.get("/appr/payment-processing.html", isAuthenticated, (req, res) => {
    res.sendFile(path.join(apprPagesPath, "payment-processing.html"));
  });
}

module.exports = {
  registerApprPages,
};

