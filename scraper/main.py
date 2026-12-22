import sys
import os
import logging
import asyncio
from typing import Dict, Any, List
from scraper.sources.devpost import scrape_devpost
from scraper.sources.mlh import scrape_mlh
from scraper.sources.unstop import scrape_unstop
from scraper.sources.grantsgov import scrape_grants_gov
from scraper.sources.social import scrape_bluesky, scrape_x
from scraper.sources.wordpress import scrape_wordpress_source
from scraper.sources.youthop import scrape_youthop
from scraper.sources.for9a import scrape_for9a
from scraper.config import SOURCES
from scraper.db import upsert_opportunity, delete_expired_opportunities, verify_database_access
from scraper.agentic_crawler import main as run_agentic_crawler

# Import multi-agent pipeline
try:
    from scraper.agents.pipeline import ScrapingPipeline
    AGENTS_AVAILABLE = True
except ImportError:
    AGENTS_AVAILABLE = False
    logging.warning("Multi-agent pipeline not available, using legacy pipeline")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("scraper.main")

def _annotate_error(message: str) -> None:
    """Surface failures as GitHub Actions annotations when running in CI."""
    print(f"::error::{message.replace(chr(10), ' ')}", flush=True)

def main():
    logger.info("=== Starting Opportune Scraper Pipeline ===")

    # Fail fast (non-zero exit) if Supabase credentials are missing or broken
    # instead of silently collecting items and writing nothing.
    try:
        verify_database_access()
    except Exception as e:
        logger.error(f"Database preflight failed: {e}")
        _annotate_error(f"Database preflight failed: {e}")
        sys.exit(1)

    # Check which pipeline to use
    use_agents = os.environ.get("USE_MULTI_AGENT_PIPELINE", "false").lower() == "true"
    run_agentic = os.environ.get("RUN_AGENTIC_CRAWLER", "false").lower() == "true"

    if use_agents and AGENTS_AVAILABLE:
        logger.info("Using multi-agent pipeline")
        return asyncio.run(run_agent_pipeline())
    else:
        logger.info("Using legacy pipeline")
        return run_legacy_pipeline(run_agentic)

async def run_agent_pipeline():
    """Run the multi-agent pipeline."""
    pipeline = ScrapingPipeline()
    result = await pipeline.run_discovery()
    
    if result["success"]:
        logger.info("Multi-agent pipeline completed successfully")
        stats = result["stats"]
        
        # Print agent statistics
        print("\n" + "=" * 60)
        print("              MULTI-AGENT PIPELINE STATS              ")
        print("=" * 60)
        for agent_name, agent_stats in stats.items():
            print(f"\n{agent_name}:")
            for key, value in agent_stats.items():
                print(f"  {key}: {value}")
        print("=" * 60 + "\n")
        
        sys.exit(0)
    else:
        logger.error(f"Multi-agent pipeline failed: {result['error']}")
        sys.exit(1)

def run_legacy_pipeline(run_agentic):
    """Run the legacy scraping pipeline."""
    sources = [
        {"name": "Devpost", "fn": scrape_devpost},
        {"name": "Major League Hacking", "fn": scrape_mlh},
        {"name": "Unstop", "fn": scrape_unstop},
        {"name": "Grants.gov", "fn": scrape_grants_gov},
        {"name": "Bluesky", "fn": scrape_bluesky},
        {"name": "X", "fn": scrape_x},
        {"name": "Youth Opportunities", "fn": scrape_youthop},
        {"name": "For9a", "fn": scrape_for9a},
    ]

    # WordPress-based aggregators (config-driven)
    for source_config in SOURCES.values():
        def _make_wp_scraper(config):
            return lambda limit=None: scrape_wordpress_source(config, limit=limit)
        sources.append({
            "name": source_config.display_name,
            "fn": _make_wp_scraper(source_config),
        })

    # Add agentic crawler if enabled
    if run_agentic:
        def run_agentic_wrapper(limit=None):
            opportunities = run_agentic_crawler()
            # Convert dict returns to OpportunityExtracted objects
            from scraper.schema import OpportunityExtracted
            items = []
            for opp in opportunities:
                try:
                    items.append(OpportunityExtracted(**opp))
                except Exception as e:
                    logger.warning(f"Skipping invalid agentic opportunity ({opp.get('source_url')}): {e}")
            return items
        
        sources.append({"name": "Agentic Crawler", "fn": run_agentic_wrapper})

    summary: List[Dict[str, Any]] = []
    any_failures = False
    total_upsert_failures = 0

    for source in sources:
        name = source["name"]
        logger.info(f"--- Running Scraper Source: {name} ---")
        try:
            items = source["fn"](limit=5)
            extracted_count = len(items)
            upserted_count = 0
            upsert_failures = 0

            for item in items:
                success = upsert_opportunity(item.model_dump())
                if success:
                    upserted_count += 1
                else:
                    upsert_failures += 1

            total_upsert_failures += upsert_failures
            if extracted_count == 0:
                status = "NO_ITEMS"
            elif upserted_count == 0:
                status = f"UPSERT_FAILED: {upsert_failures}"
            elif upsert_failures > 0:
                status = f"PARTIAL: {upsert_failures} upsert failures"
            else:
                status = "SUCCESS"
            summary.append({
                "source": name,
                "extracted": extracted_count,
                "upserted": upserted_count,
                "status": status,
            })
            logger.info(f"Source {name} finished: Extracted {extracted_count}, Upserted {upserted_count}, Upsert failures {upsert_failures}")

        except Exception as e:
            logger.error(f"Source {name} failed with error: {e}", exc_info=True)
            _annotate_error(f"Source {name} failed: {e}")
            summary.append({
                "source": name,
                "extracted": 0,
                "upserted": 0,
                "status": f"FAILED: {e}",
            })
            any_failures = True

    if total_upsert_failures > 0:
        logger.error(f"{total_upsert_failures} opportunity upsert(s) failed.")
        _annotate_error(f"{total_upsert_failures} opportunity upsert(s) failed — check logs for Supabase errors")
        any_failures = True

    # Remove opportunities whose deadline has passed
    logger.info("--- Deleting expired opportunities ---")
    try:
        deleted_count = delete_expired_opportunities()
    except Exception as e:
        logger.error(f"Expired cleanup failed: {e}", exc_info=True)
        _annotate_error(f"Expired cleanup failed: {e}")
        deleted_count = f"FAILED: {e}"
        any_failures = True

    # Print Summary Table
    print("\n" + "=" * 60)
    print("                SCRAPER EXECUTION SUMMARY                ")
    print("=" * 60)
    print(f"{'Source':<25} | {'Extracted':<10} | {'Upserted':<10} | {'Status'}")
    print("-" * 60)
    for row in summary:
        print(f"{row['source']:<25} | {row['extracted']:<10} | {row['upserted']:<10} | {row['status']}")
    print("-" * 60)
    print(f"Expired opportunities deleted: {deleted_count}")
    print("=" * 60 + "\n")

    if any_failures:
        logger.error("One or more sources failed during execution.")
        sys.exit(1)
    else:
        logger.info("All scraper sources completed successfully.")
        sys.exit(0)

if __name__ == "__main__":
    main()