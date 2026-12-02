import hashlib
import json
import math
import os
import re
import secrets
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from functools import wraps
from threading import Lock

import bcrypt
import jwt
import mysql.connector
from flask import Flask, g, jsonify, request, send_from_directory
from werkzeug.exceptions import BadRequest, HTTPException, RequestEntityTooLarge

from backend import db


class ApiError(Exception):
    def __init__(self, status, message, code="REQUEST_FAILED", details=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.details = details


def json_value(value):
    if isinstance(value, dict):
        return {key: json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_value(item) for item in value]
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, bytes):
        return value.decode("utf-8")
    return value


def data(payload, status=200):
    return jsonify({"success": True, "data": json_value(payload)}), status


def body():
    value = request.get_json()
    if not isinstance(value, dict):
        raise ApiError(400, "Request body must be a JSON object.", "INVALID_JSON")
    return value


def identifier(value, field="id"):
    try:
        result = int(value)
    except (TypeError, ValueError):
        raise ApiError(422, f"{field} must be a positive integer.", "VALIDATION_ERROR")
    if result < 1:
        raise ApiError(422, f"{field} must be a positive integer.", "VALIDATION_ERROR")
    return result


def page_args(default_limit=20, max_limit=50):
    try:
        page = int(request.args.get("page", 1))
        limit = int(request.args.get("limit", default_limit))
    except ValueError:
        raise ApiError(422, "Page and limit must be integers.", "VALIDATION_ERROR")
    if page < 1 or limit < 1 or limit > max_limit:
        raise ApiError(422, f"Page must be positive and limit must be between 1 and {max_limit}.", "VALIDATION_ERROR")
    return page, limit


def required_text(value, field, minimum=1, maximum=255):
    if not isinstance(value, str) or not minimum <= len(value.strip()) <= maximum:
        raise ApiError(422, f"{field} must be between {minimum} and {maximum} characters.", "VALIDATION_ERROR")
    return value.strip()


def parse_json(value, fallback):
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return fallback


def score_career(career, profile):
    normalize = lambda value: str(value or "").strip().lower()
    user_skills = {normalize(item) for item in profile.get("skills", [])}
    user_interests = {normalize(item) for item in profile.get("interests", [])}
    matched = [item["name"] for item in career["skills"] if normalize(item["name"]) in user_skills]
    missing = [item["name"] for item in career["skills"] if normalize(item["name"]) not in user_skills]
    weight_total = sum(float(item["weight"]) for item in career["skills"]) or 1
    skill_score = sum(float(item["weight"]) for item in career["skills"] if normalize(item["name"]) in user_skills) / weight_total
    interests_matched = [item for item in career["interests"] if normalize(item) in user_interests]
    interest_score = len(interests_matched) / len(career["interests"]) if career["interests"] else 0
    experience = profile.get("experience") or "Entry"
    experience_score = 1 if experience in career["experience"] else (0.55 if experience == "Entry" else 0.7)
    score = math.floor((skill_score * 0.6 + interest_score * 0.25 + experience_score * 0.15) * 100 + 0.5 + 1e-10)
    reasons = []
    if matched:
        reasons.append(f"Your {', '.join(matched[:3])} skills align with this path")
    if interests_matched:
        reasons.append(f"your interest in {interests_matched[0].lower()} supports the fit")
    return {
        **career, "score": score, "matchedSkills": matched, "missingSkills": missing,
        "interestsMatched": interests_matched,
        "explanation": f"{', '.join(reasons)}." if reasons else "This path may be worth exploring. Add relevant skills and interests to improve the assessment.",
    }


def log_activity(user_id, activity_type, title, details=None):
    db.query(
        "INSERT INTO user_activities (user_id, activity_type, title, details) VALUES (%s, %s, %s, %s)",
        (user_id, activity_type, title, details),
        fetch="write",
    )


def jwt_secret():
    secret = os.getenv("JWT_SECRET", "")
    if len(secret) < 32:
        raise ApiError(500, "JWT_SECRET must be configured with at least 32 characters.", "SERVER_MISCONFIGURED")
    return secret


def token_lifetime():
    value = os.getenv("JWT_EXPIRES_IN", "2h")
    match = re.fullmatch(r"(\d+)([smhd]?)", value.strip())
    if not match:
        raise ApiError(500, "JWT_EXPIRES_IN is invalid.", "SERVER_MISCONFIGURED")
    amount = int(match.group(1))
    return amount * {"": 1, "s": 1, "m": 60, "h": 3600, "d": 86400}[match.group(2)]


def make_token(user):
    now = datetime.now(timezone.utc)
    return jwt.encode({
        "sub": str(user["id"]),
        "role": user["role"],
        "iat": now,
        "exp": now + timedelta(seconds=token_lifetime()),
    }, jwt_secret(), algorithm="HS256")


def authenticate(f):
    @wraps(f)
    def wrapped(*args, **kwargs):
        token = request.cookies.get("careerpath_session")
        if not token:
            raise ApiError(401, "Sign in to continue.", "UNAUTHENTICATED")
        try:
            payload = jwt.decode(token, jwt_secret(), algorithms=["HS256"])
        except jwt.ExpiredSignatureError:
            raise ApiError(401, "Your session expired. Please sign in again.", "SESSION_EXPIRED")
        except jwt.InvalidTokenError:
            raise ApiError(401, "Your session expired. Please sign in again.", "SESSION_EXPIRED")
        user = db.query(
            "SELECT id, full_name AS name, email, role, is_active FROM users WHERE id = %s LIMIT 1",
            (payload.get("sub"),),
            fetch="one",
        )
        if not user or not user["is_active"]:
            raise ApiError(401, "This account is not available.", "ACCOUNT_DISABLED")
        g.user = user
        return f(*args, **kwargs)
    return wrapped


def admin_only(f):
    @wraps(f)
    def wrapped(*args, **kwargs):
        if g.user["role"] != "admin":
            raise ApiError(403, "You do not have permission to perform this action.", "FORBIDDEN")
        return f(*args, **kwargs)
    return wrapped


_attempts = {}
_attempts_lock = Lock()


def auth_rate_limit():
    now = time.time()
    key = request.remote_addr or "unknown"
    with _attempts_lock:
        attempts = [at for at in _attempts.get(key, []) if now - at < 900]
        if len(attempts) >= 20:
            raise ApiError(429, "Too many authentication attempts. Please try again later.", "RATE_LIMITED")
        attempts.append(now)
        _attempts[key] = attempts


def set_session_cookie(response, token=None):
    secure = os.getenv("COOKIE_SECURE", "").lower() == "true" or request.is_secure or request.headers.get("X-Forwarded-Proto", "").split(",")[0] == "https"
    origin = request.headers.get("Origin")
    host = request.headers.get("X-Forwarded-Host", request.host).split(",")[0].strip()
    cross_origin = False
    if origin:
        from urllib.parse import urlparse
        cross_origin = urlparse(origin).netloc.lower() != host.lower()
    response.set_cookie(
        "careerpath_session",
        token or "",
        max_age=token_lifetime() if token else 0,
        httponly=True,
        secure=secure,
        samesite="None" if secure and cross_origin else "Lax",
        path="/api",
    )


def replace_skills(cursor, user_id, skills):
    cursor.execute("DELETE FROM user_skills WHERE user_id = %s", (user_id,))
    for item in skills:
        name = required_text(item if isinstance(item, str) else item.get("name"), "Skill", 1, 100)
        proficiency = "beginner" if isinstance(item, str) else item.get("proficiency", "beginner")
        if proficiency not in ("beginner", "intermediate", "advanced"):
            raise ApiError(422, "Skill proficiency is invalid.", "VALIDATION_ERROR")
        cursor.execute("INSERT INTO skills (name) VALUES (%s) ON DUPLICATE KEY UPDATE name = VALUES(name)", (name,))
        cursor.execute("SELECT id FROM skills WHERE name = %s", (name,))
        skill = cursor.fetchone()
        cursor.execute(
            "INSERT INTO user_skills (user_id, skill_id, proficiency) VALUES (%s, %s, %s)",
            (user_id, skill["id"], proficiency),
        )


