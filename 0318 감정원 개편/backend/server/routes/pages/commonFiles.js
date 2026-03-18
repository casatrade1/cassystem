const path = require("path");

function registerCommonFiles(app, { projectRoot }) {
  app.get("/naver113e5904aa2153fc24ab52f90746a797.html", (req, res) => {
    res.sendFile(
      path.join(
        projectRoot,
        "public",
        "naver113e5904aa2153fc24ab52f90746a797.html",
      ),
    );
  });

  app.get("/js/calculate-fee.js", (req, res) => {
    res.setHeader("Content-Type", "application/javascript");
    res.sendFile(path.join(projectRoot, "server", "utils", "calculate-fee.js"));
  });
}

module.exports = {
  registerCommonFiles,
};

