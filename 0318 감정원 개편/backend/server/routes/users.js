// routes/users.js (composer)
const express = require("express");
const router = express.Router();

router.use("/", require("./users/current"));
router.use("/", require("./users/adminList"));
router.use("/", require("./users/bidHistory"));
router.use("/", require("./users/create"));
router.use("/", require("./users/sync"));
router.use("/", require("./users/item"));

module.exports = router;

