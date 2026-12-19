import os
import logging
import datetime
from typing import Optional, Dict, Any
from supabase import create_client, Client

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

def upsert_opportunity(data: Dict[str, Any]) -> bool:
    try:
        supabase = get_supabase_client()
        # Clean null values if needed or prepare payload
        payload = {
            "title": data["title"],
            "description": data.get("description"),
            "type": data.get("type", "other"),
            "field_tags": data.get("field_tags", []),
            "eligibility": data.get("eligibility"),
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
    ever holds fresh, actionable opportunities.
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
        logger.error(f"Error deleting expired opportunities: {e}")
        return 0
