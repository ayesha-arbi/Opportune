"""
Source configuration for opportunity aggregators.
Adding new sources should only require adding a config entry here.
"""
from typing import Literal, List, Optional
from pydantic import BaseModel

class SourceConfig(BaseModel):
    """Configuration for a single opportunity source."""
    name: str  # Internal name (e.g., 'opportunities_corners')
    display_name: str  # Human-readable name (e.g., 'Opportunities Corners')
    base_url: str
    discovery_method: Literal['wp_rest_api', 'rss_feed', 'html_scrape']
    discovery_endpoint: Optional[str] = None  # e.g., '/wp-json/wp/v2/posts' or '/feed/'
    
    # Category filtering for sites that mix advice content with opportunities
    included_categories: Optional[List[str]] = None  # Only include these categories
    excluded_categories: Optional[List[str]] = None  # Exclude these categories
    
    # Maximum number of items to fetch per run
    limit: int = 10
    
    # Site-specific extraction hints
    check_title_for_deadline: bool = True  # Many aggregators put deadline info in titles
    default_remote: bool = False  # Don't assume remote for location-specific programs

# WordPress-based opportunity aggregators
OPPORTUNITIES_CORNERS = SourceConfig(
    name="opportunities_corners",
    display_name="Opportunities Corners",
    base_url="https://opportunitiescorners.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Scholarship Guidelines", 
        "Visa Guide", 
        "Blog",
        "How to",
        "Tips",
        "Guides"
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

OPPORTUNITIES_CIRCLE = SourceConfig(
    name="opportunities_circle", 
    display_name="Opportunities Circle",
    base_url="https://www.opportunitiescircle.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Blog",
        "Tips",
        "Guides", 
        "How to",
        "Study Abroad Tips"
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

# Additional opportunity aggregators
SCHOLARSHIPS_POSITIONS = SourceConfig(
    name="scholarships_positions",
    display_name="Scholarships Positions",
    base_url="https://www.scholarships-positions.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Blog",
        "Tips",
        "Guides",
        "News",
        "Articles"
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

YOUTHOPPORTUNITIES = SourceConfig(
    name="youth_opportunities",
    display_name="Youth Opportunities",
    base_url="https://www.youthopportunities.org",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Blog",
        "Tips",
        "Guides",
        "News"
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

FULLYFUNDEDSCHOLARSHIPS = SourceConfig(
    name="fully_funded_scholarships",
    display_name="Fully Funded Scholarships",
    base_url="https://www.fullyfundedscholarships.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Blog",
        "Tips",
        "Guides",
        "News"
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

OPPORTUNITY_DESK = SourceConfig(
    name="opportunity_desk",
    display_name="Opportunity Desk",
    base_url="https://opportunitydesk.org",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Our Blog",
        "Hot Jobs",
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

OPPORTUNITIES_FOR_AFRICANS = SourceConfig(
    name="opportunities_for_africans",
    display_name="Opportunities for Africans",
    base_url="https://www.opportunitiesforafricans.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Jobs",
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

AFTERSCHOOL_AFRICA = SourceConfig(
    name="afterschool_africa",
    display_name="AfterSchool Africa",
    base_url="https://www.afterschoolafrica.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Jobs and Profession",
        "Study Abroad",
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

SCHOLARS4DEV = SourceConfig(
    name="scholars4dev",
    display_name="Scholars4Dev",
    base_url="https://www.scholars4dev.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=[
        "Closed",
    ],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

STUDYGREEN = SourceConfig(
    name="studygreen",
    display_name="Study Green",
    base_url="https://studygreen.info",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["Blog", "Tips", "Guides"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

OPPORTUNITY_PORTAL = SourceConfig(
    name="opportunity_portal",
    display_name="Opportunity Portal",
    base_url="https://opportunityportal.info",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["List Of Scholarships", "Other", "Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

YOUTH_OPPORTUNITIES_HUB = SourceConfig(
    name="youth_opportunities_hub",
    display_name="Youth Opportunities Hub",
    base_url="https://youthopportunitieshub.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["BLOG", "JOBS", "Uncategorized", "MORE"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

SCHOLARS_AVENUE = SourceConfig(
    name="scholars_avenue",
    display_name="Scholars Avenue",
    base_url="https://www.scholarsavenue.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["Support Material", "Study Abroad Guide", "Blogs", "External Link", "Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

SCHOLARSHIP_UNION = SourceConfig(
    name="scholarship_union",
    display_name="Scholarship Union",
    base_url="https://scholarshipunion.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

OPPORTUNITIES_INFO = SourceConfig(
    name="opportunities_info",
    display_name="Opportunities Info",
    base_url="https://opportunitiesinfo.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["Jobs", "Admissions", "Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

BRIGHTSCHOLARSHIP = SourceConfig(
    name="brightscholarship",
    display_name="Bright Scholarship",
    base_url="https://brightscholarship.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

GLOBAL_YOUTH_OP = SourceConfig(
    name="global_youth_op",
    display_name="Global Youth Opportunities",
    base_url="https://globalyouthop.com",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["Examination Results", "Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

OPPORTUNITIES_FOR_YOUTH = SourceConfig(
    name="opportunities_for_youth",
    display_name="Opportunities for Youth",
    base_url="https://opportunitiesforyouth.org",
    discovery_method="rss_feed",
    discovery_endpoint="/feed/",
    excluded_categories=["Jobs"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

FUNDS_FOR_NGOS = SourceConfig(
    name="funds_for_ngos",
    display_name="FundsforNGOs",
    base_url="https://www2.fundsforngos.org",
    discovery_method="wp_rest_api",
    discovery_endpoint="/wp-json/wp/v2/posts",
    excluded_categories=["Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

CURIOSS = SourceConfig(
    name="curioss",
    display_name="CURIOSS Funding Opportunities",
    base_url="https://curioss.org",
    discovery_method="rss_feed",
    discovery_endpoint="/resources/funding-opportunities/index.xml",
    excluded_categories=["Uncategorized"],
    limit=10,
    check_title_for_deadline=True,
    default_remote=False,
)

# All available source configs
SOURCES: dict[str, SourceConfig] = {
    "opportunities_corners": OPPORTUNITIES_CORNERS,
    "opportunities_circle": OPPORTUNITIES_CIRCLE,
    "scholarships_positions": SCHOLARSHIPS_POSITIONS,
    "youth_opportunities": YOUTHOPPORTUNITIES,
    "fully_funded_scholarships": FULLYFUNDEDSCHOLARSHIPS,
    "opportunity_desk": OPPORTUNITY_DESK,
    "opportunities_for_africans": OPPORTUNITIES_FOR_AFRICANS,
    "afterschool_africa": AFTERSCHOOL_AFRICA,
    "scholars4dev": SCHOLARS4DEV,
    "studygreen": STUDYGREEN,
    "opportunity_portal": OPPORTUNITY_PORTAL,
    "youth_opportunities_hub": YOUTH_OPPORTUNITIES_HUB,
    "scholars_avenue": SCHOLARS_AVENUE,
    "scholarship_union": SCHOLARSHIP_UNION,
    "opportunities_info": OPPORTUNITIES_INFO,
    "brightscholarship": BRIGHTSCHOLARSHIP,
    "global_youth_op": GLOBAL_YOUTH_OP,
    "opportunities_for_youth": OPPORTUNITIES_FOR_YOUTH,
    "funds_for_ngos": FUNDS_FOR_NGOS,
    "curioss": CURIOSS,
}

def get_source_config(name: str) -> SourceConfig:
    """Get a source config by name."""
    if name not in SOURCES:
        raise ValueError(f"Unknown source: {name}. Available sources: {list(SOURCES.keys())}")
    return SOURCES[name]
