import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  Eligibility,
  OpportunityType,
  TrackerStatus,
} from "@/types/database";

export const OPPORTUNITY_TYPES: OpportunityType[] = [
  "hackathon",
  "fellowship",
  "competition",
  "research",
  "grant",
  "other",
];

export const TRACKER_STATUSES: TrackerStatus[] = [
  "saved",
  "applied",
  "submitted",
  "accepted",
  "rejected",
];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isOpportunityType(value: unknown): value is OpportunityType {
  return (
    typeof value === "string" &&
    (OPPORTUNITY_TYPES as string[]).includes(value)
  );
}

export function isTrackerStatus(value: unknown): value is TrackerStatus {
  return (
    typeof value === "string" && (TRACKER_STATUSES as string[]).includes(value)
  );
}

/** Coerce LLM/scraped string list fields into a clean string array. */
export function toStringList(value: unknown): string[] {
  const parts = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string"
      ? value.split(/[,;]+/)
      : [];
  return parts.map((item) => item.trim()).filter(Boolean);
}

/** Normalize loosely shaped scraped eligibility JSON (strings vs arrays). */
export function normalizeEligibility(value: unknown): Eligibility | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const result: Eligibility = { ...(value as Eligibility) };
  for (const key of ["edu_level", "region"] as const) {
    if (key in result) {
      const list = toStringList(result[key]);
      if (list.length > 0) result[key] = list;
      else delete result[key];
    }
  }
  if ("age_max" in result) {
    const rawAge: unknown = result.age_max;
    const age =
      typeof rawAge === "number"
        ? rawAge
        : typeof rawAge === "string"
          ? Number(rawAge.trim())
          : NaN;
    if (Number.isFinite(age) && age > 0) result.age_max = age;
    else delete result.age_max;
  }
  return result;
}

/** Set applied_at the first time a tracker row moves to "applied" (keeps the original date on later updates). */
export async function recordAppliedAt(
  supabase: SupabaseClient<Database>,
  userId: string,
  opportunityId: string,
): Promise<void> {
  await supabase
    .from("user_opportunities")
    .update({ applied_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("opportunity_id", opportunityId)
    .is("applied_at", null);
}
