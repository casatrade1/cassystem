function registerDebugRoutes(app, { pool }) {
  if (process.env.NODE_ENV !== "production") {
    app.get("/api/debug/connections", async (req, res) => {
      try {
        const [maxConn] = await pool.query(
          "SHOW VARIABLES LIKE 'max_connections'",
        );
        const [currentConn] = await pool.query(
          "SHOW STATUS LIKE 'Threads_connected'",
        );
        const [processList] = await pool.query("SHOW PROCESSLIST");

        res.json({
          maxConnections: maxConn[0].Value,
          currentConnections: currentConn[0].Value,
          activeProcesses: processList.length,
          poolStatus: {
            all: pool.pool._allConnections.length,
            free: pool.pool._freeConnections.length,
            acquired:
              pool.pool._allConnections.length -
              pool.pool._freeConnections.length,
          },
        });
      } catch (error) {
        res.status(500).json({ error: error.message });
      }
    });
  }
}

module.exports = {
  registerDebugRoutes,
};

