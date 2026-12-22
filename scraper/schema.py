import datetime
import re
from typing import List, Optional, Literal, Dict, Any
from pydantic import BaseModel, Field, field_validator, model_validator


def normalize_string_list(value: Any) -> List[str]:
    if value is None:
        return []
    if isinstance(value, str):
        parts = re.split(r"[,;]+", value)
    elif isinstance(value, list):
        parts = [str(item) for item in value if item is not None]
    else:
        parts = [str(value)]
    return [part.strip() for part in parts if part and part.strip()]


def normalize_eligibility(value: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(value, dict):
        return None
    result = dict(value)
    for key in ("edu_level", "region"):
        raw = result.get(key)
        if raw is None:
            result.pop(key, None)
            continue
        items = normalize_string_list(raw)
        if items:
            result[key] = items
        else:
            result.pop(key, None)
    if "age_max" in result:
        raw_age = result.get("age_max")
        if raw_age is None or isinstance(raw_age, bool):
            result.pop("age_max", None)
        elif isinstance(raw_age, (int, float)):
            pass
        elif isinstance(raw_age, str):
            try:
                number = float(raw_age.strip())
                result["age_max"] = int(number) if number.is_integer() else number
            except ValueError:
                result.pop("age_max", None)
        else:
            result.pop("age_max", None)
    return result

OpportunityType = Literal[
    "hackathon", "fellowship", "competition", "research", "grant", "other"
]

class OpportunityExtracted(BaseModel):
    title: str = Field(..., description="Title of the opportunity")
    description: Optional[str] = Field(None, description="Detailed description")
    type: OpportunityType = Field("hackathon", description="Category of opportunity")
    field_tags: List[str] = Field(default_factory=list, description="Tags like 'ai', 'web3', 'biology'")
    eligibility: Optional[Dict[str, Any]] = Field(None, description="Eligibility info e.g. {'edu_level': ['undergraduate']}")
    organizer: Optional[str] = Field(None, description="Organization hosting the opportunity")
    location: Optional[str] = Field(None, description="Physical location or city/country")
    is_remote: Optional[bool] = Field(False, description="Whether event is online/remote")
    deadline: Optional[str] = Field(None, description="ISO datetime deadline e.g. 2026-10-15T23:59:59Z")
    start_date: Optional[str] = Field(None, description="ISO datetime start date")
    end_date: Optional[str] = Field(None, description="ISO datetime end date")
    prize_info: Optional[str] = Field(None, description="Prizes or funding amount info")
    source_url: str = Field(..., description="Primary web page URL")
    source_name: Optional[str] = Field(None, description="Platform name e.g. 'Devpost', 'MLH'")
    application_url: Optional[str] = Field(None, description="Direct application link")

    @field_validator("deadline", "start_date", "end_date", mode="before")
    @classmethod
    def validate_date(cls, v: Any) -> Optional[str]:
        if not v or not isinstance(v, str):
            return None
        v_clean = v.strip()
        if not v_clean or v_clean.lower() in ("null", "none", "n/a", "tbd", "unknown"):
            return None
        # Verify it can be parsed or normalized
        try:
            # Handle standard ISO formats
            if v_clean.endswith("Z"):
                datetime.datetime.fromisoformat(v_clean[:-1])
            else:
                datetime.datetime.fromisoformat(v_clean)
            return v_clean
        except ValueError:
            # If not strict ISO, return None to prevent corrupting DB with bad date strings
            return None

    @field_validator("field_tags", mode="before")
    @classmethod
    def coerce_field_tags(cls, v: Any) -> List[str]:
        return normalize_string_list(v)

    @field_validator("eligibility", mode="before")
    @classmethod
    def coerce_eligibility(cls, v: Any) -> Optional[Dict[str, Any]]:
        return normalize_eligibility(v)

    @model_validator(mode="after")
    def validate_deadline_not_expired(self) -> "OpportunityExtracted":
        """Reject opportunities with deadlines in the past."""
        if not self.deadline:
            return self
        raw = self.deadline[:-1] if self.deadline.endswith("Z") else self.deadline
        try:
            deadline_dt = datetime.datetime.fromisoformat(raw)
        except (ValueError, TypeError):
            return self
        if deadline_dt.tzinfo is None:
            deadline_dt = deadline_dt.replace(tzinfo=datetime.timezone.utc)
        now = datetime.datetime.now(datetime.timezone.utc)
        buffer = datetime.timedelta(days=1)  # 1 day buffer for timezone issues
        if deadline_dt < (now - buffer):
            raise ValueError("Deadline is in the past")
        return self
