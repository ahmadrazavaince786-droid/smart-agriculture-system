from contextlib import closing
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
import os
import sqlite3
import psycopg
from psycopg.rows import dict_row


class FarmConnection(psycopg.Connection):
    def execute(self, query, params=None, **kwargs):
        if isinstance(query, str):
            query = query.replace("?", "%s")
        return super().execute(query, params, **kwargs)

DATABASE = Path(__file__).with_name("farm-ledger.sqlite3")
CROPS = ["Potatoes", "Maize", "Rice", "Wheat", "Cotton"]
COSTS = ["Labour", "Spray", "Seed", "Fertilizer", "Machinery", "Fuel", "Irrigation",
         "Land rent", "Harvesting", "Transport", "Storage", "Other"]


def cents(value):
    return int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def money(value):
    return f"{value / 100:,.2f}"


def connect():
    if os.getenv("DATABASE_URL"):
        db = FarmConnection.connect(os.environ["DATABASE_URL"], row_factory=dict_row,
                                    sslmode="require", prepare_threshold=None)
        with db.cursor() as cursor:
            cursor.execute("SET search_path TO agrismart")
        db.commit()
        return db
    db = sqlite3.connect(DATABASE, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def records(sql, params=()):
    with closing(connect()) as db:
        return db.execute(sql, params).fetchall()


def initialize():
    if os.getenv("DATABASE_URL"):
        with closing(connect()) as db, db:
            db.execute("CREATE SCHEMA IF NOT EXISTS agrismart")
            db.execute("REVOKE ALL ON SCHEMA agrismart FROM PUBLIC")
            db.execute("""CREATE TABLE IF NOT EXISTS farmers (
                id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,village TEXT NOT NULL,acres NUMERIC CHECK(acres>0))""")
            db.execute("""CREATE TABLE IF NOT EXISTS plantings (
                id BIGSERIAL PRIMARY KEY,farmer BIGINT NOT NULL REFERENCES farmers(id),
                crop TEXT NOT NULL,field TEXT NOT NULL,start TEXT NOT NULL,finish TEXT,planted_acres NUMERIC CHECK(planted_acres>0),
                UNIQUE(farmer,crop,field,start))""")
            db.execute("""CREATE TABLE IF NOT EXISTS entries (
                id BIGSERIAL PRIMARY KEY,planting BIGINT NOT NULL REFERENCES plantings(id),
                kind TEXT NOT NULL CHECK(kind IN ('Sale','Expense')),category TEXT NOT NULL,
                day TEXT NOT NULL,amount BIGINT NOT NULL CHECK(amount>0),note TEXT NOT NULL DEFAULT '')""")
            db.execute("""CREATE TABLE IF NOT EXISTS bills (
                id BIGSERIAL PRIMARY KEY,farmer BIGINT NOT NULL REFERENCES farmers(id),
                month TEXT NOT NULL,units BIGINT NOT NULL,rate BIGINT NOT NULL,total BIGINT NOT NULL,
                UNIQUE(farmer,month))""")
            db.execute("""CREATE TABLE IF NOT EXISTS logins (
                farmer BIGINT PRIMARY KEY REFERENCES farmers(id) ON DELETE CASCADE,
                username TEXT UNIQUE NOT NULL,password TEXT NOT NULL,identity TEXT UNIQUE NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS password_setups (
                farmer BIGINT PRIMARY KEY REFERENCES logins(farmer) ON DELETE CASCADE,
                digest TEXT UNIQUE NOT NULL,expires BIGINT NOT NULL)""")
            db.execute("CREATE TABLE IF NOT EXISTS farmer_invites (digest TEXT PRIMARY KEY,expires BIGINT NOT NULL)")
        return
    with closing(connect()) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS farmers (
                id INTEGER PRIMARY KEY, name TEXT NOT NULL, village TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS plantings (
                id INTEGER PRIMARY KEY, farmer INTEGER NOT NULL REFERENCES farmers(id), crop TEXT NOT NULL,
                field TEXT NOT NULL, start TEXT NOT NULL, finish TEXT, UNIQUE(farmer,crop,field,start));
            CREATE TABLE IF NOT EXISTS entries (
                id INTEGER PRIMARY KEY, planting INTEGER NOT NULL REFERENCES plantings(id),
                kind TEXT NOT NULL CHECK(kind IN ('Sale','Expense')), category TEXT NOT NULL,
                day TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0), note TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS bills (
                id INTEGER PRIMARY KEY, farmer INTEGER NOT NULL REFERENCES farmers(id),
                month TEXT NOT NULL, units INTEGER NOT NULL, rate INTEGER NOT NULL, total INTEGER NOT NULL,
                UNIQUE(farmer,month));
        """)
        with db:
            db.execute("BEGIN IMMEDIATE")
            if "acres" not in {row["name"] for row in db.execute("PRAGMA table_info(farmers)")}:
                db.execute("ALTER TABLE farmers ADD COLUMN acres NUMERIC CHECK(acres > 0)")
            if "planted_acres" not in {row["name"] for row in db.execute("PRAGMA table_info(plantings)")}:
                db.execute("ALTER TABLE plantings ADD COLUMN planted_acres NUMERIC CHECK(planted_acres > 0)")
            db.execute("""CREATE TABLE IF NOT EXISTS logins (
                farmer INTEGER PRIMARY KEY REFERENCES farmers(id) ON DELETE CASCADE,
                username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, identity TEXT UNIQUE NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS password_setups (
                farmer INTEGER PRIMARY KEY REFERENCES logins(farmer) ON DELETE CASCADE,
                digest TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS farmer_invites (
                digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)""")
