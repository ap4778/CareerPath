import os

import bcrypt
from backend import db


def main():
    email = os.getenv("ADMIN_EMAIL", "").strip().lower()
    password = os.getenv("ADMIN_PASSWORD", "")
    if not email or len(password) < 12 or password == "change-this-before-creating-admin":
        raise RuntimeError("Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of at least 12 characters in backend/.env before running this script.")
    password_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12)).decode()
    db.query(
        """INSERT INTO users (full_name, email, password_hash, role)
        VALUES ('CareerPath Admin', %s, %s, 'admin')
        ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = 'admin', is_active = TRUE""",
        (email, password_hash),
        fetch="write",
    )
    db.query("INSERT IGNORE INTO user_profiles (user_id) SELECT id FROM users WHERE email = %s", (email,), fetch="write")
    print(f"Administrator account provisioned for {email}.")


if __name__ == "__main__":
    main()
