
import asyncio
from collections import Counter
import logging
import os
from pathlib import Path
import re
import struct
import uuid
import zlib

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, ValidationError
from starlette.datastructures import UploadFile as StarletteUploadFile

from app.agent import (
    civic_lens_agent,
    memory_client,
    BANK_ID,
    get_category
)

from app.database import (
    save_complaint,
    update_blockchain_status,
    get_complaint,
    get_all_complaints
)

from app.fingerprint_service import (
    generate_fingerprint,
    verify_fingerprint
)

from app.blockchain_service import blockchain_service

from app.geocoding_service import geocode_location


# --------------------------------------------------
# LOGGING
# --------------------------------------------------

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("civiclens")


# --------------------------------------------------
# IMAGE UPLOAD CONFIGURATION
# --------------------------------------------------

UPLOAD_DIR = (Path(__file__).resolve().parent.parent / "uploads").resolve()
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

MAX_IMAGE_SIZE = 5 * 1024 * 1024
READ_CHUNK_SIZE = 64 * 1024

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}

EXTENSION_TO_FORMAT = {
    ".jpg": "jpeg",
    ".jpeg": "jpeg",
    ".png": "png",
    ".webp": "webp",
}

CONTENT_TYPE_TO_FORMAT = {
    "image/jpeg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
}

FORMAT_TO_EXT = {
    "jpeg": ".jpg",
    "png": ".png",
    "webp": ".webp",
}

FORMAT_TO_MIME = {
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}

SAFE_FILENAME_RE = re.compile(r"^[0-9a-f]{32}\.(jpg|png|webp)$")


def _is_valid_jpeg(data: bytes) -> bool:
    """Validate basic JPEG structure."""

    if len(data) < 4 or data[:3] != b"\xff\xd8\xff":
        return False

    pos = 2
    length = len(data)
    has_sof = False

    sof_markers = {
        0xC0, 0xC1, 0xC2, 0xC3,
        0xC5, 0xC6, 0xC7,
        0xC9, 0xCA, 0xCB,
        0xCD, 0xCE, 0xCF,
    }

    standalone_markers = {0xD8, 0xD9, 0x01, *range(0xD0, 0xD8)}

    while pos + 1 < length:

        if data[pos] != 0xFF:
            return False

        while pos < length and data[pos] == 0xFF:
            pos += 1

        if pos >= length:
            return False

        marker = data[pos]
        pos += 1

        if marker == 0x00:
            return False

        if marker in standalone_markers:
            continue

        if marker == 0xDA:
            if not has_sof:
                return False

            eoi_pos = data.rfind(b"\xff\xd9", pos)
            return eoi_pos != -1

        if pos + 2 > length:
            return False

        segment_len = struct.unpack(">H", data[pos:pos + 2])[0]

        if segment_len < 2 or pos + segment_len > length:
            return False

        if marker in sof_markers:

            if segment_len < 8:
                return False

            height, width = struct.unpack(">HH", data[pos + 3:pos + 7])
            num_components = data[pos + 7]

            if width == 0 or height == 0 or num_components not in {1, 3, 4}:
                return False

            has_sof = True

        pos += segment_len

    return False


def _is_valid_png(data: bytes) -> bool:
    """Validate PNG signature, IHDR metadata, chunk framing, CRCs, and IEND."""

    if len(data) < 45 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return False

    pos = 8
    length = len(data)
    first_chunk = True
    seen_iend = False

    while pos + 12 <= length:

        chunk_len = struct.unpack(">I", data[pos:pos + 4])[0]
        chunk_type = data[pos + 4:pos + 8]

        chunk_data_start = pos + 8
        chunk_data_end = chunk_data_start + chunk_len
        chunk_crc_end = chunk_data_end + 4

        if chunk_crc_end > length:
            return False

        if not all(65 <= b <= 90 or 97 <= b <= 122 for b in chunk_type):
            return False

        if first_chunk:

            first_chunk = False

            if chunk_type != b"IHDR" or chunk_len != 13:
                return False

            ihdr = data[chunk_data_start:chunk_data_end]

            width, height = struct.unpack(">II", ihdr[0:8])

            bit_depth, color_type, compression, flt, interlace = ihdr[8:13]

            if (
                width == 0
                or height == 0
                or bit_depth not in {1, 2, 4, 8, 16}
                or color_type not in {0, 2, 3, 4, 6}
                or compression != 0
                or flt != 0
                or interlace not in {0, 1}
            ):
                return False

            expected_crc = struct.unpack(
                ">I", data[chunk_data_end:chunk_crc_end]
            )[0]

            actual_crc = zlib.crc32(
                data[pos + 4:chunk_data_end]
            ) & 0xFFFFFFFF

            if actual_crc != expected_crc:
                return False

        if chunk_type == b"IEND":

            if chunk_len != 0:
                return False

            expected_crc = struct.unpack(
                ">I", data[chunk_data_end:chunk_crc_end]
            )[0]

            actual_crc = zlib.crc32(
                data[pos + 4:chunk_data_end]
            ) & 0xFFFFFFFF

            if actual_crc != expected_crc:
                return False

            seen_iend = True
            pos = chunk_crc_end
            break

        pos = chunk_crc_end

    return seen_iend and pos == length