def replace_interests(cursor, user_id, interests):
    cursor.execute("DELETE FROM user_interests WHERE user_id = %s", (user_id,))
    for interest in interests:
        cursor.execute(
            "INSERT INTO user_interests (user_id, interest) VALUES (%s, %s)",
            (user_id, required_text(interest, "Interest", 1, 100)),
        )


def profile_for(user_id):
    user = db.query(
        """SELECT u.id, u.full_name AS name, u.email, u.role, p.education_level AS education,
        p.experience_level AS experience, p.qualifications, p.preferred_career_id,
        c.title AS preferred_career, p.preferred_location, p.phone, p.headline, p.bio,
        p.avatar_url AS avatarUrl, p.linkedin_url AS linkedinUrl, p.github_url AS githubUrl,
        p.portfolio_url AS portfolioUrl, p.resume_summary AS resumeSummary, p.profile_completion
        FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
        LEFT JOIN careers c ON c.id = p.preferred_career_id WHERE u.id = %s""",
        (user_id,),
        fetch="one",
    )
    if not user:
        raise ApiError(404, "Profile was not found.", "PROFILE_NOT_FOUND")
    skills = db.query(
        """SELECT s.name, us.proficiency FROM user_skills us JOIN skills s ON s.id = us.skill_id
        WHERE us.user_id = %s ORDER BY s.name""",
        (user_id,),
    )
    interests = db.query("SELECT interest FROM user_interests WHERE user_id = %s ORDER BY interest", (user_id,))
    education = db.query(
        "SELECT id, school, degree, field_of_study AS fieldOfStudy, graduation_year AS graduationYear FROM user_education WHERE user_id = %s ORDER BY id DESC",
        (user_id,),
    )
    projects = db.query(
        "SELECT id, title, description, tech_stack AS techStack, project_url AS projectUrl FROM user_projects WHERE user_id = %s ORDER BY id DESC",
        (user_id,),
    )
    certifications = db.query(
        "SELECT id, name, issuer, issue_year AS issueYear, credential_url AS credentialUrl FROM user_certifications WHERE user_id = %s ORDER BY id DESC",
        (user_id,),
    )
    user.update({
        "id": str(user["id"]),
        "skills": [row["name"] for row in skills],
        "skillDetails": skills,
        "interests": [row["interest"] for row in interests],
        "educationEntries": [{**row, "id": str(row["id"])} for row in education],
        "projects": [{**row, "id": str(row["id"])} for row in projects],
        "certifications": [{**row, "id": str(row["id"])} for row in certifications],
    })
    return user


def replace_profile_rows(cursor, table, user_id, entries):
    definitions = {
        "educationEntries": (
            "user_education", ("school", "degree", "fieldOfStudy", "graduationYear"),
            "INSERT INTO user_education (user_id, school, degree, field_of_study, graduation_year) VALUES (%s, %s, %s, %s, %s)",
            lambda item: (item.get("school") or "", item.get("degree") or "", item.get("fieldOfStudy"), item.get("graduationYear")),
            lambda item: bool(item.get("school") or item.get("degree")),
        ),
        "projects": (
            "user_projects", ("title", "description", "techStack", "projectUrl"),
            "INSERT INTO user_projects (user_id, title, description, tech_stack, project_url) VALUES (%s, %s, %s, %s, %s)",
            lambda item: (item.get("title") or "Untitled project", item.get("description"), item.get("techStack"), item.get("projectUrl")),
            lambda item: bool(item.get("title") or item.get("description")),
        ),
        "certifications": (
            "user_certifications", ("name", "issuer", "issueYear", "credentialUrl"),
            "INSERT INTO user_certifications (user_id, name, issuer, issue_year, credential_url) VALUES (%s, %s, %s, %s, %s)",
            lambda item: (item.get("name"), item.get("issuer"), item.get("issueYear"), item.get("credentialUrl")),
            lambda item: bool(item.get("name")),
        ),
    }
    sql_table, _keys, insert_sql, values_for, keep = definitions[table]
    cursor.execute(f"DELETE FROM {sql_table} WHERE user_id = %s", (user_id,))
    for item in entries:
        if keep(item):
            cursor.execute(insert_sql, (user_id, *values_for(item)))


