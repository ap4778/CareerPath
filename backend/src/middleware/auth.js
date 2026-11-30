import jwt from "jsonwebtoken";
import { pool } from "../config/database.js";
import { env } from "../config/env.js";
import { HttpError } from "../utils/http.js";

function parseAllowedOrigins() {
  return (env.frontendOrigin || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function isLocalDevOrigin(origin) {
  if (env.nodeEnv === "production") return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

export function isSameHostOrigin(request, origin) {
  if (!origin || !request) return false;
  const host = (request.get("x-forwarded-host") || request.get("host") || "").split(",")[0].trim();
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export function isAllowedOrigin(origin, request = null) {
  if (!origin) return true;
  if (parseAllowedOrigins().includes(origin)) return true;
  if (isLocalDevOrigin(origin)) return true;
  if (request && isSameHostOrigin(request, origin)) return true;
  return false;
}

export function getCookieOptions(request) {
  const forwardedProto = (request?.get("x-forwarded-proto") || "").split(",")[0].trim();
  const isHttps = Boolean(request?.secure || forwardedProto === "https");
  const secure = env.cookieSecure || isHttps;
  const origin = request?.get("origin");
  const crossOrigin = Boolean(origin && !isSameHostOrigin(request, origin));
  return {
    httpOnly: true,
    secure,
    sameSite: secure && crossOrigin ? "none" : "lax",
    path: "/api",
    maxAge: 2 * 60 * 60 * 1000,
  };
}

export const cookieOptions = {
  httpOnly: true,
  secure: env.cookieSecure,
  sameSite: "lax",
  path: "/api",
  maxAge: 2 * 60 * 60 * 1000,
};

export function validateRequestOrigin(request, _response, next) {
  const origin = request.get("origin");
  if (origin && !isAllowedOrigin(origin, request)) {
    return next(new HttpError(403, "This request origin is not allowed.", "INVALID_ORIGIN"));
  }
  return next();
}

export async function requireAuth(request, _response, next) {
  try {
    const token = request.cookies?.careerpath_session;
    if (!token) throw new HttpError(401, "Sign in to continue.", "UNAUTHENTICATED");
    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret);
    } catch {
      throw new HttpError(401, "Your session expired. Please sign in again.", "SESSION_EXPIRED");
    }
    const [rows] = await pool.execute(
      "SELECT id, full_name, email, role, is_active FROM users WHERE id = ? LIMIT 1",
      [payload.sub],
    );
    const user = rows[0];
    if (!user || !user.is_active) throw new HttpError(401, "This account is not available.", "ACCOUNT_DISABLED");
    request.user = { id: user.id, name: user.full_name, email: user.email, role: user.role };
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireRole(...roles) {
  return (request, _response, next) => {
    if (!request.user || !roles.includes(request.user.role)) {
      return next(new HttpError(403, "You do not have permission to perform this action.", "FORBIDDEN"));
    }
    return next();
  };
}
