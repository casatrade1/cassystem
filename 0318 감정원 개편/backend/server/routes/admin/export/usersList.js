const express = require("express");
const router = express.Router();

const { pool, isAdmin } = require("./shared");

router.get("/users-list", isAdmin, async (req, res) => {
  try {
    const [users] = await pool.query(
      `SELECT id, login_id, company_name 
       FROM users 
       WHERE login_id != 'admin' 
       ORDER BY company_name ASC, login_id ASC`,
    );
    res.json(users);
  } catch (error) {
    console.error("Error fetching users list:", error);
    res.status(500).json({ message: "Error fetching users list" });
  }
});

module.exports = router;

