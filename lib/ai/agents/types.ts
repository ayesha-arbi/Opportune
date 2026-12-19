import type { Opportunity } from "@/types/database";

/** A single claim inside a research report, with its source. */
export interface ResearchClaim {
  claim: string;
  source_url: string;
}

/** What the agent found about past cohorts, winners, or alumni. */
export interface AlumniAnalysis {
  summary: string;
  notable_alumni: string[];
  patterns: string[];
}

export interface ResearchReport {
  /** One-paragraph summary of what the opportunity actually is. */
  summary: string;
  /** Background: history, prestige, structure, what the program is known for. */
  background: string;
  /** Eligibility requirements as stated on the page (null when not stated). */
  requirements: string[];
  /** Selection criteria / what reviewers look for (null when not stated). */
  selection_criteria: string[];
  /** Deadline as found on the page — the Verifier signal. */
  verified_deadline: string | null;
  /** Details about past winners/cohorts if the page mentions them. */
  past_winners: string | null;
  /** Structured analysis of past alumni / winners / cohorts, when found. */
  past_alumni: AlumniAnalysis | null;
  /** Application steps, required documents, and form fields. */
  application_process: string[];
  /** General application advice found on the official pages/FAQ. */
  application_tips: string[];
  /** Anything notable: fees, travel funding, team requirements, etc. */
  notable_facts: string[];
  /** Per-claim sourcing (every claim above must trace to a page). */
  sources: ResearchClaim[];
  /** URL actually used, after redirects. */
  fetched_url: string | null;
  /** Every official page the agent read while researching. */
  fetched_urls?: string[];
}

export interface DeadlineCheck {
  status: "matches" | "differs" | "only_on_page" | "not_stated";
  db_deadline: string | null;
  verified_deadline: string | null;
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
  /** Bypass the shared DB cache and re-fetch official pages. */
  force?: boolean;
}

/** A ready-to-edit application answer drafted from the user's profile. */
export interface ApplicationDraft {
  title: string;
  prompt: string;
  draft: string;
  tips: string[];
}

export interface ChecklistItem {
  item: string;
  details: string;
}

/** Personalized, per-user application plan built from research + profile. */
export interface ApplicationPlan {
  fit_summary: string;
  strengths: string[];
  gaps: string[];
  strategy: string[];
  checklist: ChecklistItem[];
  drafts: ApplicationDraft[];
  next_steps: string[];
}

export interface ApplicationPlanResult {
  plan: ApplicationPlan | null;
  origin: "generated" | "cached" | "unavailable";
  reason?: string;
}

export interface AgentMeta {
  agent: string;
  model?: string;
  durationMs?: number;
}
