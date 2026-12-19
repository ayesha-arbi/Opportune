import logging
import requests
from bs4 import BeautifulSoup
from datetime import datetime, timezone
from typing import List, Dict, Any
from scraper.schema import OpportunityExtracted
from scraper.llm import extract_opportunity_json

logger = logging.getLogger("scraper.sources.unstop")

SOURCE_NAME = "Unstop"
BASE_URL = "https://unstop.com"
SEARCH_URL = "https://unstop.com/api/public/opportunity/search-result"
OPPORTUNITY_TYPES = ["scholarships", "hackathons", "competitions", "internships", "conferences"]
DEFAULT_TYPES = {
    "hackathons": "hackathon",
    "competitions": "competition",
    "scholarships": "grant",
}


def _strip_html(html: str) -> str:
    if not html:
        return ""
    return BeautifulSoup(html, "html.parser").get_text(" ", strip=True)


def _is_expired(end_date: str) -> bool:
    if not end_date:
        return False
    try:
        dt = datetime.fromisoformat(end_date)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt < datetime.now(timezone.utc)
    except ValueError:
        return False


def _collect_candidates(limit: int) -> List[Dict[str, Any]]:
    headers = {"User-Agent": "Mozilla/5.0", "Accept": "application/json"}
    per_type: List[List[Dict[str, Any]]] = []
    seen = set()

    for opp_type in OPPORTUNITY_TYPES:
        try:
            response = requests.get(
                SEARCH_URL,
                params={
                    "opportunity": opp_type,
                    "page": 1,
                    "per_page": max(2, limit),
                    "oppstatus": "open",
                },
                headers=headers,
                timeout=25,
            )
            if response.status_code != 200:
                logger.warning(f"[Unstop] search failed for {opp_type}: HTTP {response.status_code}")
                continue
            items = response.json().get("data", {}).get("data", []) or []
        except Exception as e:
            logger.warning(f"[Unstop] search error for {opp_type}: {e}")
            continue

        candidates = []
        for item in items:
            public_url = (item.get("public_url") or "").lstrip("/")
            if not public_url or public_url in seen:
                continue
            end_date = item.get("end_date") or ""
            if _is_expired(end_date):
                continue
            seen.add(public_url)
            url = f"{BASE_URL}/{public_url}"
            org = item.get("organisation")
            organizer = org.get("name") if isinstance(org, dict) else (org or None)
            details = _strip_html(item.get("details") or "")[:6000]
            text = "\n".join(
                filter(
                    None,
                    [
                        f"Title: {item.get('title', '')}",
                        f"Organizer: {organizer or ''}",
                        f"Opportunity type: {opp_type}",
                        f"Mode: {item.get('region') or ''}",
                        f"Application deadline: {end_date}",
                        f"Link: {url}",
                        f"Details: {details}",
                    ],
                )
            )
            candidates.append(
                {"text": text, "url": url, "kind": opp_type, "end_date": end_date}
            )
        per_type.append(candidates)

    interleaved: List[Dict[str, Any]] = []
    round_idx = 0
    while len(interleaved) < limit:
        added = False
        for bucket in per_type:
            if round_idx < len(bucket):
                interleaved.append(bucket[round_idx])
                added = True
                if len(interleaved) >= limit:
                    break
        if not added:
            break
        round_idx += 1
    return interleaved


def scrape_unstop(limit: int = 5) -> List[OpportunityExtracted]:
    logger.info("Fetching opportunities from Unstop API...")
    results: List[OpportunityExtracted] = []

    for cand in _collect_candidates(limit):
        extracted = extract_opportunity_json(
            cand["text"], cand["url"], SOURCE_NAME, check_title=True, field_tags=[]
        )
        if not extracted or not extracted.get("title"):
            continue

        extracted["source_url"] = cand["url"]
        extracted["source_name"] = SOURCE_NAME
        if not extracted.get("type"):
            extracted["type"] = DEFAULT_TYPES.get(cand["kind"], "other")
        if not extracted.get("deadline") and cand.get("end_date"):
            extracted["deadline"] = cand["end_date"]

        try:
            item = OpportunityExtracted(**extracted)
            results.append(item)
            logger.info(f"[Unstop] Successfully extracted: {item.title}")
        except Exception as e:
            logger.warning(f"[Unstop] Validation failed for {cand['url']}: {e}")

    return results
