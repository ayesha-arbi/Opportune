import logging
import re
import requests
from datetime import datetime, timezone, timedelta
from typing import List, Optional
from scraper.schema import OpportunityExtracted

logger = logging.getLogger("scraper.sources.devpost")

# Devpost's HTML listing is behind Cloudflare (403 for bots), but their
# public JSON API is not — it returns every open hackathon with structured
# fields, no browser needed.
DEVPOST_API_URL = "https://devpost.com/api/hackathons"
SOURCE_NAME = "Devpost"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "application/json",
}


def _parse_deadline(submission_period_dates: Optional[str]) -> Optional[str]:
    """'Oct 27 - Dec 22, 2026' -> '2026-12-22T23:59:59Z' (end of the range)."""
    if not submission_period_dates:
        return None
    text = submission_period_dates.strip()
    # Range like "Oct 27 - Dec 22, 2026" -> take the end date
    if " - " in text:
        text = text.split(" - ")[-1].strip()
    # Strip day-of-week prefixes etc.
    text = re.sub(r"^[A-Za-z]+,\s*", "", text)
    for fmt in ("%b %d, %Y", "%B %d, %Y", "%b %d %Y", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(text, fmt).replace(
                hour=23, minute=59, second=59, tzinfo=timezone.utc
            )
            return dt.isoformat().replace("+00:00", "Z")
        except ValueError:
            continue
    # Fallback: grab a trailing "Mon DD, YYYY"-style date anywhere in the string
    m = re.search(r"([A-Z][a-z]{2,8}\s+\d{1,2},?\s+\d{4})", submission_period_dates)
    if m:
        return _parse_deadline(m.group(1))
    return None


def _clean_prize(prize_amount: Optional[str]) -> Optional[str]:
    if not prize_amount:
        return None
    text = re.sub(r"<[^>]+>", "", prize_amount).strip()
    return text or None


def scrape_devpost(limit: int = 25) -> List[OpportunityExtracted]:
    logger.info(f"Fetching Devpost hackathons from {DEVPOST_API_URL}...")

    try:
        response = requests.get(DEVPOST_API_URL, headers=HEADERS, timeout=30)
        if response.status_code != 200:
            logger.error(f"Failed to fetch Devpost API: Status {response.status_code}")
            return []

        hackathons = response.json().get("hackathons", [])
        results: List[OpportunityExtracted] = []

        for h in hackathons:
            if len(results) >= limit:
                break
            if h.get("open_state") != "open" or h.get("invite_only"):
                continue

            url = h.get("url") or ""
            if not url:
                continue

            location = (h.get("displayed_location") or {}).get("location") or ""
            is_remote = bool(re.search(r"online|virtual|remote|global", location, re.I)) or (
                (h.get("displayed_location") or {}).get("icon") == "globe"
            )
            themes = [t.get("name", "") for t in h.get("themes") or [] if t.get("name")]
            prize = _clean_prize(h.get("prize_amount"))
            org = h.get("organization_name") or ""
            period = h.get("submission_period_dates") or ""

            description_parts = []
            if org:
                description_parts.append(f"Hosted by {org}.")
            if period:
                description_parts.append(f"Submission period: {period}.")
            if themes:
                description_parts.append(f"Themes: {', '.join(themes)}.")
            if prize:
                description_parts.append(f"Prize pool: {prize}.")
            description = " ".join(description_parts) or None

            extracted = {
                "title": h.get("title") or "Untitled Hackathon",
                "description": description,
                "type": "hackathon",
                "field_tags": [t.lower() for t in themes],
                "organizer": org or None,
                "location": location or None,
                "is_remote": is_remote,
                "deadline": _parse_deadline(period),
                "prize_info": prize,
                "source_url": url,
                "source_name": SOURCE_NAME,
                "application_url": h.get("start_a_submission_url") or url,
            }

            try:
                item = OpportunityExtracted(**extracted)
                results.append(item)
                logger.info(f"[Devpost] Extracted: {item.title} (deadline={item.deadline})")
            except Exception as val_err:
                logger.warning(f"[Devpost] Validation failed for {url}: {val_err}")

        return results

    except Exception as e:
        logger.error(f"Error scraping Devpost: {e}")
        return []
