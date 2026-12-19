import logging
import requests
from datetime import datetime, timezone
from typing import List, Dict, Any
from scraper.schema import OpportunityExtracted
from scraper.llm import extract_opportunity_json

logger = logging.getLogger("scraper.sources.grantsgov")

SOURCE_NAME = "Grants.gov"
SEARCH_URL = "https://api.grants.gov/v1/api/search2"
DETAIL_URL = "https://www.grants.gov/search-results-detail/{opp_id}"

SEARCH_KEYWORDS = [
    "fellowship",
    "scholarship",
    "research training",
    "youth program",
    "education",
]


def _to_iso(date_str: str) -> str | None:
    if not date_str:
        return None
    try:
        dt = datetime.strptime(date_str.strip(), "%m/%d/%Y").replace(
            hour=23, minute=59, second=59, tzinfo=timezone.utc
        )
        return dt.isoformat().replace("+00:00", "Z")
    except ValueError:
        return None


def _collect_candidates(limit: int) -> List[Dict[str, Any]]:
    per_query: List[List[Dict[str, Any]]] = []
    seen = set()

    for keyword in SEARCH_KEYWORDS:
        try:
            response = requests.post(
                SEARCH_URL,
                json={
                    "keyword": keyword,
                    "oppStatuses": "forecasted|posted",
                    "rows": limit,
                    "sortBy": "openDate|desc",
                },
                headers={"Content-Type": "application/json"},
                timeout=25,
            )
            if response.status_code != 200:
                logger.warning(f"[Grants.gov] search failed for '{keyword}': HTTP {response.status_code}")
                continue
            hits = response.json().get("data", {}).get("oppHits", []) or []
        except Exception as e:
            logger.warning(f"[Grants.gov] search error for '{keyword}': {e}")
            continue

        candidates = []
        for hit in hits:
            opp_id = str(hit.get("id") or "")
            if not opp_id or opp_id in seen:
                continue
            seen.add(opp_id)
            link = DETAIL_URL.format(opp_id=opp_id)
            close_date = hit.get("closeDate")
            deadline = _to_iso(close_date)
            text = "\n".join(
                [
                    f"Title: {hit.get('title', '')}",
                    f"Agency: {hit.get('agency', '')}",
                    f"Opportunity Number: {hit.get('number', '')}",
                    f"Status: {hit.get('oppStatus', '')}",
                    f"Open Date: {hit.get('openDate', '')}",
                    f"Close Date: {close_date or ''}",
                    f"Details: {link}",
                ]
            )
            candidates.append({"text": text, "url": link, "deadline": deadline})
        per_query.append(candidates)

    interleaved: List[Dict[str, Any]] = []
    round_idx = 0
    while len(interleaved) < limit:
        added = False
        for bucket in per_query:
            if round_idx < len(bucket):
                interleaved.append(bucket[round_idx])
                added = True
                if len(interleaved) >= limit:
                    break
        if not added:
            break
        round_idx += 1
    return interleaved


def scrape_grants_gov(limit: int = 5) -> List[OpportunityExtracted]:
    logger.info("Fetching grants from Grants.gov API...")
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
            extracted["type"] = "grant"
        if not extracted.get("deadline") and cand.get("deadline"):
            extracted["deadline"] = cand["deadline"]

        try:
            item = OpportunityExtracted(**extracted)
            results.append(item)
            logger.info(f"[Grants.gov] Successfully extracted: {item.title}")
        except Exception as e:
            logger.warning(f"[Grants.gov] Validation failed for {cand['url']}: {e}")

    return results
