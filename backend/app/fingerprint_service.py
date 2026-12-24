
import hashlib
import json
import secrets


def generate_fingerprint(
    complaint: str,
    location: str,
    category: str,
    image_id: str | None = None
):
    """
    Generate a salted SHA-256 fingerprint
    for a CivicLens complaint record.
    """

    # Generate a unique random 32-byte salt
    salt = secrets.token_bytes(32)

    # Prepare the complaint data consistently
    complaint_record = {
        "complaint": complaint,
        "location": location,
        "category": category,
        "image_id": image_id
    }

    # Convert the record into deterministic JSON
    canonical_data = json.dumps(
        complaint_record,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False
    ).encode("utf-8")

    # Generate SHA-256 fingerprint
    fingerprint = hashlib.sha256(
        salt + canonical_data
    ).hexdigest()

    return {
        "salt": salt.hex(),
        "fingerprint": "0x" + fingerprint
    }


def verify_fingerprint(
    complaint: str,
    location: str,
    category: str,
    image_id: str | None,
    stored_salt: str,
    stored_fingerprint: str
):
    """
    Recalculate the fingerprint and compare
    it with the originally stored fingerprint.
    """

    salt = bytes.fromhex(stored_salt)

    complaint_record = {
        "complaint": complaint,
        "location": location,
        "category": category,
        "image_id": image_id
    }

    canonical_data = json.dumps(
        complaint_record,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False
    ).encode("utf-8")

    calculated_hash = hashlib.sha256(
        salt + canonical_data
    ).hexdigest()

    expected_hash = stored_fingerprint.removeprefix("0x")

    return secrets.compare_digest(
        calculated_hash,
        expected_hash
    )
