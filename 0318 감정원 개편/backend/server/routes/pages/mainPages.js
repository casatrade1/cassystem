const path = require("path");

function registerMainPages(app, { mainPagesPath }) {
  app.get("/", (req, res) => {
    res.redirect("/productPage");
  });

  app.get("/signupCompletePage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "signup-complete.html"));
  });

  app.get("/productPage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "product.html"));
  });
  app.get("/instantPurchasesPage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "instant-purchases.html"));
  });
  app.get("/recommendPage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "recommend.html"));
  });
  app.get("/signinPage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "signin.html"));
  });
  app.get("/valuesPage", (req, res) => {
    if (req.session.user) res.sendFile(path.join(mainPagesPath, "values.html"));
    else res.redirect("/signinPage");
  });
  app.get("/bidResultsPage", (req, res) => {
    if (req.session.user)
      res.sendFile(path.join(mainPagesPath, "bid-results.html"));
    else res.redirect("/signinPage");
  });
  app.get("/bidProductsPage", (req, res) => {
    if (req.session.user)
      res.sendFile(path.join(mainPagesPath, "bid-products.html"));
    else res.redirect("/signinPage");
  });
  app.get("/inquiryPage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "inquiry.html"));
  });
  app.get("/guidePage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "guide.html"));
  });
  app.get("/myPage", (req, res) => {
    if (req.session.user) {
      res.sendFile(path.join(mainPagesPath, "my-page.html"));
    } else {
      res.redirect("/signinPage");
    }
  });
  app.get("/bidGuidePage", (req, res) => {
    res.sendFile(path.join(mainPagesPath, "bid-guide.html"));
  });
}

module.exports = {
  registerMainPages,
};
