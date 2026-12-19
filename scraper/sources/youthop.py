"""
Youth Opportunities (youthop.com) exposes a custom WordPress REST payload:
the list endpoint only returns id/title/deadline/category/region, while the
single-post endpoint returns the standard fields (link/content/date).
So we list first, then fetch each candidate's full post.
"""
import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List
import requests
from bs4 import BeautifulSoup
from scraper.schema import OpportunityExtracted
from scraper.llm import extract_opportunity_json

logger = logging.getLogger("scraper.sources.youthop")

BASE_URL = "https://www.youthop.com"
LIST_URL = f"{BASE_URL}/wp-json/wp/v2/posts"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
}
EXCLUDED_CATEGORIES = {"jobs"}


def _is_expired(deadline_ts: Any) -> bool:
    try:
        ts = int(deadline_ts)
    except (TypeError, ValueError):
        return False
    return datetime.fromtimestamp(ts, tz=timezone.utc) < datetime.now(timezone.utc)


def _clean_text(html: str) -> str:
    return BeautifulSoup(html or "", "html.parser").get_text(" ", strip=True)


def _fetch_detail(post_id: int) -> Dict[str, Any]:
    response = requests.get(f"{LIST_URL}/{post_id}", headers=HEADERS, timeout=30)
    response.raise_for_status()
    return response.json()


def scrape_youthop(limit: int = 5) -> List[OpportunityExtracted]:
    logger.info("Scraping Youth Opportunities (youthop.com)...")
    try:
        response = requests.get(
            LIST_URL,
            headers=HEADERS,
            params={"per_page": max(limit * 3, 12)},
            timeout=45,
        )
        if response.status_code != 200:
            logger.warning(f"[Youthop] list request failed ({response.status_code})")
            return []
        posts = response.json()
    except Exception as e:
        logger.warning(f"[Youthop] list error: {e}")
        return []

    candidates: List[Dict[str, Any]] = []
    for post in posts:
        category = post.get("category") or {}
        cat_name = category.get("name") if isinstance(category, dict) else str(category)
        if (cat_name or "").lower() in EXCLUDED_CATEGORIES:
            continue
        deadline_ts = post.get("deadline")
        if post.get("has-deadline") and _is_expired(deadline_ts):
            continue
        candidates.append(post)
        if len(candidates) >= limit * 2:
            break

    results: List[OpportunityExtracted] = []
    for post in candidates:
        if len(results) >= limit:
            break
        post_id = post.get("id")
        if not post_id:
            continue
        try:
            detail = _fetch_detail(post_id)
        except Exception as e:
            logger.warning(f"[Youthop] detail fetch failed for {post_id}: {e}")
            continue

        link = detail.get("link") or ""
        title = _clean_text((detail.get("title") or {}).get("rendered", ""))
        content = _clean_text((detail.get("content") or {}).get("rendered", ""))
        if not link or not title:
            continue

        category = post.get("category") or {}
        cat_name = category.get("name") if isinstance(category, dict) else ""
        deadline_iso = ""
        if post.get("has-deadline") and post.get("deadline"):
            try:
                deadline_iso = datetime.fromtimestamp(
                    int(post["deadline"]), tz=timezone.utc
                ).strftime("%Y-%m-%dT%H:%M:%SZ")
            except (ValueError, TypeError, OSError):
                deadline_iso = ""

        meta_lines = [f"Title: {title}"]
        if cat_name:
            meta_lines.append(f"Category: {cat_name}")
        if deadline_iso:
            meta_lines.append(f"Deadline: {deadline_iso}")
        if post.get("region"):
            meta_lines.append(f"Location: {post['region']}")
        full_text = "\n".join(meta_lines) + "\n\n" + content

        extracted = extract_opportunity_json(
            full_text, link, "youthop", check_title=True, field_tags=[cat_name] if cat_name else []
        )
        if not extracted or not extracted.get("title"):
            continue

        extracted["source_url"] = link
        extracted["source_name"] = "Youth Opportunities"
        if cat_name and not extracted.get("field_tags"):
            extracted["field_tags"] = [cat_name]
        if deadline_iso and not extracted.get("deadline"):
            extracted["deadline"] = deadline_iso
        if post.get("region") and not extracted.get("location"):
            extracted["location"] = str(post["region"])

        try:
            item = OpportunityExtracted(**extracted)
            results.append(item)
            logger.info(f"[Youth Opportunities] Successfully extracted: {item.title}")
        except Exception as e:
            if "Deadline is in the past" in str(e):
                logger.info(f"[Youth Opportunities] Skipping expired: {link}")
            else:
                logger.warning(f"[Youth Opportunities] Validation failed for {link}: {e}")

    return results
