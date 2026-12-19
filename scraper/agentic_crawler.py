"""
Agentic background crawler for opportunity discovery.
Uses AI to decide what to fetch and where to go next.
"""
import asyncio
import os
import re
import sys
import logging
from typing import List, Dict, Any, Optional
from datetime import datetime
from urllib.parse import urlparse, urljoin, parse_qs, urlencode
import requests

try:
    from crawl4ai import AsyncWebCrawler, BrowserConfig, CrawlerRunConfig
    from crawl4ai.markdown_generation_strategy import DefaultMarkdownGenerator

    CRAWL4AI_AVAILABLE = True
except ImportError:
    CRAWL4AI_AVAILABLE = False
    AsyncWebCrawler = BrowserConfig = CrawlerRunConfig = None
    DefaultMarkdownGenerator = None

# Add parent directory to path for imports
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    from scraper.db import upsert_opportunity
    from scraper.llm import extract_opportunity_json
except ImportError:
    # Fallback imports for standalone execution
    from db import upsert_opportunity
    from llm import extract_opportunity_json

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("scraper.agentic_crawler")

# Configuration
# devpost.com is included: its listing page blocks plain requests (403) and
# its hackathon tiles link to <slug>.devpost.com microsites, which Crawl4AI
# renders correctly. mlh.io is NOT included: its event cards link to external
# hackathon sites outside this allowlist and are handled by sources/mlh.py.
ALLOWED_DOMAINS = [
    "opportunitiescorners.com",
    "www.opportunitiescircle.com",
    "scholarships-positions.com",
    "youthopportunities.org",
    "fullyfundedscholarships.com",
    "devpost.com",
]

STARTING_URLS = [
    "https://opportunitiescorners.com",
    "https://www.opportunitiescircle.com",
    "https://www.scholarships-positions.com",
    "https://www.youthopportunities.org",
    "https://www.fullyfundedscholarships.com",
    "https://devpost.com/hackathons",
]

# Tags to focus on (from Part 1 of tag-scoping prompt)
TOP_TAGS = [
    "artificial intelligence",
    "machine learning",
    "data science",
    "web3",
    "blockchain",
    "climate tech",
    "sustainability",
    "healthcare",
    "fintech",
    "education",
]

# The extraction prompt suggests shorthand tags like ['ai', 'web3'], so match
# the focus areas through word-boundary aliases instead of literal substrings.
TOP_TAG_ALIASES = {
    "artificial intelligence": [
        "artificial intelligence", "ai", "ml", "machine learning", "deep learning",
        "llm", "nlp", "computer vision", "generative ai",
    ],
    "machine learning": [
        "machine learning", "ml", "ai", "deep learning", "data science",
    ],
    "data science": [
        "data science", "data analytics", "machine learning", "statistics",
    ],
    "web3": ["web3", "crypto", "cryptocurrency", "blockchain", "defi", "smart contracts"],
    "blockchain": ["blockchain", "web3", "crypto", "smart contracts"],
    "climate tech": [
        "climate tech", "climate", "cleantech", "clean tech", "renewable energy",
        "clean energy", "decarbonization",
    ],
    "sustainability": ["sustainability", "sustainable", "environment", "conservation"],
    "healthcare": [
        "healthcare", "health", "medicine", "medical", "biomedical",
        "life sciences", "biology", "public health",
    ],
    "fintech": ["fintech", "financial technology", "finance", "banking", "payments"],
    "education": ["education", "educational", "edtech", "teaching", "literacy"],
}

def matches_focus_tags(extracted: Dict[str, Any]) -> bool:
    content = " ".join(
        [
            str(extracted.get("title", "")),
            str(extracted.get("description", "")),
            " ".join(str(tag) for tag in (extracted.get("field_tags") or [])),
        ]
    )
    for tag in TOP_TAGS:
        aliases = TOP_TAG_ALIASES.get(tag, [tag])
        for alias in aliases:
            if re.search(rf"\b{re.escape(alias)}\b", content, re.IGNORECASE):
                return True
    return False