def _is_valid_webp(data: bytes) -> bool:
    """Validate WEBP RIFF container header and image chunk."""

    if len(data) < 20 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return False

    riff_size = struct.unpack("<I", data[4:8])[0]

    if riff_size < 12 or riff_size + 8 > len(data):
        return False

    fourcc = data[12:16]
    chunk_size = struct.unpack("<I", data[16:20])[0]

    payload_start = 20

    if payload_start + chunk_size > len(data):
        return False

    if fourcc == b"VP8 ":

        if chunk_size < 10 or data[23:26] != b"\x9d\x01\x2a":
            return False

        width = struct.unpack("<H", data[26:28])[0] & 0x3FFF
        height = struct.unpack("<H", data[28:30])[0] & 0x3FFF

        return width > 0 and height > 0

    if fourcc == b"VP8L":

        if chunk_size < 5 or data[20] != 0x2F:
            return False

        bits = struct.unpack("<I", data[21:25])[0]

        width = (bits & 0x3FFF) + 1
        height = ((bits >> 14) & 0x3FFF) + 1

        return width > 0 and height > 0

    if fourcc == b"VP8X":

        if chunk_size != 10:
            return False

        width = int.from_bytes(data[24:27], "little") + 1
        height = int.from_bytes(data[27:30], "little") + 1

        return width > 0 and height > 0

    return False


def detect_and_validate_image(data: bytes) -> str | None:
    """Return verified image format or None."""

    if _is_valid_jpeg(data):
        return "jpeg"

    if _is_valid_png(data):
        return "png"

    if _is_valid_webp(data):
        return "webp"

    return None


async def read_and_validate_upload(
    image: StarletteUploadFile,
) -> tuple[bytes, str]:

    raw_name = image.filename or ""
    ext = Path(raw_name).suffix.lower()

    if not raw_name or ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported image format. Please upload a JPG, JPEG, PNG, or WEBP image.",
        )

    content_type = (
        (image.content_type or "").split(";")[0].strip().lower()
    )

    if content_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Invalid image MIME type. Only JPG, JPEG, PNG, and WEBP images are allowed.",
        )

    expected_format = EXTENSION_TO_FORMAT[ext]

    if CONTENT_TYPE_TO_FORMAT[content_type] != expected_format:
        raise HTTPException(
            status_code=400,
            detail="Image file extension does not match its content type.",
        )

    chunks: list[bytes] = []
    total_bytes = 0

    while True:

        chunk = await image.read(READ_CHUNK_SIZE)

        if not chunk:
            break

        total_bytes += len(chunk)

        if total_bytes > MAX_IMAGE_SIZE:
            raise HTTPException(
                status_code=413,
                detail="Image file size must not exceed 5 MB.",
            )

        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(
            status_code=400,
            detail="The uploaded image file is empty.",
        )

    data = b"".join(chunks)

    detected_format = detect_and_validate_image(data)

    if not detected_format:
        raise HTTPException(
            status_code=400,
            detail="Invalid or corrupted image file. Only genuine JPG, PNG, and WEBP images are accepted.",
        )

    if detected_format != expected_format:
        raise HTTPException(
            status_code=400,
            detail="The uploaded file content does not match the declared image type.",
        )

    return data, FORMAT_TO_EXT[detected_format]


