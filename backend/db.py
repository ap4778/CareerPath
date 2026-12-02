import os
from contextlib import contextmanager
from pathlib import Path

import mysql.connector
from dotenv import load_dotenv
from mysql.connector.pooling import MySQLConnectionPool


load_dotenv(Path(__file__).with_name(".env"))

_pool = None


def _database_pool():
    global _pool
    if _pool is not None:
        return _pool

    required = ("DB_HOST", "DB_NAME", "DB_USER")
    missing = [key for key in required if not os.getenv(key)]
    if missing:
        raise RuntimeError(f"Missing database configuration: {', '.join(missing)}")

    options = {
        "host": os.environ["DB_HOST"],
        "port": int(os.getenv("DB_PORT", "3306")),
        "database": os.environ["DB_NAME"],
        "user": os.environ["DB_USER"],
        "password": os.getenv("DB_PASSWORD", ""),
        "charset": "utf8mb4",
        "collation": "utf8mb4_unicode_ci",
        "pool_name": "careerpath",
        "pool_size": 10,
        "autocommit": False,
    }
    if os.getenv("DB_SSL", "").lower() == "true":
        options["ssl_disabled"] = False
        options["ssl_verify_cert"] = os.getenv("DB_SSL_REJECT_UNAUTHORIZED", "true").lower() != "false"
        ca_path = os.getenv("DB_SSL_CA")
        if ca_path:
            options["ssl_ca"] = ca_path
    _pool = MySQLConnectionPool(**options)
    return _pool


def query(sql, params=(), fetch="all"):
    connection = _database_pool().get_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        cursor.execute(sql, params)
        if fetch == "one":
            result = cursor.fetchone()
        elif fetch == "all":
            result = cursor.fetchall()
        else:
            result = {"rowcount": cursor.rowcount, "lastrowid": cursor.lastrowid}
        if cursor.with_rows:
            connection.rollback()
        else:
            connection.commit()
        return result
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()


@contextmanager
def transaction():
    connection = _database_pool().get_connection()
    cursor = connection.cursor(dictionary=True)
    try:
        yield cursor
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()