class BrowsingConfig:
    def __init__(self, max_fetches: int):
        self.max_fetches = max_fetches
        self.current_fetches = 0
        self.allowlist = ALLOWED_DOMAINS.copy()
        self.visited_urls = set()
        self.agent_log = []

    def can_fetch(self) -> bool:
        return self.current_fetches < self.max_fetches

    def record_fetch(self, url: str, action: str, result: str):
        self.agent_log.append({
            "timestamp": datetime.now().isoformat(),
            "url": url,
            "action": action,
            "result": result,
        })
        logger.info(f"[Agent Log] {action} {url}: {result}")

def extract_domain(url: str) -> Optional[str]:
    try:
        parsed = urlparse(url)
        return parsed.netloc
    except:
        return None

def _normalize_url(url: str) -> str:
    """Canonicalize scheme/host/path and drop tracking params so the same
    page isn't fetched twice."""
    try:
        parsed = urlparse(url.strip())
        if not parsed.scheme or not parsed.netloc:
            return url.strip()
        path = parsed.path or "/"
        if path != "/":
            path = path.rstrip("/")
        query = {
            key: value
            for key, value in parse_qs(parsed.query).items()
            if not key.lower().startswith(("utm_", "ref_"))
        }
        return parsed._replace(
            netloc=parsed.netloc.lower(),
            path=path,
            query=urlencode(query, doseq=True),
            fragment="",
        ).geturl()
    except Exception:
        return url

DEVPOST_NON_HACKATHON_SUBDOMAINS = {"www", "info", "help", "secure", "assets", "static"}

def is_devpost_hackathon_host(host: str) -> bool:
    """Devpost hackathons live on <slug>.devpost.com microsites."""
    host = (host or "").lower().split(":")[0]
    if not host.endswith(".devpost.com"):
        return False
    subdomain = host[: -len(".devpost.com")]
    return bool(subdomain) and "." not in subdomain and subdomain not in DEVPOST_NON_HACKATHON_SUBDOMAINS

def _is_listing_url(url: str) -> bool:
    """True for homepages/category/index pages where LLM extraction is wasted."""
    parsed = urlparse(url)
    host = parsed.netloc.lower()
    path = parsed.path.lower().rstrip("/")
    if is_devpost_hackathon_host(host):
        return False
    if not path:
        return True
    if any(
        marker in f"{path}/"
        for marker in ("/category/", "/tag/", "/author/", "/page/", "/search")
    ):
        return True
    if "?s=" in url.lower() or "paged=" in url.lower():
        return True
    if path in (
        "/hackathons", "/events", "/opportunities", "/scholarships",
        "/competitions", "/fellowships",
    ):
        return True
    if re.match(r"^/seasons/\d+/events$", path):
        return True
    return False

def is_domain_allowed(url: str, config: BrowsingConfig) -> bool:
    domain = extract_domain(url)
    if not domain:
        return False
    
    return any(
        domain == allowed or domain.endswith(f".{allowed}")
        for allowed in config.allowlist
    )

# Be polite to the sites we crawl — a short pause between page fetches.
POLITE_DELAY_SECONDS = float(os.environ.get("CRAWL_DELAY_SECONDS", "1.5"))
# Per-page ceiling for the browser-based fetch before we fall back.
CRAWL4AI_PAGE_TIMEOUT = float(os.environ.get("CRAWL4AI_PAGE_TIMEOUT", "45"))


def _run_config() -> "CrawlerRunConfig":
    """Per-page crawl config: render JS, emit Markdown, respect robots.txt."""
    return CrawlerRunConfig(
        check_robots_txt=True,
        markdown_generator=DefaultMarkdownGenerator(),
        delay_before_return_html=1.0,
        verbose=False,
    )


def _extract_markdown(result: Any) -> str:
    """Pull plain Markdown text out of a CrawlResult."""
    markdown = getattr(result, "markdown", None)
    if markdown is None:
        return ""
    if isinstance(markdown, str):
        return markdown
    # MarkdownGenerationResult: prefer the filtered/fit variant, fall back
    # to the raw markdown.
    text = getattr(markdown, "fit_markdown", None) or getattr(
        markdown, "raw_markdown", ""
    )
    return text or ""