def save_uploaded_image(data: bytes, ext: str) -> str:
    """Save validated image using a UUID filename."""

    if ext not in {".jpg", ".png", ".webp"}:
        raise ValueError("Unsupported image extension.")

    filename = f"{uuid.uuid4().hex}{ext}"

    destination = (UPLOAD_DIR / filename).resolve()

    if destination.parent != UPLOAD_DIR:
        raise ValueError("Invalid upload destination path.")

    destination.write_bytes(data)

    return filename


# --------------------------------------------------
# FASTAPI APPLICATION
# --------------------------------------------------

app = FastAPI(
    title="CivicLens API",
    description="AI-powered civic complaint assistant",
    version="1.0.0"
)

raw_cors_origins = os.getenv(
    "CORS_ORIGINS",
    "http://localhost:5173"
)

allowed_origins = [
    origin.strip().rstrip("/")
    for origin in raw_cors_origins.split(",")
    if origin.strip()
] or ["http://localhost:5173"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
)


# --------------------------------------------------
# REQUEST MODEL
# --------------------------------------------------

class ComplaintRequest(BaseModel):
    complaint: str
    location: str


# --------------------------------------------------
# HOME ROUTE
# --------------------------------------------------

@app.get("/")
def home():

    return {
        "message": "Welcome to CivicLens API!",
        "status": "running"
    }


# --------------------------------------------------
# GET ALL COMPLAINTS - FRONTEND SYNCHRONIZATION
# --------------------------------------------------

@app.get("/complaints")
async def get_all_complaints_endpoint():

    try:

        complaints = get_all_complaints()

        return {
            "success": True,
            "total": len(complaints),
            "data": complaints
        }

    except Exception:

        logger.exception("Failed to retrieve complaints")

        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve complaints"
        )


# --------------------------------------------------
# SUBMIT COMPLAINT
# --------------------------------------------------