def create_app():
    app = Flask(__name__, static_folder=None)
    app.static_folder = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "dist"))
    app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024
    allowed_origins = [item.strip() for item in os.getenv(
        "FRONTEND_ORIGIN",
        "https://careerpath-olxt.onrender.com,https://careerpath-ywon.onrender.com",
    ).split(",") if item.strip()]

    @app.before_request
    def enforce_origin():
        origin = request.headers.get("Origin")
        if not origin:
            return None
        forwarded_proto = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip()
        forwarded_host = request.headers.get("X-Forwarded-Host", request.host).split(",")[0].strip()
        host_origin = f"{forwarded_proto}://{forwarded_host}".lower()
        local_origin = bool(re.fullmatch(r"https?://(localhost|127\.0\.0\.1)(:\d+)?", origin, re.I)) and os.getenv("APP_ENV", "development") != "production"
        same_host = origin.lower().rstrip("/") == host_origin
        if origin not in allowed_origins and not local_origin and not same_host:
            raise ApiError(403, "This request origin is not allowed.", "CORS_ORIGIN_DENIED")

    @app.after_request
    def add_security_headers(response):
        origin = request.headers.get("Origin")
        forwarded_proto = request.headers.get("X-Forwarded-Proto", request.scheme).split(",")[0].strip()
        forwarded_host = request.headers.get("X-Forwarded-Host", request.host).split(",")[0].strip()
        same_host = origin and origin.lower().rstrip("/") == f"{forwarded_proto}://{forwarded_host}".lower()
        local_origin = bool(origin and re.fullmatch(r"https?://(localhost|127\.0\.0.1)(:\d+)?", origin, re.I)) and os.getenv("APP_ENV", "development") != "production"
        if origin and (origin in allowed_origins or same_host or local_origin):
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Credentials"] = "true"
            response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.errorhandler(ApiError)
    def handle_api_error(error):
        return jsonify({"success": False, "error": {
            "code": error.code, "message": error.args[0],
            **({"details": error.details} if error.details else {}),
        }}), error.status

    @app.errorhandler(BadRequest)
    def handle_bad_request(_error):
        return jsonify({"success": False, "error": {"code": "INVALID_JSON", "message": "Request body must be valid JSON."}}), 400

    @app.errorhandler(RequestEntityTooLarge)
    def handle_too_large(_error):
        return jsonify({"success": False, "error": {"code": "PAYLOAD_TOO_LARGE", "message": "Request body is too large."}}), 413

    @app.errorhandler(404)
    def handle_not_found(_error):
        return jsonify({"success": False, "error": {"code": "NOT_FOUND", "message": "API endpoint was not found."}}), 404

    @app.errorhandler(HTTPException)
    def handle_http_error(error):
        return jsonify({"success": False, "error": {"code": "REQUEST_FAILED", "message": error.description}}), error.code

    @app.errorhandler(mysql.connector.Error)
    def handle_database_error(error):
        if error.errno == 1062:
            return jsonify({"success": False, "error": {"code": "DUPLICATE_ENTRY", "message": "A record with that value already exists."}}), 409
        if error.errno == 1452:
            return jsonify({"success": False, "error": {"code": "RELATED_RECORD_NOT_FOUND", "message": "A related record was not found."}}), 404
        app.logger.error("Database request failed: %s", error)
        return jsonify({"success": False, "error": {"code": "DATABASE_UNAVAILABLE", "message": "Database is not configured or unavailable."}}), 503

    @app.errorhandler(Exception)
    def handle_unexpected_error(error):
        app.logger.exception("Unhandled API error", exc_info=error)
        return jsonify({"success": False, "error": {"code": "INTERNAL_ERROR", "message": "An unexpected server error occurred."}}), 500

    @app.get("/api/health")
    def health():
        try:
            db.query("SELECT 1", fetch="one")
            return data({"status": "ok", "database": "connected"})
        except (mysql.connector.Error, RuntimeError) as error:
            app.logger.warning("Health check database unavailable: %s", error)
            return data({"status": "degraded", "database": "unavailable"})

    @app.post("/api/auth/register")
    def register():
        auth_rate_limit()
        payload = body()
        name = required_text(payload.get("name"), "Name", 2, 120)
        email = required_text(payload.get("email"), "Email", 3, 254).lower()
        password = payload.get("password")
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise ApiError(422, "Enter a valid email address.", "VALIDATION_ERROR")
        if not isinstance(password, str) or not 8 <= len(password) <= 128 or not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
            raise ApiError(422, "Password must be 8–128 characters and include at least one letter and one number.", "VALIDATION_ERROR")
        skills, interests = payload.get("skills", []), payload.get("interests", [])
        if not isinstance(skills, list) or len(skills) > 40 or not isinstance(interests, list) or len(interests) > 20:
            raise ApiError(422, "Skills or interests have an invalid format.", "VALIDATION_ERROR")
        password_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12)).decode()
        with db.transaction() as cursor:
            cursor.execute("SELECT id FROM users WHERE email = %s LIMIT 1", (email,))
            if cursor.fetchone():
                raise ApiError(409, "An account with this email already exists.", "EMAIL_IN_USE")
            cursor.execute("INSERT INTO users (full_name, email, password_hash, role) VALUES (%s, %s, %s, 'student')", (name, email, password_hash))
            user_id = cursor.lastrowid
            cursor.execute("INSERT INTO user_profiles (user_id, education_level, qualifications) VALUES (%s, %s, %s)", (user_id, payload.get("education"), payload.get("qualifications")))
            replace_skills(cursor, user_id, skills)
            replace_interests(cursor, user_id, interests)
            cursor.execute("INSERT INTO user_activities (user_id, activity_type, title, details) VALUES (%s, %s, %s, %s)", (user_id, "account_created", "Joined CareerPath", "Created student account"))
        user = {"id": user_id, "name": name, "email": email, "role": "student"}
        response, status = data({"user": user}, 201)
        set_session_cookie(response, make_token(user))
        return response, status

    @app.post("/api/auth/login")
    def login():
        auth_rate_limit()
        payload = body()
        email = required_text(payload.get("email"), "Email", 3, 254).lower()
        password = payload.get("password")
        if not isinstance(password, str) or not password or len(password) > 128:
            raise ApiError(422, "Enter your password.", "VALIDATION_ERROR")
        user = db.query("SELECT id, full_name, email, password_hash, role, is_active FROM users WHERE email = %s LIMIT 1", (email,), fetch="one")
        if not user or not user["is_active"] or not bcrypt.checkpw(password.encode(), user["password_hash"].encode()):
            raise ApiError(401, "Email or password is incorrect.", "INVALID_CREDENTIALS")
        public_user = {"id": user["id"], "name": user["full_name"], "email": user["email"], "role": user["role"]}
        response, status = data({"user": public_user})
        set_session_cookie(response, make_token(public_user))
        return response, status

    @app.post("/api/auth/logout")
    def logout():
        response, status = data({"loggedOut": True})
        set_session_cookie(response)
        return response, status

    @app.get("/api/auth/me")
    @authenticate
    def current_user():
        return data({"user": {key: g.user[key] for key in ("id", "name", "email", "role")}})

    @app.patch("/api/auth/password")
    @authenticate
    def change_password():
        payload = body()
        current, new = payload.get("currentPassword"), payload.get("newPassword")
        if not isinstance(current, str) or not current:
            raise ApiError(422, "Enter your current password.", "VALIDATION_ERROR")
        if not isinstance(new, str) or not 8 <= len(new) <= 128 or not re.search(r"[A-Za-z]", new) or not re.search(r"\d", new):
            raise ApiError(422, "Password must be 8–128 characters and include at least one letter and one number.", "VALIDATION_ERROR")
        row = db.query("SELECT password_hash FROM users WHERE id = %s", (g.user["id"],), fetch="one")
        if not row or not bcrypt.checkpw(current.encode(), row["password_hash"].encode()):
            raise ApiError(400, "Current password is incorrect.", "CURRENT_PASSWORD_INVALID")
        db.query("UPDATE users SET password_hash = %s WHERE id = %s", (bcrypt.hashpw(new.encode(), bcrypt.gensalt(rounds=12)).decode(), g.user["id"]), fetch="write")
        log_activity(g.user["id"], "password_changed", "Updated account password")
        return data({"passwordChanged": True})

    @app.post("/api/auth/forgot-password")
    def forgot_password():
        auth_rate_limit()
        email = required_text(body().get("email"), "Email", 3, 254).lower()
        user = db.query("SELECT id, is_active FROM users WHERE email = %s LIMIT 1", (email,), fetch="one")
        result = {"requested": True, "message": "If an active account matches that email, a password reset code has been generated."}
        if user and user["is_active"]:
            raw_token = secrets.token_hex(4).upper()
            token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
            with db.transaction() as cursor:
                cursor.execute("DELETE FROM password_reset_tokens WHERE user_id = %s AND used_at IS NULL", (user["id"],))
                cursor.execute(
                    "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (%s, %s, DATE_ADD(NOW(), INTERVAL 15 MINUTE))",
                    (user["id"], token_hash),
                )
            result["expiresInMinutes"] = 15
            if os.getenv("APP_ENV", "development") != "production" or os.getenv("ALLOW_DEMO_PASSWORD_RESET") == "true":
                result["devResetCode"] = raw_token
        return data(result)

    @app.post("/api/auth/reset-password")
    def reset_password():
        auth_rate_limit()
        payload = body()
        email = required_text(payload.get("email"), "Email", 3, 254).lower()
        token = required_text(payload.get("token"), "Reset code", 4, 128).upper()
        new_password = payload.get("newPassword")
        if not isinstance(new_password, str) or not 8 <= len(new_password) <= 128 or not re.search(r"[A-Za-z]", new_password) or not re.search(r"\d", new_password):
            raise ApiError(422, "Password must be 8–128 characters and include at least one letter and one number.", "VALIDATION_ERROR")
        token_hash = hashlib.sha256(token.encode()).hexdigest()
        password_hash = bcrypt.hashpw(new_password.encode(), bcrypt.gensalt(rounds=12)).decode()
        with db.transaction() as cursor:
            cursor.execute(
                """SELECT t.id AS token_id, u.id AS user_id FROM password_reset_tokens t
                JOIN users u ON u.id = t.user_id WHERE u.email = %s AND u.is_active = TRUE
                AND t.token_hash = %s AND t.used_at IS NULL AND t.expires_at > NOW() LIMIT 1 FOR UPDATE""",
                (email, token_hash),
            )
            match = cursor.fetchone()
            if not match:
                raise ApiError(400, "Reset code is invalid or has expired.", "INVALID_RESET_TOKEN")
            cursor.execute("UPDATE users SET password_hash = %s WHERE id = %s", (password_hash, match["user_id"]))
            cursor.execute("UPDATE password_reset_tokens SET used_at = NOW() WHERE id = %s", (match["token_id"],))
            cursor.execute("INSERT INTO user_activities (user_id, activity_type, title, details) VALUES (%s, %s, %s, %s)", (match["user_id"], "password_reset", "Reset account password", "Password updated via reset flow"))
        return data({"passwordReset": True})

    @app.get("/api/profile")
    @authenticate
    def get_profile():
        return data({"profile": profile_for(g.user["id"])})

    @app.put("/api/profile")
    @authenticate
    def update_profile():
        payload = body()
        user_id = g.user["id"]
        allowed = {
            "education": "education_level", "experience": "experience_level", "qualifications": "qualifications",
            "preferredCareerId": "preferred_career_id", "preferredLocation": "preferred_location", "phone": "phone",
            "headline": "headline", "bio": "bio", "avatarUrl": "avatar_url", "linkedinUrl": "linkedin_url",
            "githubUrl": "github_url", "portfolioUrl": "portfolio_url", "resumeSummary": "resume_summary",
        }
        experience = payload.get("experience")
        if experience is not None and experience not in ("Entry", "Mid", "Senior"):
            raise ApiError(422, "Experience must be Entry, Mid, or Senior.", "VALIDATION_ERROR")
        avatar = payload.get("avatarUrl")
        if avatar not in (None, "") and (not isinstance(avatar, str) or len(avatar) > 900000 or not re.fullmatch(r"data:image/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+", avatar, re.I)):
            raise ApiError(422, "Profile picture must be a PNG, JPEG, or WebP image under 650 KB.", "INVALID_AVATAR")
        with db.transaction() as cursor:
            if "name" in payload:
                cursor.execute("UPDATE users SET full_name = %s WHERE id = %s", (required_text(payload["name"], "Name", 2, 120), user_id))
            if "email" in payload:
                email = required_text(payload["email"], "Email", 3, 254).lower()
                if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
                    raise ApiError(422, "Enter a valid email address.", "VALIDATION_ERROR")
                cursor.execute("UPDATE users SET email = %s WHERE id = %s", (email, user_id))
            cursor.execute("INSERT IGNORE INTO user_profiles (user_id) VALUES (%s)", (user_id,))
            assignments, values = [], []
            for key, column in allowed.items():
                if key in payload:
                    value = payload[key]
                    if key == "preferredCareerId" and value:
                        value = identifier(value, key)
                    assignments.append(f"{column} = %s")
                    values.append(value or None)
            if assignments:
                cursor.execute(f"UPDATE user_profiles SET {', '.join(assignments)} WHERE user_id = %s", (*values, user_id))
            if "skills" in payload:
                if not isinstance(payload["skills"], list) or len(payload["skills"]) > 40:
                    raise ApiError(422, "Skills must be an array of at most 40 items.", "VALIDATION_ERROR")
                replace_skills(cursor, user_id, payload["skills"])
            if "interests" in payload:
                if not isinstance(payload["interests"], list) or len(payload["interests"]) > 20:
                    raise ApiError(422, "Interests must be an array of at most 20 items.", "VALIDATION_ERROR")
                replace_interests(cursor, user_id, payload["interests"])
            for key in ("educationEntries", "projects", "certifications"):
                if key in payload:
                    if not isinstance(payload[key], list):
                        raise ApiError(422, f"{key} must be an array.", "VALIDATION_ERROR")
                    replace_profile_rows(cursor, key, user_id, payload[key])
            cursor.execute("INSERT INTO user_activities (user_id, activity_type, title) VALUES (%s, %s, %s)", (user_id, "profile_updated", "Updated career profile"))
        profile = profile_for(user_id)
        checks = (
            bool(profile.get("name")), bool(profile.get("education") or profile["educationEntries"]),
            bool(profile.get("headline") or profile.get("bio") or profile.get("qualifications")),
            bool(profile["skills"]), bool(profile["interests"]),
            bool(profile.get("preferred_location") or profile.get("preferred_career_id")),
            bool(profile["projects"] or profile["certifications"] or profile.get("resumeSummary")),
        )
        completion = round(sum(checks) / len(checks) * 100)
        db.query("UPDATE user_profiles SET profile_completion = %s WHERE user_id = %s", (completion, user_id), fetch="write")
        profile["profile_completion"] = completion
        return data({"profile": profile})

    @app.get("/api/skills")
    def list_skills():
        return data({"skills": db.query("SELECT id, name FROM skills ORDER BY name")})

    def list_careers():
        careers = db.query(
            """SELECT id, slug, title, category, description, salary_range AS salary,
            growth_outlook AS growth, experience_levels AS experience, interests,
            education_requirements AS educationRequirements, opportunities, certifications
            FROM careers WHERE is_active = TRUE ORDER BY title"""
        )
        career_skills = db.query(
            "SELECT cs.career_id, s.name, cs.weight FROM career_skills cs JOIN skills s ON s.id = cs.skill_id ORDER BY s.name"
        )
        roadmaps = db.query("SELECT id, career_id, title, description FROM learning_roadmaps")
        steps = db.query(
            """SELECT id, roadmap_id, phase, skill_category AS category, title, description,
            duration, resource_url AS resource, position FROM roadmap_steps ORDER BY roadmap_id, position"""
        )
        for career in careers:
            roadmap = next((item for item in roadmaps if item["career_id"] == career["id"]), None)
            career_id = career["id"]
            career.update({
                "id": str(career_id),
                "skills": [{"name": item["name"], "weight": item["weight"]} for item in career_skills if item["career_id"] == career_id],
                "interests": parse_json(career["interests"], []),
                "experience": parse_json(career["experience"], []),
                "opportunities": parse_json(career["opportunities"], []),
                "certifications": parse_json(career["certifications"], []),
                "roadmapId": str(roadmap["id"]) if roadmap else None,
                "roadmapSteps": [
                    {
                        "id": str(step["id"]), "phase": step["phase"], "category": step["category"],
                        "title": step["title"], "description": step["description"],
                        "duration": step["duration"], "resource": step["resource"],
                    }
                    for step in steps if roadmap and step["roadmap_id"] == roadmap["id"]
                ],
            })
        return careers

    @app.get("/api/careers")
    def careers_endpoint():
        return data({"careers": list_careers()})

    @app.post("/api/careers/recommendations")
    @authenticate
    def recommend_careers():
        payload = body()
        profile = profile_for(g.user["id"])
        inputs = {
            "skills": payload.get("skills", profile["skills"]),
            "interests": payload.get("interests", profile["interests"]),
            "education": payload.get("education", profile.get("education")),
            "experience": payload.get("experience", profile.get("experience")),
        }
        if not isinstance(inputs["skills"], list) or not isinstance(inputs["interests"], list):
            raise ApiError(422, "Skills and interests must be arrays.", "VALIDATION_ERROR")
        if not inputs["skills"] and not inputs["interests"]:
            raise ApiError(422, "Add at least one skill or interest to request recommendations.", "PROFILE_INCOMPLETE")
        results = sorted((score_career(item, inputs) for item in list_careers()), key=lambda item: item["score"], reverse=True)
        stored_results = [
            {key: item[key] for key in ("id", "score", "matchedSkills", "missingSkills", "interestsMatched", "explanation")}
            for item in results
        ]
        result = db.query(
            "INSERT INTO career_assessments (user_id, inputs, recommendations) VALUES (%s, %s, %s)",
            (g.user["id"], json.dumps(inputs), json.dumps(stored_results)),
            fetch="write",
        )
        top = results[0] if results else None
        log_activity(g.user["id"], "career_assessment", "Completed career assessment", f"Top match: {top['title']} ({top['score']}%)" if top else None)
        return data({"id": result["lastrowid"], "inputs": inputs, "results": results, "createdAt": datetime.now(timezone.utc), "algorithm": "rule-based"}, 201)

    @app.get("/api/careers/assessments")
    @authenticate
    def career_assessments():
        page, limit = page_args(10, 50)
        total = db.query("SELECT COUNT(*) AS total FROM career_assessments WHERE user_id = %s", (g.user["id"],), fetch="one")["total"]
        rows = db.query(
            "SELECT id, inputs, recommendations, created_at FROM career_assessments WHERE user_id = %s ORDER BY created_at DESC LIMIT %s OFFSET %s",
            (g.user["id"], limit, (page - 1) * limit),
        )
        for row in rows:
            row["inputs"] = parse_json(row["inputs"], {})
            row["recommendations"] = parse_json(row["recommendations"], [])
        return data({"items": rows, "total": total, "page": page, "limit": limit})

    def map_job(row):
        return {
            **row,
            "id": str(row["id"]),
            "careerId": str(row["career_id"]) if row.get("career_id") else None,
            "type": row["job_type"],
            "workMode": row["work_mode"],
            "experienceLevel": row.get("experience_level") or "Entry",
            "remote": row["work_mode"] == "Remote",
            "salary": row.get("salary_range") or "Not provided",
            "posted": row["created_at"],
            "skills": row.get("skills") or [],
            "isDemo": bool(row.get("is_demo")),
            "isActive": bool(row.get("is_active")),
        }

    job_select = """SELECT j.id, j.title, j.company, j.location, j.job_type, j.work_mode,
        j.experience_level, j.salary_range, j.description, j.career_id, j.application_deadline,
        j.is_demo, j.is_active, j.created_at, c.slug AS career_slug, COALESCE(c.category, 'Other') AS category,
        GROUP_CONCAT(DISTINCT s.name ORDER BY s.name SEPARATOR '|||') AS skill_names
        FROM jobs j LEFT JOIN careers c ON c.id = j.career_id
        LEFT JOIN job_skills js ON js.job_id = j.id LEFT JOIN skills s ON s.id = js.skill_id"""

    def job_filters(include_inactive=False):
        where, params = ([] if include_inactive else ["j.is_active = TRUE"]), []
        q = request.args.get("q", "").strip()
        for key in ("q", "title", "location"):
            value = request.args.get(key, "").strip()
            if not value:
                continue
            pattern = f"%{value}%"
            if key == "q":
                where.append("(j.title LIKE %s OR j.company LIKE %s OR j.description LIKE %s OR EXISTS (SELECT 1 FROM job_skills x JOIN skills y ON y.id=x.skill_id WHERE x.job_id=j.id AND y.name LIKE %s))")
                params.extend([pattern] * 4)
            elif key == "title":
                where.append("j.title LIKE %s")
                params.append(pattern)
            else:
                where.append("j.location LIKE %s")
                params.append(pattern)
        for key, column in (("jobType", "j.job_type"), ("workMode", "j.work_mode"), ("experience", "j.experience_level"), ("category", "c.category")):
            value = request.args.get(key)
            if value:
                where.append(f"{column} = %s")
                params.append(value.strip())
        skill = request.args.get("skill", "").strip()
        if skill:
            where.append("EXISTS (SELECT 1 FROM job_skills fs JOIN skills sk ON sk.id=fs.skill_id WHERE fs.job_id=j.id AND sk.name LIKE %s)")
            params.append(f"%{skill}%")
        return (" WHERE " + " AND ".join(where)) if where else "", params

    def list_jobs(include_inactive=False):
        page, limit = page_args(12, 50)
        clause, params = job_filters(include_inactive)
        count = db.query(
            f"SELECT COUNT(DISTINCT j.id) AS total FROM jobs j LEFT JOIN careers c ON c.id = j.career_id{clause}",
            params,
            fetch="one",
        )["total"]
        rows = db.query(
            f"{job_select}{clause} GROUP BY j.id ORDER BY j.created_at DESC, j.id DESC LIMIT %s OFFSET %s",
            (*params, limit, (page - 1) * limit),
        )
        for row in rows:
            row["skills"] = row.pop("skill_names").split("|||") if row.get("skill_names") else []
        return {"items": [map_job(row) for row in rows], "total": count, "page": page, "limit": limit}

    def get_job(job_id, include_inactive=False):
        active = "" if include_inactive else " AND j.is_active = TRUE"
        rows = db.query(f"{job_select} WHERE j.id = %s{active} GROUP BY j.id LIMIT 1", (job_id,))
        if not rows:
            raise ApiError(404, "Job listing was not found.", "JOB_NOT_FOUND")
        row = rows[0]
        row["skills"] = row.pop("skill_names").split("|||") if row.get("skill_names") else []
        return map_job(row)

    def replace_job_skills(cursor, job_id, skills):
        cursor.execute("DELETE FROM job_skills WHERE job_id = %s", (job_id,))
        for name in dict.fromkeys(skills):
            name = required_text(name, "Skill", 1, 100)
            cursor.execute("INSERT INTO skills (name) VALUES (%s) ON DUPLICATE KEY UPDATE name = VALUES(name)", (name,))
            cursor.execute("SELECT id FROM skills WHERE name = %s", (name,))
            cursor.execute("INSERT INTO job_skills (job_id, skill_id) VALUES (%s, %s)", (job_id, cursor.fetchone()["id"]))

    @app.get("/api/jobs")
    def public_jobs():
        return data(list_jobs())

    @app.get("/api/jobs/<int:job_id>")
    def job_detail(job_id):
        return data({"job": get_job(job_id)})

    @app.post("/api/jobs")
    @authenticate
    @admin_only
    def create_job():
        payload = body()
        title = required_text(payload.get("title"), "Title", 2, 180)
        company = required_text(payload.get("company"), "Company", 2, 180)
        location = required_text(payload.get("location"), "Location", 2, 180)
        job_type = payload.get("jobType")
        work_mode = payload.get("workMode")
        description = required_text(payload.get("description"), "Description", 5, 8000)
        skills = payload.get("skills")
        if job_type not in ("Full-time", "Part-time", "Contract", "Internship", "Temporary") or work_mode not in ("On-site", "Hybrid", "Remote"):
            raise ApiError(422, "Job type or work mode is invalid.", "VALIDATION_ERROR")
        if not isinstance(skills, list) or len(skills) > 30:
            raise ApiError(422, "Skills must be an array of at most 30 items.", "VALIDATION_ERROR")
        with db.transaction() as cursor:
            cursor.execute(
                """INSERT INTO jobs (title, company, location, job_type, work_mode, experience_level,
                salary_range, description, career_id, application_deadline, is_demo, is_active, created_by)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (title, company, location, job_type, work_mode, payload.get("experienceLevel", "Entry"),
                 payload.get("salaryRange") or None, description, payload.get("careerId") or None,
                 payload.get("applicationDeadline") or None, bool(payload.get("isDemo")), payload.get("isActive") is not False, g.user["id"]),
            )
            job_id = cursor.lastrowid
            replace_job_skills(cursor, job_id, skills)
        return data({"job": get_job(job_id, True)}, 201)

    @app.put("/api/jobs/<int:job_id>")
    @authenticate
    @admin_only
    def edit_job(job_id):
        payload = body()
        columns = {
            "title": "title", "company": "company", "location": "location", "jobType": "job_type",
            "workMode": "work_mode", "experienceLevel": "experience_level", "salaryRange": "salary_range",
            "description": "description", "careerId": "career_id", "applicationDeadline": "application_deadline",
            "isDemo": "is_demo", "isActive": "is_active",
        }
        with db.transaction() as cursor:
            cursor.execute("SELECT id FROM jobs WHERE id = %s FOR UPDATE", (job_id,))
            if not cursor.fetchone():
                raise ApiError(404, "Job listing was not found.", "JOB_NOT_FOUND")
            changes = [(column, payload[key]) for key, column in columns.items() if key in payload]
            if changes:
                assignments = ", ".join(f"{column} = %s" for column, _ in changes)
                cursor.execute(f"UPDATE jobs SET {assignments} WHERE id = %s", (*[value or None if value == "" else value for _, value in changes], job_id))
            if "skills" in payload:
                if not isinstance(payload["skills"], list) or len(payload["skills"]) > 30:
                    raise ApiError(422, "Skills must be an array of at most 30 items.", "VALIDATION_ERROR")
                replace_job_skills(cursor, job_id, payload["skills"])
        return data({"job": get_job(job_id, True)})

    @app.delete("/api/jobs/<int:job_id>")
    @authenticate
    @admin_only
    def delete_job(job_id):
        result = db.query("UPDATE jobs SET is_active = FALSE WHERE id = %s", (job_id,), fetch="write")
        if not result["rowcount"]:
            raise ApiError(404, "Job listing was not found.", "JOB_NOT_FOUND")
        return data({"deleted": True})

    @app.get("/api/jobs/saved")
    @authenticate
    def saved_jobs_legacy():
        return data({"jobs": saved_jobs_for(g.user["id"])})

    def saved_jobs_for(user_id):
        rows = db.query(
            f"{job_select} JOIN saved_jobs sj ON sj.job_id = j.id WHERE sj.user_id = %s AND j.is_active = TRUE GROUP BY j.id ORDER BY MAX(sj.created_at) DESC, j.id DESC",
            (user_id,),
        )
        for row in rows:
            row["skills"] = row.pop("skill_names").split("|||") if row.get("skill_names") else []
        return [map_job(row) for row in rows]

    def save_job(user_id, job_id):
        job = get_job(job_id)
        result = db.query("INSERT IGNORE INTO saved_jobs (user_id, job_id) VALUES (%s, %s)", (user_id, job_id), fetch="write")
        if result["rowcount"]:
            log_activity(user_id, "job_saved", f"Saved {job['title']}", f"{job['company']} · {job['location']}")

    @app.get("/api/saved-jobs")
    @authenticate
    def list_saved_jobs():
        return data({"jobs": saved_jobs_for(g.user["id"])})

    @app.post("/api/saved-jobs/<int:job_id>")
    @app.post("/api/jobs/saved/<int:job_id>")
    @authenticate
    def save_job_endpoint(job_id):
        save_job(g.user["id"], job_id)
        return data({"saved": True}, 201)

    @app.delete("/api/saved-jobs/<int:job_id>")
    @app.delete("/api/jobs/saved/<int:job_id>")
    @authenticate
    def unsave_job_endpoint(job_id):
        db.query("DELETE FROM saved_jobs WHERE user_id = %s AND job_id = %s", (g.user["id"], job_id), fetch="write")
        return data({"saved": False})

    @app.get("/api/applications")
    @authenticate
    def list_applications():
        page, limit = page_args(20, 50)
        total = db.query("SELECT COUNT(*) AS total FROM applications WHERE user_id = %s", (g.user["id"],), fetch="one")["total"]
        rows = db.query(
            """SELECT a.id, a.job_id, a.status, a.cover_letter, a.notes, a.applied_at, a.updated_at,
            j.title, j.company, j.location, j.job_type, j.work_mode, j.experience_level
            FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.user_id = %s
            ORDER BY a.applied_at DESC LIMIT %s OFFSET %s""",
            (g.user["id"], limit, (page - 1) * limit),
        )
        ids = [row["id"] for row in rows]
        histories = {}
        if ids:
            marks = ", ".join(["%s"] * len(ids))
            history = db.query(
                f"SELECT id, application_id, status, note, created_at FROM application_history WHERE application_id IN ({marks}) ORDER BY created_at DESC, id DESC",
                tuple(ids),
            )
            for item in history:
                histories.setdefault(str(item["application_id"]), []).append({
                    "id": str(item["id"]), "status": item["status"], "note": item["note"] or "", "createdAt": item["created_at"],
                })
        items = []
        for row in rows:
            items.append({
                "id": str(row["id"]), "jobId": str(row["job_id"]), "status": row["status"],
                "appliedDate": str(row["applied_at"])[:10], "updatedAt": row["updated_at"],
                "coverLetter": row["cover_letter"], "notes": row["notes"] or "",
                "history": histories.get(str(row["id"]), []),
                "job": {
                    "id": str(row["job_id"]), "title": row["title"], "company": row["company"],
                    "location": row["location"], "type": row["job_type"], "workMode": row["work_mode"],
                    "experienceLevel": row["experience_level"] or "Entry",
                },
            })
        return data({"items": items, "total": total, "page": page, "limit": limit})

    @app.post("/api/applications")
    @authenticate
    def create_application():
        payload = body()
        job_id = identifier(payload.get("jobId"), "jobId")
        job = db.query("SELECT id, title, company FROM jobs WHERE id = %s AND is_active = TRUE", (job_id,), fetch="one")
        if not job:
            raise ApiError(404, "This job listing is not available.", "JOB_NOT_FOUND")
        with db.transaction() as cursor:
            cursor.execute(
                "INSERT INTO applications (user_id, job_id, cover_letter, notes) VALUES (%s, %s, %s, %s)",
                (g.user["id"], job_id, payload.get("coverLetter") or None, payload.get("notes") or None),
            )
            application_id = cursor.lastrowid
            note = f"Applied · {payload['notes'][:200]}" if payload.get("notes") else "Application submitted"
            cursor.execute(
                "INSERT INTO application_history (application_id, status, note, changed_by) VALUES (%s, 'Applied', %s, %s)",
                (application_id, note, g.user["id"]),
            )
            cursor.execute(
                "INSERT INTO user_activities (user_id, activity_type, title, details) VALUES (%s, %s, %s, %s)",
                (g.user["id"], "application_submitted", f"Applied to {job['title']}", job["company"]),
            )
        return data({
            "id": str(application_id), "jobId": str(job_id), "status": "Applied",
            "appliedDate": date.today().isoformat(), "notes": payload.get("notes") or "",
            "history": [{"id": "initial", "status": "Applied", "note": "Application submitted", "createdAt": datetime.now(timezone.utc)}],
        }, 201)

    @app.patch("/api/applications/<int:application_id>")
    @authenticate
    def update_application(application_id):
        payload = body()
        valid_statuses = ("Applied", "Under Review", "Shortlisted", "Interview", "Rejected", "Selected")
        if "status" in payload and payload["status"] not in valid_statuses:
            raise ApiError(422, "Application status is invalid.", "VALIDATION_ERROR")
        with db.transaction() as cursor:
            cursor.execute(
                """SELECT a.id, a.status, a.notes, j.title, j.company FROM applications a
                JOIN jobs j ON j.id = a.job_id WHERE a.id = %s AND a.user_id = %s LIMIT 1 FOR UPDATE""",
                (application_id, g.user["id"]),
            )
            current = cursor.fetchone()
            if not current:
                raise ApiError(404, "Application was not found.", "APPLICATION_NOT_FOUND")
            next_status = payload.get("status", current["status"])
            next_notes = payload.get("notes", current["notes"])
            cursor.execute(
                "UPDATE applications SET status = %s, notes = %s WHERE id = %s AND user_id = %s",
                (next_status, next_notes or None, application_id, g.user["id"]),
            )
            if "status" in payload or payload.get("historyNote"):
                cursor.execute(
                    "INSERT INTO application_history (application_id, status, note, changed_by) VALUES (%s, %s, %s, %s)",
                    (application_id, next_status, payload.get("historyNote") or f"Status updated to {next_status}", g.user["id"]),
                )
                cursor.execute(
                    "INSERT INTO user_activities (user_id, activity_type, title, details) VALUES (%s, %s, %s, %s)",
                    (g.user["id"], "application_updated", f"{current['title']} → {next_status}", current["company"]),
                )
            cursor.execute(
                "SELECT id, status, note, created_at FROM application_history WHERE application_id = %s ORDER BY created_at DESC, id DESC",
                (application_id,),
            )
            history = cursor.fetchall()
        return data({
            "id": str(application_id), "status": next_status, "notes": next_notes or "",
            "history": [{**item, "id": str(item["id"]), "note": item["note"] or "", "createdAt": item["created_at"]} for item in history],
        })

    @app.delete("/api/applications/<int:application_id>")
    @authenticate
    def delete_application(application_id):
        result = db.query("DELETE FROM applications WHERE id = %s AND user_id = %s", (application_id, g.user["id"]), fetch="write")
        if not result["rowcount"]:
            raise ApiError(404, "Application was not found.", "APPLICATION_NOT_FOUND")
        return data({"deleted": True})

    @app.get("/api/resumes")
    @authenticate
    def list_resumes():
        rows = db.query("SELECT id, title, content, created_at, updated_at FROM resumes WHERE user_id = %s ORDER BY updated_at DESC", (g.user["id"],))
        for row in rows:
            row["id"], row["content"] = str(row["id"]), parse_json(row["content"], {})
        return data({"resumes": rows})

    @app.post("/api/resumes")
    @authenticate
    def create_resume():
        payload = body()
        content = payload.get("content")
        title = payload.get("title") or "My resume"
        if not isinstance(content, dict):
            raise ApiError(422, "Resume content must be an object.", "VALIDATION_ERROR")
        title = required_text(title, "Title", 1, 120)
        result = db.query(
            "INSERT INTO resumes (user_id, title, content) VALUES (%s, %s, %s)",
            (g.user["id"], title, json.dumps(content)),
            fetch="write",
        )
        return data({"resume": {"id": str(result["lastrowid"]), "title": title, "content": content}}, 201)

    @app.get("/api/resumes/<int:resume_id>")
    @authenticate
    def get_resume(resume_id):
        row = db.query("SELECT id, title, content, created_at, updated_at FROM resumes WHERE id = %s AND user_id = %s", (resume_id, g.user["id"]), fetch="one")
        if not row:
            raise ApiError(404, "Resume was not found.", "RESUME_NOT_FOUND")
        row["id"], row["content"] = str(row["id"]), parse_json(row["content"], {})
        return data({"resume": row})

    @app.put("/api/resumes/<int:resume_id>")
    @authenticate
    def update_resume(resume_id):
        payload = body()
        if not isinstance(payload.get("content"), dict):
            raise ApiError(422, "Resume content must be an object.", "VALIDATION_ERROR")
        row = db.query("SELECT title FROM resumes WHERE id = %s AND user_id = %s", (resume_id, g.user["id"]), fetch="one")
        if not row:
            raise ApiError(404, "Resume was not found.", "RESUME_NOT_FOUND")
        title = required_text(payload["title"], "Title", 1, 120) if payload.get("title") else row["title"]
        db.query("UPDATE resumes SET title = %s, content = %s WHERE id = %s AND user_id = %s", (title, json.dumps(payload["content"]), resume_id, g.user["id"]), fetch="write")
        return data({"resume": {"id": str(resume_id), "title": title, "content": payload["content"]}})

    @app.delete("/api/resumes/<int:resume_id>")
    @authenticate
    def delete_resume(resume_id):
        result = db.query("DELETE FROM resumes WHERE id = %s AND user_id = %s", (resume_id, g.user["id"]), fetch="write")
        if not result["rowcount"]:
            raise ApiError(404, "Resume was not found.", "RESUME_NOT_FOUND")
        return data({"deleted": True})

    @app.get("/api/roadmaps")
    @authenticate
    def list_roadmaps():
        career_id = request.args.get("careerId")
        if career_id:
            career_id = identifier(career_id, "careerId")
        roadmaps = db.query(
            """SELECT r.id, r.title, r.description, r.career_id, c.title AS career, c.slug AS careerSlug
            FROM learning_roadmaps r JOIN careers c ON c.id = r.career_id
            WHERE (%s IS NULL OR r.career_id = %s) ORDER BY c.title""",
            (career_id, career_id),
        )
        steps = db.query(
            """SELECT s.id, s.roadmap_id, s.phase, s.skill_category, s.title, s.description,
            s.duration, s.resource_url, s.position, COALESCE(p.is_complete, FALSE) AS is_complete
            FROM roadmap_steps s LEFT JOIN user_roadmap_progress p
            ON p.step_id = s.id AND p.user_id = %s ORDER BY s.roadmap_id, s.position""",
            (g.user["id"],),
        )
        result = []
        durations = {"Beginner": "4–6 weeks", "Intermediate": "6–8 weeks", "Advanced": "6–10 weeks"}
        for roadmap in roadmaps:
            roadmap_steps = [step for step in steps if step["roadmap_id"] == roadmap["id"]]
            result.append({
                "id": str(roadmap["id"]), "careerId": str(roadmap["career_id"]),
                "careerSlug": roadmap["careerSlug"], "career": roadmap["career"],
                "title": roadmap["title"], "description": roadmap["description"],
                "phases": [{
                    "name": phase, "duration": durations[phase],
                    "topics": [{
                        "id": str(step["id"]), "category": step["skill_category"] or "Technical",
                        "title": step["title"], "description": step["description"], "duration": step["duration"],
                        "resource": step["resource_url"], "complete": bool(step["is_complete"]),
                    } for step in roadmap_steps if step["phase"] == phase],
                } for phase in ("Beginner", "Intermediate", "Advanced")],
            })
        return data({"roadmaps": result})

    @app.patch("/api/roadmaps/<int:roadmap_id>/steps/<int:step_id>")
    @authenticate
    def update_roadmap_step(roadmap_id, step_id):
        complete = body().get("complete")
        if not isinstance(complete, bool):
            raise ApiError(422, "Complete must be a boolean.", "VALIDATION_ERROR")
        step = db.query("SELECT id, title FROM roadmap_steps WHERE id = %s AND roadmap_id = %s", (step_id, roadmap_id), fetch="one")
        if not step:
            raise ApiError(404, "Roadmap step was not found.", "ROADMAP_STEP_NOT_FOUND")
        db.query(
            """INSERT INTO user_roadmap_progress (user_id, step_id, is_complete, completed_at)
            VALUES (%s, %s, %s, IF(%s, CURRENT_TIMESTAMP, NULL))
            ON DUPLICATE KEY UPDATE is_complete = VALUES(is_complete), completed_at = VALUES(completed_at)""",
            (g.user["id"], step_id, complete, complete),
            fetch="write",
        )
        if complete:
            log_activity(g.user["id"], "roadmap_step_completed", f'Completed "{step["title"]}"')
        return data({"stepId": str(step_id), "complete": complete})

    @app.get("/api/goals")
    @authenticate
    def list_goals():
        rows = db.query(
            """SELECT id, title, target_date AS targetDate, is_completed AS isCompleted, created_at AS createdAt
            FROM career_goals WHERE user_id = %s ORDER BY is_completed ASC, created_at DESC""",
            (g.user["id"],),
        )
        for row in rows:
            row["id"], row["isCompleted"] = str(row["id"]), bool(row["isCompleted"])
        return data({"goals": rows})

    @app.post("/api/goals")
    @authenticate
    def create_goal():
        payload = body()
        title = required_text(payload.get("title"), "Goal title", 2, 200)
        target = payload.get("targetDate") or None
        result = db.query("INSERT INTO career_goals (user_id, title, target_date) VALUES (%s, %s, %s)", (g.user["id"], title, target), fetch="write")
        log_activity(g.user["id"], "goal_created", f"Set goal: {title}")
        return data({"goal": {"id": str(result["lastrowid"]), "title": title, "targetDate": target, "isCompleted": False, "createdAt": datetime.now(timezone.utc)}}, 201)

    @app.patch("/api/goals/<int:goal_id>")
    @authenticate
    def update_goal(goal_id):
        payload = body()
        current = db.query("SELECT id, title, target_date, is_completed FROM career_goals WHERE id = %s AND user_id = %s", (goal_id, g.user["id"]), fetch="one")
        if not current:
            raise ApiError(404, "Career goal was not found.", "GOAL_NOT_FOUND")
        title = required_text(payload["title"], "Goal title", 2, 200) if "title" in payload else current["title"]
        target = payload.get("targetDate") if "targetDate" in payload else current["target_date"]
        completed = payload.get("isCompleted", bool(current["is_completed"]))
        if not isinstance(completed, bool):
            raise ApiError(422, "isCompleted must be a boolean.", "VALIDATION_ERROR")
        db.query("UPDATE career_goals SET title = %s, target_date = %s, is_completed = %s WHERE id = %s AND user_id = %s", (title, target or None, completed, goal_id, g.user["id"]), fetch="write")
        if completed and not current["is_completed"]:
            log_activity(g.user["id"], "goal_completed", f"Achieved goal: {title}")
        return data({"goal": {"id": str(goal_id), "title": title, "targetDate": target, "isCompleted": completed}})

    @app.delete("/api/goals/<int:goal_id>")
    @authenticate
    def delete_goal(goal_id):
        result = db.query("DELETE FROM career_goals WHERE id = %s AND user_id = %s", (goal_id, g.user["id"]), fetch="write")
        if not result["rowcount"]:
            raise ApiError(404, "Career goal was not found.", "GOAL_NOT_FOUND")
        return data({"deleted": True})

    @app.get("/api/activities")
    @authenticate
    def list_activities():
        try:
            limit = int(request.args.get("limit", 12))
        except ValueError:
            raise ApiError(422, "Limit must be an integer.", "VALIDATION_ERROR")
        if not 1 <= limit <= 30:
            raise ApiError(422, "Limit must be between 1 and 30.", "VALIDATION_ERROR")
        rows = db.query(
            """SELECT id, activity_type AS type, title, details, created_at AS createdAt
            FROM user_activities WHERE user_id = %s ORDER BY created_at DESC, id DESC LIMIT %s""",
            (g.user["id"], limit),
        )
        for row in rows:
            row["id"] = str(row["id"])
        return data({"activities": rows})

    @app.get("/api/admin/users")
    @authenticate
    @admin_only
    def admin_users():
        page, limit = page_args(20, 100)
        search = request.args.get("q", "").strip()
        term = f"%{search}%" if search else None
        total = db.query(
            "SELECT COUNT(*) AS total FROM users WHERE (%s IS NULL OR full_name LIKE %s OR email LIKE %s)",
            (term, term, term),
            fetch="one",
        )["total"]
        rows = db.query(
            """SELECT id, full_name AS name, email, role, is_active AS isActive, created_at AS createdAt
            FROM users WHERE (%s IS NULL OR full_name LIKE %s OR email LIKE %s)
            ORDER BY created_at DESC LIMIT %s OFFSET %s""",
            (term, term, term, limit, (page - 1) * limit),
        )
        for row in rows:
            row["id"], row["isActive"] = str(row["id"]), bool(row["isActive"])
        return data({"items": rows, "total": total, "page": page, "limit": limit})

    @app.patch("/api/admin/users/<int:user_id>")
    @authenticate
    @admin_only
    def update_admin_user(user_id):
        payload = body()
        if user_id == g.user["id"] and (payload.get("isActive") is False or payload.get("role") == "student"):
            raise ApiError(400, "You cannot deactivate or demote your own administrator account.", "SELF_ACCESS_CHANGE_NOT_ALLOWED")
        changes = []
        if "role" in payload:
            if payload["role"] not in ("student", "admin"):
                raise ApiError(422, "Role is invalid.", "VALIDATION_ERROR")
            changes.append(("role", payload["role"]))
        if "isActive" in payload:
            if not isinstance(payload["isActive"], bool):
                raise ApiError(422, "isActive must be a boolean.", "VALIDATION_ERROR")
            changes.append(("is_active", payload["isActive"]))
        if not changes:
            raise ApiError(422, "Provide a role or active-state change.", "NO_CHANGES")
        result = db.query(
            f"UPDATE users SET {', '.join(column + ' = %s' for column, _ in changes)} WHERE id = %s",
            (*[value for _, value in changes], user_id),
            fetch="write",
        )
        if not result["rowcount"]:
            exists = db.query("SELECT id FROM users WHERE id = %s", (user_id,), fetch="one")
            if not exists:
                raise ApiError(404, "User was not found.", "USER_NOT_FOUND")
        return data({"updated": True})

    @app.get("/api/admin/jobs")
    @authenticate
    @admin_only
    def admin_jobs():
        return data(list_jobs(include_inactive=True))

    @app.get("/api/admin/applications")
    @authenticate
    @admin_only
    def admin_applications():
        page, limit = page_args(30, 100)
        status_filter = request.args.get("status")
        statuses = ("Applied", "Under Review", "Shortlisted", "Interview", "Rejected", "Selected")
        if status_filter and status_filter not in statuses:
            raise ApiError(422, "Application status is invalid.", "VALIDATION_ERROR")
        total = db.query(
            "SELECT COUNT(*) AS total FROM applications WHERE (%s IS NULL OR status = %s)",
            (status_filter, status_filter),
            fetch="one",
        )["total"]
        rows = db.query(
            """SELECT a.id, a.user_id, u.full_name AS applicant, u.email, a.job_id,
            j.title, j.company, a.status, a.applied_at, a.updated_at FROM applications a
            JOIN users u ON u.id = a.user_id JOIN jobs j ON j.id = a.job_id
            WHERE (%s IS NULL OR a.status = %s) ORDER BY a.applied_at DESC LIMIT %s OFFSET %s""",
            (status_filter, status_filter, limit, (page - 1) * limit),
        )
        for row in rows:
            row["id"], row["user_id"], row["job_id"] = str(row["id"]), str(row["user_id"]), str(row["job_id"])
            row["userId"], row["jobId"] = row.pop("user_id"), row.pop("job_id")
        return data({"items": rows, "total": total, "page": page, "limit": limit})

    @app.patch("/api/admin/applications/<int:application_id>")
    @authenticate
    @admin_only
    def admin_update_application(application_id):
        status = body().get("status")
        if status not in ("Applied", "Under Review", "Shortlisted", "Interview", "Rejected", "Selected"):
            raise ApiError(422, "Application status is invalid.", "VALIDATION_ERROR")
        with db.transaction() as cursor:
            cursor.execute("UPDATE applications SET status = %s WHERE id = %s", (status, application_id))
            if not cursor.rowcount:
                raise ApiError(404, "Application was not found.", "APPLICATION_NOT_FOUND")
            cursor.execute(
                "INSERT INTO application_history (application_id, status, note, changed_by) VALUES (%s, %s, %s, %s)",
                (application_id, status, f"Updated by admin to {status}", g.user["id"]),
            )
        return data({"id": str(application_id), "status": status})

    @app.get("/api/admin/statistics")
    @authenticate
    @admin_only
    def admin_statistics():
        user_counts = db.query("SELECT role, COUNT(*) AS count FROM users GROUP BY role")
        application_counts = db.query("SELECT status, COUNT(*) AS count FROM applications GROUP BY status")
        popular = db.query(
            """SELECT c.id, c.title, COUNT(*) AS recommendations
            FROM career_assessments a
            JOIN JSON_TABLE(a.recommendations, '$[*]' COLUMNS (career_id VARCHAR(32) PATH '$.id')) r
            JOIN careers c ON c.id = r.career_id
            GROUP BY c.id, c.title ORDER BY recommendations DESC LIMIT 20"""
        )
        return data({"users": user_counts, "applications": application_counts, "popularCareers": popular})

    @app.route("/", defaults={"path": ""})
    @app.route("/<path:path>")
    def frontend(path):
        if path.startswith("api/"):
            raise ApiError(404, "API endpoint was not found.", "NOT_FOUND")
        if os.getenv("APP_ENV", "development") != "production":
            raise ApiError(404, "API endpoint was not found.", "NOT_FOUND")
        if app.static_folder and os.path.isfile(os.path.join(app.static_folder, path)):
            return send_from_directory(app.static_folder, path)
        if app.static_folder and os.path.isfile(os.path.join(app.static_folder, "index.html")):
            return send_from_directory(app.static_folder, "index.html")
        raise ApiError(404, "Page was not found.", "NOT_FOUND")

    return app


app = create_app()


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "4000")), debug=os.getenv("FLASK_DEBUG") == "true")
