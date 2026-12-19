"""
For9a (for9a.com) is a Next.js site. Category listing pages embed the full
opportunity list in __NEXT_DATA__ (title, url, deadline, organization,
funding type, locations), and each detail page embeds rich description
sections in the same payload.
"""
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
import requests
from bs4 import BeautifulSoup
from scraper.schema import OpportunityExtracted
from scraper.llm import extract_opportunity_json

logger = logging.getLogger("scraper.sources.for9a")

BASE_URL = "https://www.for9a.com"
CATEGORY_URL = BASE_URL + "/en/opportunity/category/{slug}"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept-Language": "en-US,en;q=0.9",
}
CATEGORIES = [
    "Fellowships",
    "scholarships",
    "Competitions-and-Awards",
    "Grants",
    "Trainings-or-Workshops",
    "Residencies-and-Exchange-Programs",
]
_NEXT_DATA_RE = re.compile(
    r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', re.S
)


def _page_props(html: str) -> Optional[Dict[str, Any]]:
    match = _NEXT_DATA_RE.search(html or "")
    if not match:
        return None
    try:
        return json.loads(match.group(1)).get("props", {}).get("pageProps")
    except (ValueError, AttributeError):
        return None


def _clean_text(html: str) -> str:
    return BeautifulSoup(html or "", "html.parser").get_text(" ", strip=True)


def _is_expired(deadline: Optional[str]) -> bool:
    if not deadline:
        return False
    try:
        dt = datetime.strptime(deadline[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return False
    return dt < (datetime.now(timezone.utc) - timedelta(days=1))


def _is_remote(item: Dict[str, Any]) -> Optional[bool]:
    return item.get("is_remote")


def _fetch_candidates(limit: int) -> List[Dict[str, Any]]:
    buckets: List[List[Dict[str, Any]]] = []
    for slug in CATEGORIES:
        try:
            response = requests.get(
                CATEGORY_URL.format(slug=slug), headers=HEADERS, timeout=25
            )
            if response.status_code != 200:
                logger.warning(f"[For9a] category {slug} failed ({response.status_code})")
                continue
            props = _page_props(response.text) or {}
            items = (props.get("opportunities") or {}).get("data") or []
        except Exception as e:
            logger.warning(f"[For9a] category {slug} error: {e}")
            continue

        bucket = [
            item for item in items
            if item.get("url")
            and not item.get("closed")
            and not _is_expired(item.get("deadline"))
        ]
        buckets.append(bucket)

    candidates: List[Dict[str, Any]] = []
    seen = set()
    round_idx = 0
    while len(candidates) < limit:
        added = False
        for bucket in buckets:
            if round_idx < len(bucket):
                item = bucket[round_idx]
                url = item.get("url")
                if url not in seen:
                    seen.add(url)
                    candidates.append(item)
                added = True
                if len(candidates) >= limit:
                    break
        if not added:
            break
        round_idx += 1
    return candidates


def _detail_text(url: str, item: Dict[str, Any]) -> str:
    lines = [f"Title: {item.get('title', '')}"]
    category = (item.get("category") or {}).get("name")
    if category:
        lines.append(f"Category: {category}")
    funding = (item.get("fundingType") or {}).get("name")
    if funding:
        lines.append(f"Funding: {funding}")
    deadline = item.get("deadline")
    if deadline:
        lines.append(f"Deadline: {deadline}")
    org = (item.get("organization") or {}).get("name")
    if org:
        lines.append(f"Organization: {org}")
    locations = item.get("locations") or []
    if locations:
        lines.append(
            "Location: " + ", ".join(str(loc.get("name")) for loc in locations if isinstance(loc, dict))
        )
    if item.get("is_remote"):
        lines.append("Remote: yes")
    lines.append(f"URL: {url}")

    body_parts: List[str] = []
    try:
        response = requests.get(url, headers=HEADERS, timeout=25)
        props = _page_props(response.text) if response.status_code == 200 else None
        opportunity = ((props or {}).get("data") or {}).get("opportunity") or {}
    except Exception as e:
        logger.warning(f"[For9a] detail fetch failed for {url}: {e}")
        opportunity = {}

    for section in opportunity.get("descriptions") or []:
        if not isinstance(section, dict):
            continue
        header = section.get("header") or ""
        body = _clean_text(section.get("body") or "")
        if body:
            body_parts.append(f"{header}: {body}" if header else body)
    for key in ("applicant_criteria", "opportunity_criteria", "education_requirements"):
        value = opportunity.get(key)
        if value:
            text = _clean_text(value) if isinstance(value, str) else str(value)
            if text:
                body_parts.append(f"{key.replace('_', ' ').title()}: {text}")

    apply_link = opportunity.get("apply_link")
    if apply_link:
        body_parts.append(f"Apply link: {apply_link}")

    return "\n".join(lines) + "\n\n" + "\n\n".join(body_parts)


def scrape_for9a(limit: int = 5) -> List[OpportunityExtracted]:
    logger.info("Scraping For9a (for9a.com)...")
    candidates = _fetch_candidates(limit)
    results: List[OpportunityExtracted] = []

    for item in candidates:
        url = item.get("url")
        if not url:
            continue
        text = _detail_text(url, item)
        tags = [
            str(t.get("keyword"))
            for t in (item.get("tags") or [])
            if isinstance(t, dict) and t.get("keyword") and t.get("keyword").isascii()
        ][:8]
        extracted = extract_opportunity_json(
            text, url, "for9a", check_title=True, field_tags=tags
        )
        if not extracted or not extracted.get("title"):
            continue

        extracted["source_url"] = url
        extracted["source_name"] = "For9a"
        if tags and not extracted.get("field_tags"):
            extracted["field_tags"] = tags
        deadline = item.get("deadline")
        if deadline and not extracted.get("deadline"):
            extracted["deadline"] = f"{deadline[:10]}T23:59:59Z"

        try:
            opportunity = OpportunityExtracted(**extracted)
            results.append(opportunity)
            logger.info(f"[For9a] Successfully extracted: {opportunity.title}")
        except Exception as e:
            if "Deadline is in the past" in str(e):
                logger.info(f"[For9a] Skipping expired: {url}")
            else:
                logger.warning(f"[For9a] Validation failed for {url}: {e}")

    return results
