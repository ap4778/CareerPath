import { Router } from "express";
import { query } from "express-validator";
import { pool } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validation.js";
import { asyncHandler, sendData } from "../utils/http.js";

const router = Router();
router.use(requireAuth);

router.get("/", [
  query("limit").optional().isInt({ min: 1, max: 30 }).toInt(),
  validateRequest,
], asyncHandler(async (request, response) => {
  const limit = request.query.limit || 12;
  const [rows] = await pool.execute(
    `SELECT id, activity_type AS type, title, details, created_at AS createdAt
     FROM user_activities
     WHERE user_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT ?`,
    [request.user.id, limit],
  );
  return sendData(response, {
    activities: rows.map((row) => ({ ...row, id: String(row.id) })),
  });
}));

export default router;