def _extract_links(result: Any) -> List[Dict[str, str]]:
    """Normalize Crawl4AI's internal/external link dicts to {href, text}."""
    links: List[Dict[str, str]] = []
    raw_links = getattr(result, "links", None) or {}
    for group in ("internal", "external"):
        for link in raw_links.get(group, []) or []:
            href = link.get("href") if isinstance(link, dict) else None
            if not href or not href.startswith("http"):
                continue
            links.append(
                {
                    "href": href,
                    "text": (link.get("text") or "").strip(),
                }
            )
    return links


async def _fetch_with_crawl4ai(
    url: str, crawler: "AsyncWebCrawler"
) -> Optional[Dict[str, Any]]:
    """Browser-rendered fetch via Crawl4AI. Returns None on any failure so
    the caller can fall back to the plain requests path."""
    try:
        result = await asyncio.wait_for(
            crawler.arun(url, config=_run_config()),
            timeout=CRAWL4AI_PAGE_TIMEOUT,
        )
    except asyncio.TimeoutError:
        logger.warning(f"[crawl4ai] {url}: timed out after {CRAWL4AI_PAGE_TIMEOUT}s")
        return None
    except Exception as e:
        logger.warning(f"[crawl4ai] {url}: {e}")
        return None

    if result is None or not getattr(result, "success", False):
        status = getattr(result, "status_code", None)
        err = getattr(result, "error_message", None) or "unknown error"
        logger.warning(f"[crawl4ai] {url}: failed (status={status}): {err}")
        return None

    text = _extract_markdown(result)[:15000]
    if not text.strip():
        logger.warning(f"[crawl4ai] {url}: empty markdown result")
        return None

    links = _extract_links(result)
    final_url = getattr(result, "redirected_url", None) or url
    return {"text": text, "links": links, "url": final_url}


