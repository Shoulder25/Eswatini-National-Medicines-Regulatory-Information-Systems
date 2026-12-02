const express = require('express');
const { getUtcConnection } = require('../config/connection');
const { PERMISSION_CODES } = require('../config/roles');

function createDashboardRouter({ database, authenticate }) {
  const router = express.Router();

  router.get('/summary', authenticate, async (req, res, next) => {
    let connection;
    try {
      connection = await getUtcConnection(database);
      const [rows] = await connection.execute(
        `SELECT
           (SELECT COUNT(*) FROM products) AS products,
           (SELECT COUNT(*) FROM registrations WHERE status = 'REGISTERED') AS registered,
           (SELECT COUNT(*) FROM registrations WHERE status = 'PENDING') AS pending,
           (SELECT COUNT(*) FROM registrations WHERE status = 'EXPIRED') AS expired,
           (SELECT COUNT(*) FROM registrations WHERE status = 'SUSPENDED') AS suspended,
           (SELECT COUNT(*) FROM registrations WHERE status = 'REVOKED') AS revoked,
           (SELECT COUNT(*) FROM registrations
            WHERE status = 'REGISTERED'
              AND expiry_date BETWEEN UTC_DATE() AND DATE_ADD(UTC_DATE(), INTERVAL 90 DAY)) AS expiring_soon,
           (SELECT COUNT(*) FROM batches) AS batches,
           (SELECT COUNT(*) FROM recalls WHERE status = 'ACTIVE') AS active_recalls,
           (SELECT COUNT(*) FROM pharmacovigilance_reports WHERE status IN ('SUBMITTED', 'UNDER_REVIEW')) AS open_safety_reports`,
      );
      const summary = rows[0] || {};
      if (req.user.permissions?.includes(PERMISSION_CODES.MANAGE_SYSTEM)) {
        const [sessionRows] = await connection.execute(
          `SELECT COUNT(*) AS active_sessions
           FROM app_sessions
           WHERE revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)`,
        );
        summary.active_sessions = sessionRows[0]?.active_sessions ?? 0;
      }
      return res.json({ data: summary });
    } catch (error) { return next(error); } finally { if (connection) connection.release(); }
  });

  return router;
}

module.exports = { createDashboardRouter };
