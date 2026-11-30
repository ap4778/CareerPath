import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { pool, withTransaction } from "../config/database.js";
import { HttpError } from "../utils/http.js";

export async function logUserActivity(connectionOrPool, userId, activityType, title, details = null) {
  try {
    await connectionOrPool.execute(
      "INSERT INTO user_activities (user_id, activity_type, title, details) VALUES (?, ?, ?, ?)",
      [userId, activityType, title, details],
    );
  } catch {
    // Activity logging should not block primary user operations if table is unavailable.
  }
}

export async function registerUser({ name, email, password, education, qualifications, skills = [], interests = [] }) {
  const passwordHash = await bcrypt.hash(password, 12);
  return withTransaction(async (connection) => {
    const [existing] = await connection.execute("SELECT id FROM users WHERE email = ? LIMIT 1", [email]);
    if (existing.length) throw new HttpError(409, "An account with this email already exists.", "EMAIL_IN_USE");
    const [insert] = await connection.execute(
      "INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, 'student')",
      [name, email, passwordHash],
    );
    const userId = insert.insertId;
    await connection.execute(
      "INSERT INTO user_profiles (user_id, education_level, qualifications) VALUES (?, ?, ?)",
      [userId, education || null, qualifications || null],
    );
    await replaceUserSkills(connection, userId, skills);
    await replaceUserInterests(connection, userId, interests);
    await logUserActivity(connection, userId, "account_created", "Joined CareerPath", "Created student account");
    return { id: userId, name, email, role: "student" };
  });
}

export async function authenticateUser(email, password) {
  const [rows] = await pool.execute(
    "SELECT id, full_name, email, password_hash, role, is_active FROM users WHERE email = ? LIMIT 1",
    [email],
  );
  const user = rows[0];
  if (!user || !user.is_active || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(401, "Email or password is incorrect.", "INVALID_CREDENTIALS");
  }
  return { id: user.id, name: user.full_name, email: user.email, role: user.role };
}

export async function requestPasswordReset(email) {
  const [rows] = await pool.execute(
    "SELECT id, is_active FROM users WHERE email = ? LIMIT 1",
    [email],
  );
  const user = rows[0];
  if (!user || !user.is_active) {
    return {
      requested: true,
      message: "If an active account matches that email, a password reset code has been generated.",
    };
  }
  const rawToken = crypto.randomBytes(4).toString("hex").toUpperCase();
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  await withTransaction(async (connection) => {
    await connection.execute("DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL", [user.id]);
    await connection.execute(
      "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE))",
      [user.id, tokenHash],
    );
  });
  return {
    requested: true,
    message: "If an active account matches that email, a password reset code has been generated.",
    expiresInMinutes: 15,
    ...(env.nodeEnv !== "production" || process.env.ALLOW_DEMO_PASSWORD_RESET === "true"
      ? { devResetCode: rawToken }
      : {}),
  };
}

export async function resetPasswordWithToken(email, token, newPassword) {
  const tokenHash = crypto.createHash("sha256").update(String(token || "").trim().toUpperCase()).digest("hex");
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      `SELECT t.id AS token_id, u.id AS user_id
       FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE u.email = ? AND u.is_active = TRUE
         AND t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > NOW()
       LIMIT 1 FOR UPDATE`,
      [email, tokenHash],
    );
    const match = rows[0];
    if (!match) {
      throw new HttpError(400, "Reset code is invalid or has expired.", "INVALID_RESET_TOKEN");
    }
    await connection.execute("UPDATE users SET password_hash = ? WHERE id = ?", [passwordHash, match.user_id]);
    await connection.execute("UPDATE password_reset_tokens SET used_at = NOW() WHERE id = ?", [match.token_id]);
    await logUserActivity(connection, match.user_id, "password_reset", "Reset account password", "Password updated via reset flow");
  });
  return { passwordReset: true };
}

export function signSession(user) {
  return jwt.sign({ sub: String(user.id), role: user.role }, env.jwtSecret, { expiresIn: env.jwtExpiresIn });
}

async function replaceUserSkills(connection, userId, skills) {
  await connection.execute("DELETE FROM user_skills WHERE user_id = ?", [userId]);
  for (const item of skills) {
    const name = typeof item === "string" ? item : item.name;
    const proficiency = typeof item === "string" ? "beginner" : (item.proficiency || "beginner");
    await connection.execute("INSERT INTO skills (name) VALUES (?) ON DUPLICATE KEY UPDATE name = VALUES(name)", [name]);
    const [[skill]] = await connection.execute("SELECT id FROM skills WHERE name = ?", [name]);
    await connection.execute("INSERT INTO user_skills (user_id, skill_id, proficiency) VALUES (?, ?, ?)", [userId, skill.id, proficiency]);
  }
}

async function replaceUserInterests(connection, userId, interests) {
  await connection.execute("DELETE FROM user_interests WHERE user_id = ?", [userId]);
  for (const interest of interests) {
    await connection.execute("INSERT INTO user_interests (user_id, interest) VALUES (?, ?)", [userId, interest]);
  }
}

export { replaceUserSkills, replaceUserInterests };