@app.post("/complaints")
async def submit_complaint(request: Request):

    form = None
    uploaded_image: StarletteUploadFile | None = None

    try:

        content_type = (
            request.headers.get("content-type") or ""
        ).lower()

        image_bytes: bytes | None = None
        image_ext: str | None = None

        if (
            "multipart/form-data" in content_type
            or "application/x-www-form-urlencoded" in content_type
        ):

            form = await request.form()

            raw_complaint = form.get("complaint")
            raw_location = form.get("location")

            if (
                not isinstance(raw_complaint, str)
                or not isinstance(raw_location, str)
            ):
                raise HTTPException(
                    status_code=400,
                    detail="Complaint and location text fields are required.",
                )

            complaint = raw_complaint.strip()
            location = raw_location.strip()

            if not complaint or not location:
                raise HTTPException(
                    status_code=400,
                    detail="Please provide both complaint details and location.",
                )

            raw_image = form.get("image")

            if isinstance(raw_image, StarletteUploadFile):

                if raw_image.filename:

                    uploaded_image = raw_image

                    image_bytes, image_ext = await read_and_validate_upload(
                        raw_image
                    )

            elif raw_image is not None and (
                not isinstance(raw_image, str)
                or raw_image.strip() != ""
            ):

                raise HTTPException(
                    status_code=400,
                    detail="Invalid image upload field.",
                )

        else:

            try:
                body = await request.json()

            except Exception as exc:

                raise HTTPException(
                    status_code=400,
                    detail="Invalid JSON request body.",
                ) from exc

            try:

                parsed = ComplaintRequest.model_validate(body)

            except ValidationError as exc:

                raise HTTPException(
                    status_code=422,
                    detail="Please provide valid complaint and location strings.",
                ) from exc

            complaint = parsed.complaint.strip()
            location = parsed.location.strip()

            if not complaint or not location:

                raise HTTPException(
                    status_code=400,
                    detail="Please provide both complaint details and location.",
                )

        # --------------------------------------------------
        # AI ANALYSIS + HINDSIGHT MEMORY
        # --------------------------------------------------

        logger.info("Processing a new civic complaint")

        result = await civic_lens_agent(
            complaint,
            location
        )

        # --------------------------------------------------
        # SAVE VALIDATED IMAGE
        # --------------------------------------------------

        image_id = None
        image_url = None

        if image_bytes is not None and image_ext is not None:

            image_id = save_uploaded_image(
                image_bytes,
                image_ext
            )

            image_url = f"/uploads/{image_id}"

            logger.info(
                "Attached image stored safely as %s",
                image_id
            )

        result["image_id"] = image_id
        result["image_url"] = image_url

        # --------------------------------------------------
        # GENERATE UNIQUE COMPLAINT ID
        # --------------------------------------------------

        complaint_id = uuid.uuid4().hex

        # --------------------------------------------------
        # AUTOMATIC WORLDWIDE GEOCODING
        # --------------------------------------------------

        latitude = None
        longitude = None
        mapped_location = None

        try:

            geocoded = await asyncio.to_thread(
                geocode_location,
                location
            )

            if geocoded:

                latitude = geocoded["latitude"]
                longitude = geocoded["longitude"]
                mapped_location = geocoded.get("display_name")

                logger.info(
                    "Location geocoded: %s (%s, %s)",
                    location,
                    latitude,
                    longitude
                )

            else:

                logger.warning(
                    "Coordinates not found for location: %s",
                    location
                )

        except Exception:

            logger.exception(
                "Geocoding failed for location: %s",
                location
            )

        # --------------------------------------------------
        # GENERATE SHA-256 FINGERPRINT
        # --------------------------------------------------

        fingerprint_data = generate_fingerprint(
            complaint=complaint,
            location=location,
            category=result["category"],
            image_id=image_id
        )

        salt = fingerprint_data["salt"]
        fingerprint = fingerprint_data["fingerprint"]

        logger.info(
            "Fingerprint generated for complaint %s",
            complaint_id
        )

        # --------------------------------------------------
        # SAVE COMPLAINT IN SQLITE
        # --------------------------------------------------

        save_complaint(
            complaint_id=complaint_id,
            complaint=complaint,
            location=location,
            category=result["category"],
            ai_response=result["ai_response"],
            image_id=image_id,
            salt=salt,
            fingerprint=fingerprint,
            latitude=latitude,
            longitude=longitude
        )

        logger.info(
            "Complaint saved in SQLite: %s",
            complaint_id
        )

        # --------------------------------------------------
        # BLOCKCHAIN REGISTRATION
        # --------------------------------------------------

        blockchain_status = "pending"
        transaction_hash = None
        block_number = None
        wallet_address = None

        if blockchain_service is not None:

            try:

                blockchain_result = blockchain_service.register_complaint(
                    complaint_id,
                    fingerprint
                )

                transaction_hash = blockchain_result["transaction_hash"]
                block_number = blockchain_result["block_number"]
                wallet_address = blockchain_result["wallet_address"]

                blockchain_status = "registered"

                update_blockchain_status(
                    complaint_id=complaint_id,
                    status=blockchain_status,
                    tx_hash=transaction_hash,
                    block_number=block_number,
                    wallet_address=wallet_address
                )

                logger.info(
                    "Complaint registered on blockchain: %s",
                    complaint_id
                )

            except Exception:

                blockchain_status = "failed"

                logger.exception(
                    "Blockchain registration failed for %s",
                    complaint_id
                )

                update_blockchain_status(
                    complaint_id=complaint_id,
                    status=blockchain_status
                )

        else:

            logger.warning(
                "Blockchain unavailable. Complaint saved with pending status."
            )

        # --------------------------------------------------
        # RETURN RESPONSE TO FRONTEND
        # --------------------------------------------------

        result["complaint_id"] = complaint_id
        result["fingerprint"] = fingerprint

        result["latitude"] = latitude
        result["longitude"] = longitude
        result["mapped_location"] = mapped_location

        result["map_status"] = (
            "mapped"
            if latitude is not None and longitude is not None
            else "location_not_found"
        )

        result["blockchain_status"] = blockchain_status
        result["transaction_hash"] = transaction_hash
        result["block_number"] = block_number
        result["wallet_address"] = wallet_address

        logger.info("Complaint processed successfully")

        return {
            "success": True,
            "data": result
        }

    except HTTPException:
        raise

    except Exception as error:

        logger.exception(
            "Error while processing complaint: %s",
            error
        )

        raise HTTPException(
            status_code=500,
            detail="Unable to process complaint. Please try again."
        ) from error

    finally:

        if uploaded_image is not None:
            await uploaded_image.close()

        if form is not None:
            await form.close()


# --------------------------------------------------
# VERIFY COMPLAINT INTEGRITY
# --------------------------------------------------

