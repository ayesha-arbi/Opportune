import base64
import datetime
import json
import os
import logging
from typing import Optional, Dict, Any
from supabase import create_client, Client

try:
    from scraper.schema import normalize_eligibility, normalize_string_list
except ImportError:
    from schema import normalize_eligibility, normalize_string_list

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("scraper.db")

_client: Optional[Client] = None

def get_supabase_client() -> Client:
    global _client
    if _client is not None:
        return _client

    url = os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")

    if not url or not key:
        raise ValueError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables must be set")

    _client = create_client(url, key)
    return _client

def _validate_service_key(key: str) -> None:
    if key.startswith("sb_publishable_"):
        raise RuntimeError(
            "SUPABASE_SERVICE_ROLE_KEY is a publishable/anon key; the scraper needs the service-role/secret key"
        )
    parts = key.split(".")
    if len(parts) == 3:
        try:
            payload = parts[1] + "=" * (-len(parts[1]) % 4)
            decoded = json.loads(base64.urlsafe_b64decode(payload))
            role = decoded.get("role")
            if role and role != "service_role":
                raise RuntimeError(
                    f"SUPABASE_SERVICE_ROLE_KEY has role '{role}', expected 'service_role'"
                )
        except RuntimeError:
            raise
        except Exception:
            pass

def verify_database_access() -> None:
    """Fail fast with a clear message when DB credentials are missing or invalid."""
    url = os.environ.get("NEXT_PUBLIC_SUPABASE_URL") or os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    missing = [
        name
        for name, value in (
            ("NEXT_PUBLIC_SUPABASE_URL", url),
            ("SUPABASE_SERVICE_ROLE_KEY", key),
        )
        if not value
    ]
    if missing:
        raise RuntimeError(
            "Missing required database environment variables: " + ", ".join(missing)
        )
    assert key is not None
    _validate_service_key(key)
    try:
        supabase = get_supabase_client()
        supabase.table("opportunities").select("id").limit(1).execute()
    except Exception as e:
        raise RuntimeError(f"Supabase connection check failed: {e}") from e
    logger.info("Supabase database connection verified.")

def upsert_opportunity(data: Dict[str, Any]) -> bool:
    try:
        supabase = get_supabase_client()
        # Clean null values if needed or prepare payload
        payload = {
            "title": data["title"],
            "description": data.get("description"),
            "type": data.get("type", "other"),
            "field_tags": normalize_string_list(data.get("field_tags")),
            "eligibility": normalize_eligibility(data.get("eligibility")),
            "organizer": data.get("organizer"),
            "location": data.get("location"),
            "is_remote": data.get("is_remote", False),
            "deadline": data.get("deadline"),
            "start_date": data.get("start_date"),
            "end_date": data.get("end_date"),
            "prize_info": data.get("prize_info"),
            "source_url": data["source_url"],
            "source_name": data.get("source_name"),
            "application_url": data.get("application_url"),
            "is_active": True,
        }

        res = supabase.table("opportunities").upsert(
            payload,
            on_conflict="source_url"
        ).execute()

        logger.info(f"Successfully upserted opportunity: '{payload['title']}' ({payload['source_url']})")
        return True
    except Exception as e:
        logger.error(f"Failed to upsert opportunity '{data.get('title')}': {e}")
        return False

def delete_expired_opportunities() -> int:
    """Hard-delete opportunities whose deadline has passed.

    Cascades to user_opportunities and opportunity_research so the app only
    ever holds fresh, actionable opportunities. Raises on DB errors so the
    pipeline fails loudly instead of reporting a false success.
    """
    try:
        supabase = get_supabase_client()
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

        # NULL deadlines are treated as rolling and never match `< now`.
        res = supabase.table("opportunities") \
            .select("id") \
            .lt("deadline", now_iso) \
            .execute()
        ids = [row["id"] for row in (res.data or []) if row.get("id")]
        if not ids:
            logger.info("No expired opportunities to delete.")
            return 0

        deleted = 0
        for start in range(0, len(ids), 100):
            chunk = ids[start:start + 100]
            supabase.table("opportunities").delete().in_("id", chunk).execute()
            deleted += len(chunk)
        logger.info(f"Deleted {deleted} expired opportunities.")
        return deleted
    except Exception as e:
        raise RuntimeError(f"Error deleting expired opportunities: {e}") from e
