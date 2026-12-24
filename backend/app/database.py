
import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / "civiclens.db"


def get_connection():
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    return connection


def init_db():
    with get_connection() as connection:

        # Existing complaints table
        connection.execute("""
            CREATE TABLE IF NOT EXISTS complaints (
                complaint_id TEXT PRIMARY KEY,
                complaint TEXT NOT NULL,
                location TEXT NOT NULL,
                category TEXT,
                ai_response TEXT,
                image_id TEXT,
                salt TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                blockchain_status TEXT DEFAULT 'pending',
                blockchain_tx_hash TEXT,
                blockchain_block_number INTEGER,
                blockchain_wallet_address TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Safely add coordinates to an existing database
        columns = {
            row["name"]
            for row in connection.execute(
                "PRAGMA table_info(complaints)"
            ).fetchall()
        }

        if "latitude" not in columns:
            connection.execute(
                "ALTER TABLE complaints ADD COLUMN latitude REAL"
            )

        if "longitude" not in columns:
            connection.execute(
                "ALTER TABLE complaints ADD COLUMN longitude REAL"
            )

        # Geocoding cache
        connection.execute("""
            CREATE TABLE IF NOT EXISTS locality_geocache (
                normalized_location TEXT PRIMARY KEY,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                display_name TEXT
            )
        """)


def save_complaint(
    complaint_id,
    complaint,
    location,
    category,
    ai_response,
    image_id,
    salt,
    fingerprint,
    latitude=None,
    longitude=None
):
    with get_connection() as connection:
        connection.execute("""
            INSERT INTO complaints (
                complaint_id,
                complaint,
                location,
                category,
                ai_response,
                image_id,
                salt,
                fingerprint,
                latitude,
                longitude
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            complaint_id,
            complaint,
            location,
            category,
            ai_response,
            image_id,
            salt,
            fingerprint,
            latitude,
            longitude
        ))


def update_complaint_coordinates(
    complaint_id,
    latitude,
    longitude
):
    with get_connection() as connection:
        connection.execute("""
            UPDATE complaints
            SET latitude = ?, longitude = ?
            WHERE complaint_id = ?
        """, (
            latitude,
            longitude,
            complaint_id
        ))


def update_blockchain_status(
    complaint_id,
    status,
    tx_hash=None,
    block_number=None,
    wallet_address=None
):
    with get_connection() as connection:
        connection.execute("""
            UPDATE complaints
            SET blockchain_status = ?,
                blockchain_tx_hash = ?,
                blockchain_block_number = ?,
                blockchain_wallet_address = ?
            WHERE complaint_id = ?
        """, (
            status,
            tx_hash,
            block_number,
            wallet_address,
            complaint_id
        ))


def get_complaint(complaint_id):
    with get_connection() as connection:
        row = connection.execute("""
            SELECT *
            FROM complaints
            WHERE complaint_id = ?
        """, (complaint_id,)).fetchone()

        return dict(row) if row else None


# NEW: Get all complaints for frontend synchronization
def get_all_complaints():
    with get_connection() as connection:
        rows = connection.execute("""
            SELECT
                complaint_id,
                complaint,
                location,
                category,
                ai_response,
                image_id,
                latitude,
                longitude,
                blockchain_status,
                blockchain_tx_hash,
                blockchain_block_number,
                blockchain_wallet_address,
                created_at
            FROM complaints
            ORDER BY created_at DESC
        """).fetchall()

        return [dict(row) for row in rows]


# Get previously geocoded location
def get_cached_location(normalized_location):
    with get_connection() as connection:
        row = connection.execute("""
            SELECT latitude, longitude, display_name
            FROM locality_geocache
            WHERE normalized_location = ?
        """, (normalized_location,)).fetchone()

        return dict(row) if row else None


# Save geocoded location for future use
def save_cached_location(
    normalized_location,
    latitude,
    longitude,
    display_name
):
    with get_connection() as connection:
        connection.execute("""
            INSERT OR REPLACE INTO locality_geocache (
                normalized_location,
                latitude,
                longitude,
                display_name
            )
            VALUES (?, ?, ?, ?)
        """, (
            normalized_location,
            latitude,
            longitude,
            display_name
        ))


if __name__ == "__main__":
    init_db()
    print("CivicLens database initialized successfully!")
    print("Database:", DB_PATH)
