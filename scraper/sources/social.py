"""Social opportunity discovery.

Bluesky: public AT Protocol search API (no auth required).
X (Twitter): official API v2 recent search, requires X_BEARER_TOKEN with an
  API tier that allows search (the free tier does not).

LinkedIn is intentionally not scraped: it exposes no public post-search API
and scraping member posts violates its Terms of Service.
"""
import os
import logging
import requests
from datetime import datetime, timedelta, timezone
from typing import List, Dict, Any
from scraper.schema import OpportunityExtracted
from scraper.llm import extract_opportunity_json

logger = logging.getLogger("scraper.sources.social")

HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; OpportuneBot/1.0)"}

BLUESKY_SEARCH_URL = "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts"
BLUESKY_QUERIES = [
    "fully funded fellowship",
    "scholarship deadline",
    "hackathon deadline",
    "grant application",
]
BLUESKY_MAX_AGE_DAYS = 30

X_SEARCH_URL = "https://api.x.com/2/tweets/search/recent"
X_QUERY = (
    '("fully funded" OR fellowship OR scholarship OR grant OR hackathon) '
    "(apply OR application OR deadline) -is:retweet lang:en"
)

OPPORTUNITY_KEYWORDS = (
    "fellowship", "scholarship", "grant", "hackathon", "competition",
    "funded", "funding", "deadline", "apply", "application", "research",
    "internship", "conference", "summit", "award", "prize", "program",
)


def _looks_relevant(text: str) -> bool:
    lowered = text.lower()
    return len(lowered) >= 20 and any(kw in lowered for kw in OPPORTUNITY_KEYWORDS)


def _interleave(buckets: List[List[Dict[str, Any]]], limit: int) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    round_idx = 0
    while len(out) < limit:
        added = False
        for bucket in buckets:
            if round_idx < len(bucket):
                out.append(bucket[round_idx])
                added = True
                if len(out) >= limit:
                    break
        if not added:
            break
        round_idx += 1
    return out


def _extract_posts(
    candidates: List[Dict[str, Any]], source_name: str, limit: int
) -> List[OpportunityExtracted]:
    results: List[OpportunityExtracted] = []
    for cand in candidates[:limit]:
        extracted = extract_opportunity_json(
            cand["text"], cand["url"], source_name, check_title=True, field_tags=[]
        )
        if not extracted or not extracted.get("title"):
            continue

        extracted["source_url"] = cand["url"]
        extracted["source_name"] = source_name
        if not extracted.get("type"):
            extracted["type"] = "other"
        if cand.get("application_url") and not extracted.get("application_url"):
            extracted["application_url"] = cand["application_url"]

        try:
            item = OpportunityExtracted(**extracted)
            results.append(item)
            logger.info(f"[{source_name}] Successfully extracted: {item.title}")
        except Exception as e:
            logger.warning(f"[{source_name}] Validation failed for {cand['url']}: {e}")
    return results


def _bluesky_external_link(post: Dict[str, Any]) -> str:
    embed = post.get("embed") or {}
    external = embed.get("external") or {}
    return external.get("uri") or ""


def scrape_bluesky(limit: int = 5) -> List[OpportunityExtracted]:
    logger.info("Searching Bluesky for opportunities...")
    cutoff = datetime.now(timezone.utc) - timedelta(days=BLUESKY_MAX_AGE_DAYS)
    seen = set()
    buckets: List[List[Dict[str, Any]]] = []

    for query in BLUESKY_QUERIES:
        try:
            response = requests.get(
                BLUESKY_SEARCH_URL,
                params={"q": query, "limit": 5, "sort": "latest"},
                headers=HEADERS,
                timeout=20,
            )
            if response.status_code != 200:
                logger.warning(f"[Bluesky] search failed ({response.status_code}) for '{query}'")
                continue
            posts = response.json().get("posts", []) or []
        except Exception as e:
            logger.warning(f"[Bluesky] search error for '{query}': {e}")
            continue

        bucket: List[Dict[str, Any]] = []
        for post in posts:
            uri = post.get("uri") or ""
            record = post.get("record") or {}
            handle = (post.get("author") or {}).get("handle") or ""
            rkey = uri.rsplit("/", 1)[-1] if uri else ""
            text = (record.get("text") or "").strip()
            if not handle or not rkey or not _looks_relevant(text):
                continue
            url = f"https://bsky.app/profile/{handle}/post/{rkey}"
            if url in seen:
                continue

            created_at = record.get("createdAt") or ""
            try:
                created_dt = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
                if created_dt < cutoff:
                    continue
            except ValueError:
                pass

            seen.add(url)
            external = _bluesky_external_link(post)
            full_text = text + (f"\nLink: {external}" if external else "")
            if created_at:
                full_text += f"\nPosted: {created_at}"
            bucket.append(
                {"text": full_text, "url": url, "application_url": external or None}
            )
        buckets.append(bucket)

    candidates = _interleave(buckets, limit)
    return _extract_posts(candidates, "Bluesky", limit)


def scrape_x(limit: int = 5) -> List[OpportunityExtracted]:
    token = os.environ.get("X_BEARER_TOKEN")
    if not token:
        logger.info(
            "X_BEARER_TOKEN not set — skipping X search "
            "(official X API requires a paid bearer token)"
        )
        return []

    logger.info("Searching X for opportunities...")
    try:
        response = requests.get(
            X_SEARCH_URL,
            params={
                "query": X_QUERY,
                "max_results": max(10, min(limit * 2, 100)),
                "tweet.fields": "created_at,entities",
                "expansions": "author_id",
                "user.fields": "username",
            },
            headers={"Authorization": f"Bearer {token}"},
            timeout=20,
        )
        if response.status_code != 200:
            logger.warning(f"[X] search failed ({response.status_code}): {response.text[:200]}")
            return []
        payload = response.json()
    except Exception as e:
        logger.warning(f"[X] search error: {e}")
        return []

    users = {
        user.get("id"): user.get("username")
        for user in payload.get("includes", {}).get("users", []) or []
    }
    candidates: List[Dict[str, Any]] = []
    for tweet in payload.get("data", []) or []:
        tweet_id = tweet.get("id") or ""
        text = (tweet.get("text") or "").strip()
        if not tweet_id or not _looks_relevant(text):
            continue
        username = users.get(tweet.get("author_id"), "i")
        url = f"https://x.com/{username}/status/{tweet_id}"
        expanded_urls = [
            u.get("expanded_url") or u.get("unwound_url") or ""
            for u in (tweet.get("entities", {}).get("urls", []) or [])
        ]
        expanded_urls = [u for u in expanded_urls if u and "x.com" not in u and "twitter.com" not in u]
        full_text = text
        if expanded_urls:
            full_text += "\nLinks:\n" + "\n".join(expanded_urls)
        if tweet.get("created_at"):
            full_text += f"\nPosted: {tweet['created_at']}"
        candidates.append(
            {
                "text": full_text,
                "url": url,
                "application_url": expanded_urls[0] if expanded_urls else None,
            }
        )

    return _extract_posts(candidates, "X", limit)
