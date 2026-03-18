const express = require("express");
const router = express.Router();

router.use("/", require("./export/usersList"));
router.use("/", require("./export/bids"));
router.use("/", require("./export/bidResults"));

module.exports = router;
