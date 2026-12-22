import {
  isOpportunityType,
  OPPORTUNITY_TYPES,
  toStringList,
} from "@/lib/utils";
import type { Opportunity, OpportunityType } from "@/types/database";

/**
 * Pure helpers for the chat `search_opportunities` tool, extracted from the
 * route handler so they can be unit-tested without a Next.js request context.
 */

export interface SearchArgs {
  type?: OpportunityType;
  field_tags?: string[];
  deadline_before?: string;
  deadline_after?: string;
  education_level?: string;
  remote_only?: boolean;
  keywords?: string[];
  semantic_query?: string;
  limit?: number;
}

export function parseSearchArgs(raw: unknown): SearchArgs {
  const args = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
    string,
    unknown
  >;
  const strings = (value: unknown, max: number): string[] | undefined =>
    Array.isArray(value)
      ? value
          .filter((v): v is string => typeof v === "string" && v.length > 0)
          .slice(0, max)
      : undefined;

  return {
    type: isOpportunityType(args.type) ? args.type : undefined,
    field_tags: strings(args.field_tags, 10),
    deadline_before:
      typeof args.deadline_before === "string"
        ? args.deadline_before
        : undefined,
    deadline_after:
      typeof args.deadline_after === "string" ? args.deadline_after : undefined,
    education_level:
      typeof args.education_level === "string" ? args.education_level : undefined,
    remote_only: args.remote_only === true,
    keywords: strings(args.keywords, 8),
    semantic_query:
      typeof args.semantic_query === "string" && args.semantic_query.trim()
        ? args.semantic_query.trim().slice(0, 500)
        : undefined,
    limit: typeof args.limit === "number" ? args.limit : undefined,
  };
}

// Synonym map for rich deep search expansion
const SYNONYM_MAP: Record<string, string[]> = {
  ai: [
    "ai",
    "artificial intelligence",
    "machine learning",
    "ml",
    "deep learning",
    "llm",
    "neural",
    "nlp",
    "computer vision",
    "generative ai",
    "agents",
  ],
  "machine learning": [
    "machine learning",
    "ml",
    "ai",
    "artificial intelligence",
    "deep learning",
    "data science",
  ],
  hackathon: [
    "hackathon",
    "hack",
    "buildathon",
    "challenge",
    "competition",
    "hack week",
  ],
  web3: [
    "web3",
    "crypto",
    "blockchain",
    "ethereum",
    "solana",
    "smart contracts",
    "defi",
  ],
  research: [
    "research",
    "fellowship",
    "scholarship",
    "phd",
    "academic",
    "lab",
    "visiting student",
  ],
  fellowship: [
    "fellowship",
    "scholarship",
    "grant",
    "internship",
    "mentorship",
    "research",
  ],
  grant: ["grant", "funding", "scholarship", "fellowship", "award"],
  competition: [
    "competition",
    "challenge",
    "contest",
    "hackathon",
    "cup",
    "prize",
  ],
};

export function expandSearchKeywords(tagsOrKeywords: string[]): string[] {
  const expanded = new Set<string>();
  for (const item of tagsOrKeywords) {
    const lower = item.toLowerCase().trim();
    if (!lower) continue;
    expanded.add(lower);
    for (const [key, synonyms] of Object.entries(SYNONYM_MAP)) {
      if (lower.includes(key) || key.includes(lower)) {
        synonyms.forEach((syn) => expanded.add(syn));
      }
    }
  }
  return Array.from(expanded);
}

/** Education-level and keyword post-filters, shared by both search paths. */
export function filterByEducationAndKeywords(
  rows: Opportunity[],
  args: SearchArgs,
  looseKeywords: boolean = false,
): Opportunity[] {
  let result = rows;

  const edu = args.education_level?.toLowerCase();
  if (edu && edu !== "any") {
    result = result.filter((row) => {
      const levels = toStringList(row.eligibility?.edu_level).map((level) =>
        level.toLowerCase(),
      );
      return (
        levels.length === 0 ||
        levels.some((level) => level.includes(edu) || edu.includes(level))
      );
    });
  }

  const rawKeywords = [
    ...(args.keywords ?? []),
    ...(args.field_tags ?? []),
  ];

  if (rawKeywords.length > 0) {
    const expandedKeywords = expandSearchKeywords(rawKeywords);
    result = result.filter((row) => {
      const haystack =
        `${row.title} ${row.description ?? ""} ${toStringList(row.field_tags).join(" ")} ${row.organizer ?? ""}`.toLowerCase();
      if (looseKeywords) {
        return expandedKeywords.some((keyword) => haystack.includes(keyword));
      }
      return (
        expandedKeywords.some((keyword) => haystack.includes(keyword)) ||
        rawKeywords.some((keyword) => haystack.includes(keyword.toLowerCase()))
      );
    });
  }

  return result;
}

/** All opportunity types, re-exported for filter UIs. */
export { OPPORTUNITY_TYPES };
export type { OpportunityType };
