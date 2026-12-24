
import re
import time
import threading
import requests

from app.database import (
    get_cached_location,
    save_cached_location
)

GEOCODING_URL = "https://nominatim.openstreetmap.org/search"

# Replace with a real project contact email before deployment.
USER_AGENT = "CivicLens/1.0 (contact: asrithakomandur@gmail.com)"

_last_request_time = 0
_request_lock = threading.Lock()


def normalize_location(location):
    return re.sub(
        r"\s+",
        " ",
        location.strip().lower()
    )


def geocode_location(location):
    global _last_request_time

    if not isinstance(location, str) or not location.strip():
        return None

    normalized = normalize_location(location)

    # 1. Check SQLite cache first.
    try:
        cached = get_cached_location(normalized)

        if cached:
            return {
                "latitude": float(cached["latitude"]),
                "longitude": float(cached["longitude"]),
                "display_name": cached["display_name"],
                "source": "cache"
            }

    except Exception as error:
        print("Location cache lookup failed:", error)

    # 2. Search worldwide using OpenStreetMap Nominatim.
    try:
        with _request_lock:

            # Respect the public Nominatim rate limit.
            wait_time = 1.1 - (
                time.monotonic() - _last_request_time
            )

            if wait_time > 0:
                time.sleep(wait_time)

            _last_request_time = time.monotonic()

            response = requests.get(
                GEOCODING_URL,
                params={
                    "q": location.strip(),
                    "format": "jsonv2",
                    "limit": 1
                },
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "application/json"
                },
                timeout=15
            )

        response.raise_for_status()

        results = response.json()

        if not results:
            print("Location not found:", location)
            return None

        result = results[0]

        latitude = float(result["lat"])
        longitude = float(result["lon"])

        # 3. Validate geographic coordinates.
        if not (-90 <= latitude <= 90):
            return None

        if not (-180 <= longitude <= 180):
            return None

        display_name = result.get(
            "display_name",
            location.strip()
        )

        # 4. Save successful results in SQLite.
        save_cached_location(
            normalized_location=normalized,
            latitude=latitude,
            longitude=longitude,
            display_name=display_name
        )

        return {
            "latitude": latitude,
            "longitude": longitude,
            "display_name": display_name,
            "source": "nominatim"
        }

    except requests.RequestException as error:
        print("Geocoding request failed:", error)
        return None

    except (ValueError, KeyError, TypeError) as error:
        print("Invalid geocoding response:", error)
        return None
