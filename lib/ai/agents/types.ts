import type { Opportunity } from "@/types/database";

/** A single claim inside a research report, with its source. */
export interface ResearchClaim {
  claim: string;
  source_url: string;
}

export interface ResearchReport {
  /** One-paragraph summary of what the opportunity actually is. */
  summary: string;
  /** Eligibility requirements as stated on the page (null when not stated). */
  requirements: string[];
  /** Selection criteria / what reviewers look for (null when not stated). */
  selection_criteria: string[];
  /** Deadline as found on the page — the Verifier signal. */
  verified_deadline: string | null;
  /** Details about past winners/cohorts if the page mentions them. */
  past_winners: string | null;
  /** Anything notable: fees, travel funding, team requirements, etc. */
  notable_facts: string[];
  /** Per-claim sourcing (every claim above must trace to the page). */
  sources: ResearchClaim[];
  /** URL actually used, after redirects. */
  fetched_url: string | null;
}

export interface ResearchResult {
  report: ResearchReport | null;
  /** Where the report came from: fresh fetch, DB cache, or failed. */
  origin: "fetched" | "cached" | "unavailable";
  /** Set when origin === "unavailable". */
  reason?: string;
}

/** Input the Planner hands to the Research agent. */
export interface ResearchInput {
  opportunity: Opportunity;
  /** Extra user context, e.g. "I need travel funding". */
  focus?: string;
}

export interface AgentMeta {
  agent: string;
  model?: string;
  durationMs?: number;
}
