import { Router } from "express";
import { body, param } from "express-validator";
import { pool } from "../config/database.js";
import { requireAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validation.js";
import { logUserActivity } from "../services/authService.js";
import { asyncHandler, HttpError, sendData } from "../utils/http.js";

const router = Router();
router.use(requireAuth);

router.get("/", asyncHandler(async (request, response) => {
  const [rows] = await pool.execute(
    `SELECT id, title, target_date AS targetDate, is_completed AS isCompleted, created_at AS createdAt
     FROM career_goals
     WHERE user_id = ?
     ORDER BY is_completed ASC, created_at DESC`,
    [request.user.id],
  );
  return sendData(response, {
    goals: rows.map((row) => ({
      ...row,
      id: String(row.id),
      isCompleted: Boolean(row.isCompleted),
    })),
  });
}));

router.post("/", [
  body("title").trim().isLength({ min: 2, max: 200 }).withMessage("Goal title must be between 2 and 200 characters."),
  body("targetDate").optional({ nullable: true }).isISO8601(),
  validateRequest,
], asyncHandler(async (request, response) => {
  const targetDate = request.body.targetDate ? String(request.body.targetDate).slice(0, 10) : null;
  const [result] = await pool.execute(
    "INSERT INTO career_goals (user_id, title, target_date) VALUES (?, ?, ?)",
    [request.user.id, request.body.title, targetDate],
  );
  await logUserActivity(pool, request.user.id, "goal_created", `Set goal: ${request.body.title}`);
  return sendData(response, {
    goal: {
      id: String(result.insertId),
      title: request.body.title,
      targetDate,
      isCompleted: false,
      createdAt: new Date().toISOString(),
    },
  }, 201);
}));

router.patch("/:id", [
  param("id").isInt({ min: 1 }).toInt(),
  body("title").optional().trim().isLength({ min: 2, max: 200 }),
  body("targetDate").optional({ nullable: true }).isISO8601(),
  body("isCompleted").optional().isBoolean(),
  validateRequest,
], asyncHandler(async (request, response) => {
  const [existing] = await pool.execute(
    "SELECT id, title, target_date, is_completed FROM career_goals WHERE id = ? AND user_id = ? LIMIT 1",
    [request.params.id, request.user.id],
  );
  if (!existing.length) throw new HttpError(404, "Career goal was not found.", "GOAL_NOT_FOUND");
  const current = existing[0];
  const nextTitle = request.body.title ?? current.title;
  const nextTargetDate = request.body.targetDate !== undefined
    ? (request.body.targetDate ? String(request.body.targetDate).slice(0, 10) : null)
    : current.target_date;
  const nextCompleted = request.body.isCompleted !== undefined ? request.body.isCompleted : Boolean(current.is_completed);
  await pool.execute(
    "UPDATE career_goals SET title = ?, target_date = ?, is_completed = ? WHERE id = ? AND user_id = ?",
    [nextTitle, nextTargetDate, nextCompleted, request.params.id, request.user.id],
  );
  if (request.body.isCompleted === true && !current.is_completed) {
    await logUserActivity(pool, request.user.id, "goal_completed", `Achieved goal: ${nextTitle}`);
  }
  return sendData(response, {
    goal: {
      id: String(request.params.id),
      title: nextTitle,
      targetDate: nextTargetDate,
      isCompleted: Boolean(nextCompleted),
    },
  });
}));

router.delete("/:id", [
  param("id").isInt({ min: 1 }).toInt(),
  validateRequest,
], asyncHandler(async (request, response) => {
  const [result] = await pool.execute("DELETE FROM career_goals WHERE id = ? AND user_id = ?", [request.params.id, request.user.id]);
  if (!result.affectedRows) throw new HttpError(404, "Career goal was not found.", "GOAL_NOT_FOUND");
  return sendData(response, { deleted: true });
}));

export default router;