def _fetch_with_requests(url: str) -> Dict[str, Any]:
    """Legacy plain-HTTP fetch — fallback when Crawl4AI can't render a page."""
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    response = requests.get(url, headers=headers, timeout=15)

    if response.status_code != 200:
        return {"error": f"HTTP {response.status_code}"}

    # Extract text content
    text = response.text
    # Simple text extraction (remove HTML tags)
    text = re.sub(r'<[^>]+>', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    text = text[:15000]  # Limit length

    # Extract links
    links = []
    link_pattern = r'<a[^>]+href=["\']([^"\']+)["\'][^>]*>([^<]*)</a>'
    for match in re.finditer(link_pattern, response.text, re.IGNORECASE):
        href = match.group(1)
        link_text = match.group(2).strip()

        # Resolve relative URLs
        if href.startswith('/'):
            href = urljoin(url, href)
        elif not href.startswith('http'):
            continue

        links.append({"href": href, "text": link_text})

    return {"text": text, "links": links, "url": url}


async def fetch_page(
    url: str, config: BrowsingConfig, crawler: Optional["AsyncWebCrawler"] = None
) -> Dict[str, Any]:
    """Fetch a page and extract content and links.

    Uses the shared Crawl4AI browser when available (JS-rendered pages,
    clean Markdown), falling back to a plain requests.get() on failure.
    """
    if not config.can_fetch():
        return {"error": "Fetch budget exceeded"}

    url = _normalize_url(url)

    if not is_domain_allowed(url, config):
        return {"error": f"Domain not in allowlist: {extract_domain(url)}"}

    if url in config.visited_urls:
        return {"error": "URL already visited"}

    config.visited_urls.add(url)
    config.current_fetches += 1

    page: Optional[Dict[str, Any]] = None
    engine = "crawl4ai" if crawler is not None else "requests"

    if crawler is not None:
        page = await _fetch_with_crawl4ai(url, crawler)
        if page is None:
            engine = "requests-fallback"

    if page is None:
        try:
            page = _fetch_with_requests(url)
        except Exception as e:
            config.record_fetch(url, "fetch", f"Error: {str(e)}")
            return {"error": str(e)}

    if page.get("error"):
        config.record_fetch(url, "fetch", f"{engine}: {page['error']}")
        return page

    config.record_fetch(
        url, "fetch", f"{engine} success - {len(page.get('links', []))} links found"
    )
    return page

def should_follow_link(link: Dict[str, str], context: str) -> bool:
    """AI decision: should the agent follow this link?"""
    # Heuristic-based implementation

    href = link["href"].lower()
    text = link["text"].lower()
    host = (urlparse(href).netloc or "").lower()

    # Devpost hackathon microsites are detail pages (path is often just "/"),
    # while info/help/www devpost subdomains are marketing pages.
    if host.endswith(".devpost.com"):
        return is_devpost_hackathon_host(host)

    # Skip common non-opportunity links. NOTE: pagination markers
    # ("page/", "/page/") used to be in here, which meant the crawler
    # could never move past page 1 of any listing. Removed.
    skip_patterns = [
        "privacy", "terms", "contact", "about", "advertise", "subscribe",
        "whatsapp", "telegram", "facebook", "twitter", "instagram",
        "login", "register", "signin", "signup",
        "wp-admin", "xmlrpc", "feed", "mailto:", "javascript:", "#",
        "/portfolio/", "redirect?page=", "/users/",
    ]

    for pattern in skip_patterns:
        if pattern in href:
            return False

    # Follow links that look like opportunities
    opportunity_patterns = [
        "scholarship", "fellowship", "internship", "grant", "competition",
        "hackathon", "summit", "conference", "program", "funded",
        "opportunity", "call for", "apply", "challenge",
    ]

    for pattern in opportunity_patterns:
        if pattern in href or pattern in text:
            return True

    # Follow category/index/pagination pages so we don't get stuck on page 1
    category_patterns = [
        "category", "tag", "opportunities", "programs", "fellowships",
        "page/", "/page/", "?paged=", "load-more", "/page-",
    ]

    for pattern in category_patterns:
        if pattern in href:
            return True

    # Fallback: catch slug-style detail-page URLs that don't contain any of
    # the keywords above (e.g. "/global-ai-summit-2026" or
    # "/some-org-research-grant"). These are exactly the links a
    # keyword-only filter misses, which was a big chunk of the "shallow"
    # problem.
    path = urlparse(link["href"]).path.strip("/")
    segments = [s for s in path.split("/") if s]
    if segments:
        last_segment = segments[-1]
        looks_like_slug = (
            len(last_segment) > 12
            and "-" in last_segment
            and not last_segment.isdigit()
        )
        if looks_like_slug:
            return True

    return False

async def agentic_crawl(config: BrowsingConfig) -> List[Dict[str, Any]]:
    """Main agentic crawling loop.

    One shared Crawl4AI browser is created for the whole run when the
    package is installed; otherwise every page falls back to requests.
    """
    opportunities = []
    urls_to_visit = [_normalize_url(u) for u in STARTING_URLS]

    logger.info(f"Starting agentic crawl with {config.max_fetches} fetch budget")
    logger.info(f"Focus tags: {TOP_TAGS}")
    if CRAWL4AI_AVAILABLE:
        logger.info("Crawl4AI available — using browser rendering + Markdown")
    else:
        logger.warning(
            "Crawl4AI not installed — falling back to plain requests fetching"
        )

    if CRAWL4AI_AVAILABLE:
        browser_config = BrowserConfig(headless=True, enable_stealth=True, verbose=False)
        async with AsyncWebCrawler(config=browser_config) as crawler:
            return await _crawl_loop(config, urls_to_visit, opportunities, crawler)
    return await _crawl_loop(config, urls_to_visit, opportunities, None)


def _link_priority(link: Dict[str, str]) -> int:
    """Rank links so detail pages are queued before category/index pages."""
    href = link["href"].lower()
    parsed = urlparse(href)
    host = (parsed.netloc or "").lower()
    path = parsed.path

    if is_devpost_hackathon_host(host):
        return 3

    if any(
        marker in href
        for marker in ("/category/", "/tag/", "/page/", "paged=", "/author/")
    ):
        return 0

    if any(
        keyword in href
        for keyword in (
            "scholarship", "fellowship", "internship", "grant", "competition",
            "hackathon", "summit", "conference", "challenge", "funded",
        )
    ):
        return 2

    segments = [s for s in path.strip("/").split("/") if s]
    if segments:
        last_segment = segments[-1]
        if len(last_segment) > 12 and "-" in last_segment and not last_segment.isdigit():
            return 2
    return 1


async def _crawl_loop(
    config: BrowsingConfig,
    urls_to_visit: List[str],
    opportunities: List[Dict[str, Any]],
    crawler: Optional["AsyncWebCrawler"],
) -> List[Dict[str, Any]]:
    while urls_to_visit and config.can_fetch():
        url = urls_to_visit.pop(0)

        page = await fetch_page(url, config, crawler)

        if page.get("error"):
            await asyncio.sleep(POLITE_DELAY_SECONDS)
            continue

        # Skip LLM extraction on listing/category/home pages — the model
        # can't return a single coherent opportunity from them and the calls
        # only burn the Groq rate limit.
        if _is_listing_url(page.get("url") or url):
            config.record_fetch(url, "extract", "Skipped - listing/index page")
        else:
            extracted = extract_opportunity_json(
                page["text"],
                page["url"],
                "agentic_crawler",
                check_title=True,
                field_tags=[]
            )

            if extracted:
                # Check if it matches our focus tags
                if matches_focus_tags(extracted):
                    opportunities.append(extracted)
                    config.record_fetch(url, "extract", f"Opportunity extracted: {extracted.get('title', 'Unknown')}")
                else:
                    config.record_fetch(url, "extract", "Skipped - doesn't match focus tags")
            else:
                config.record_fetch(url, "extract", "Not an opportunity page")

        # Decide which links to follow, preferring detail pages over indices
        relevant_links = [
            link for link in page.get("links", [])
            if should_follow_link(link, page["text"])
            and is_domain_allowed(_normalize_url(link["href"]), config)
        ]
        relevant_links.sort(key=_link_priority, reverse=True)

        # Add relevant links to visit queue (limit to avoid explosion)
        for link in relevant_links[:5]:  # Max 5 links per page
            href = _normalize_url(link["href"])
            if href not in config.visited_urls and href not in urls_to_visit:
                urls_to_visit.append(href)

        logger.info(f"Added {len(relevant_links[:5])} links to queue. Queue size: {len(urls_to_visit)}")

        # Polite pacing between page fetches
        await asyncio.sleep(POLITE_DELAY_SECONDS)

    return opportunities

def main():
    """Run the agentic crawler and return results."""
    logger.info("=== Starting Agentic Background Crawler ===")
    
    # Create browsing config with fetch budget
    max_fetches = int(os.environ.get("AGENTIC_MAX_FETCHES", "50"))
    config = BrowsingConfig(max_fetches=max_fetches)  # 50 fetches per run by default
    
    # Run agentic crawl
    import asyncio
    opportunities = asyncio.run(agentic_crawl(config))
    
    # Upsert opportunities to database
    upserted_count = 0
    for opp in opportunities:
        success = upsert_opportunity(opp)
        if success:
            upserted_count += 1
    
    # Print agent log summary
    logger.info("=== Agent Path Summary ===")
    for log_entry in config.agent_log:
        logger.info(f"{log_entry['timestamp']} - {log_entry['action']} - {log_entry['url']}: {log_entry['result']}")
    
    logger.info(f"=== Crawl Complete ===")
    logger.info(f"Total fetches: {config.current_fetches}/{config.max_fetches}")
    logger.info(f"Opportunities extracted: {len(opportunities)}")
    logger.info(f"Opportunities upserted: {upserted_count}")
    
    # Save agent log to file for debugging
    try:
        with open("agent_log.json", "w") as f:
            import json
            json.dump(config.agent_log, f, indent=2)
        logger.info("Agent log saved to agent_log.json")
    except Exception as e:
        logger.warning(f"Could not save agent log: {e}")
    
    return opportunities  # Return for integration with main scraper

if __name__ == "__main__":
    main()