@app.get("/complaints/{complaint_id}/verify")
async def verify_complaint_integrity(complaint_id: str):

    record = get_complaint(complaint_id)

    if record is None:
        raise HTTPException(
            status_code=404,
            detail="Complaint not found."
        )

    try:

        database_valid = verify_fingerprint(
            complaint=record["complaint"],
            location=record["location"],
            category=record["category"],
            image_id=record["image_id"],
            stored_salt=record["salt"],
            stored_fingerprint=record["fingerprint"]
        )

    except Exception as error:

        logger.exception(
            "Fingerprint verification failed for %s",
            complaint_id
        )

        raise HTTPException(
            status_code=500,
            detail="Unable to verify complaint fingerprint."
        ) from error

    blockchain_valid = False

    if blockchain_service is not None:

        try:

            blockchain_valid = blockchain_service.verify_complaint(
                complaint_id,
                record["fingerprint"]
            )

        except Exception:

            logger.exception(
                "Blockchain verification failed for %s",
                complaint_id
            )

    else:

        logger.warning(
            "Blockchain unavailable during verification of %s",
            complaint_id
        )

    overall_verified = (
        database_valid
        and blockchain_valid
        and record["blockchain_status"] == "registered"
    )

    logger.info(
        "Integrity verification completed for %s: %s",
        complaint_id,
        overall_verified
    )

    return {
        "success": True,
        "complaint_id": complaint_id,
        "database_integrity": database_valid,
        "blockchain_integrity": blockchain_valid,
        "overall_verified": overall_verified,
        "blockchain_status": record["blockchain_status"]
    }


# --------------------------------------------------
# SERVE UPLOADED IMAGES SAFELY
# --------------------------------------------------

@app.get("/uploads/{filename}")
def get_uploaded_image(filename: str):

    if not SAFE_FILENAME_RE.fullmatch(filename):

        raise HTTPException(
            status_code=400,
            detail="Invalid image identifier.",
        )

    candidate = UPLOAD_DIR / filename

    if candidate.is_symlink():

        raise HTTPException(
            status_code=404,
            detail="Image not found.",
        )

    file_path = candidate.resolve()

    if file_path.parent != UPLOAD_DIR or not file_path.is_file():

        raise HTTPException(
            status_code=404,
            detail="Image not found.",
        )

    ext = file_path.suffix.lower()

    detected_format = EXTENSION_TO_FORMAT.get(ext)
    media_type = FORMAT_TO_MIME.get(detected_format or "")

    if not media_type:

        raise HTTPException(
            status_code=400,
            detail="Unsupported image format.",
        )

    return FileResponse(
        path=file_path,
        media_type=media_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
            "Content-Security-Policy": "default-src 'none'",
            "Cache-Control": "public, max-age=86400, immutable",
        },
    )


# --------------------------------------------------
# MEMORY INSIGHTS
# --------------------------------------------------

@app.get("/insights")
async def get_insights():

    try:

        logger.info("Retrieving Hindsight memory insights")

        memories = await memory_client.alist_memories(
            bank_id=BANK_ID,
            limit=100,
            offset=0
        )

        valid_memories = [
            memory for memory in memories.items
            if memory.state == "valid"
        ]

        categories = Counter()
        locations = Counter()

        for memory in valid_memories:

            text = memory.text or ""
            entities = memory.entities or ""

            category = get_category(
                text + " " + entities
            )

            categories[category] += 1

            match = re.search(
                r"Where:\s*(.*?)(?:\s*\||$)",
                text,
                re.IGNORECASE
            )

            if not match:
                continue

            location = match.group(1).strip()

            if not location:
                continue

            normalized = location.lower()

            if normalized == "miyapur bus stop":

                location = "Miyapur Bus Stop"

            elif normalized == "kukatpally, hyderabad":

                location = "Kukatpally, Hyderabad"

            locations[location] += 1

        logger.info(
            "Successfully retrieved %s valid memory entries",
            len(valid_memories)
        )

        return {
            "success": True,
            "total_memory_entries": memories.total,
            "valid_memory_entries": len(valid_memories),
            "category_distribution": dict(categories),
            "location_distribution": dict(locations),
            "note": (
                "Counts represent stored memory entries, "
                "not independently verified complaints."
            )
        }

    except Exception as error:

        logger.exception(
            "Error while retrieving memory insights: %s",
            error
        )

        raise HTTPException(
            status_code=500,
            detail="Unable to retrieve memory insights."
        ) from error
