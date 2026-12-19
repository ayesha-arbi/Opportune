import { URL } from "url";
import {
  fetchPage,
  createBrowsingConfig,
} from "@/lib/ai/browsing-tools";
import {
  groqChatCompletion,
  type GroqMessage,
} from "@/lib/ai/groq";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Opportunity } from "@/types/database";
import type {
  AlumniAnalysis,
  DeadlineCheck,
  ResearchClaim,
  ResearchInput,
  ResearchReport,
  ResearchResult,
} from "./types";

/**
 * Research agent: given ONE opportunity, fetches its official page plus the
 * most relevant official pages linked from it (alumni/cohort stories, FAQ,
 * eligibility, application process) and extracts a source-linked report.
 * Every claim must trace to one of the fetched pages; anything not stated is
 * null — the agent never invents.
 *
 * Caching: reports are stored per opportunity in `opportunity_research`
 * and reused across users while fresh (14 days), so repeated questions
 * don't re-crawl or re-pay for the same extraction.
 */

const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_PAGE_TEXT = 15_000; // chars fed to the model across all pages
const PRIMARY_PAGE_CHARS = 7_000;
const FOLLOWUP_PAGE_CHARS = 4_500;
const MAX_FOLLOW_UPS = 3;
const MAX_RESEARCH_FETCHES = 5;
const RESEARCH_MODEL_CANDIDATES = [
  "openai/gpt-oss-120b", // stronger model for careful extraction
  "openai/gpt-oss-20b",
];

const FOLLOWUP_LINK_PATTERN =
  /(alumni|winners?|past|previous|cohort|fellows?|scholars?|stor(y|ies)|success|faq|eligib|criteria|apply|application|selection|judging|requirements|guidelines|timeline|process|about|program|mentor)/i;
const SKIP_LINK_PATTERN =
  /(login|signin|signup|register|privacy|terms|contact|advertise|subscribe|mailto:|javascript:|\.(png|jpe?g|gif|svg|webp|pdf|zip|mp4|css|js)(\?|$))/i;

type TypedSupabaseClient = SupabaseClient<Database>;

const RESEARCH_SYSTEM_PROMPT = `You are the Research agent inside Opportune. You receive the text of ONE or MORE official opportunity pages (each marked with its URL) and must produce a factual research report.

HARD RULES:
- Use ONLY facts present in the provided page text. If something is not stated, return null or an empty array — NEVER guess, infer, or fill from your own knowledge.
- verified_deadline: the application deadline as literally stated on the pages (ISO 8601, e.g. 2026-10-15T23:59:59Z). If the pages show no deadline or an ambiguous one, return null.
- Every entry in the "sources" array must include a short exact snippet from the page text that supports the claim, and source_url must be the URL of the page it came from.
- past_alumni: analyze any alumni, past winners, previous cohorts, or success stories mentioned across the provided pages — who they are, where they are from, what they did, and any patterns (e.g. backgrounds, regions, fields). If none are mentioned, return null.
- background: what the opportunity/program is, its history or prestige, and how it is structured — only what the pages state.
- application_process: concrete steps, documents, and form fields the pages describe.
- application_tips: advice or review criteria the pages state for applicants.
- If the page is a general info/blog page with no actionable opportunity details, say so in summary and leave the structured fields empty.

Return ONLY valid JSON matching this schema:
{
  "summary": string,
  "background": string,
  "requirements": string[],
  "selection_criteria": string[],
  "verified_deadline": string | null,
  "past_winners": string | null,
  "past_alumni": { "summary": string, "notable_alumni": string[], "patterns": string[] } | null,
  "application_process": string[],
  "application_tips": string[],
  "notable_facts": string[],
  "sources": [{ "claim": string, "source_url": string, "quote": string }]
}`;

interface RawResearch {
  summary?: unknown;
  background?: unknown;
  requirements?: unknown;
  selection_criteria?: unknown;
  verified_deadline?: unknown;
  past_winners?: unknown;
  past_alumni?: unknown;
  application_process?: unknown;
  application_tips?: unknown;
  notable_facts?: unknown;
  sources?: unknown;
}

function stringArray(value: unknown, max: number): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && item.length > 0)
        .slice(0, max)
    : [];
}

function parseAlumni(value: unknown): AlumniAnalysis | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const summary =
    typeof raw.summary === "string" ? raw.summary.slice(0, 1500) : "";
  const notable_alumni = stringArray(raw.notable_alumni, 15);
  const patterns = stringArray(raw.patterns, 10);
  if (!summary && notable_alumni.length === 0 && patterns.length === 0) {
    return null;
  }
  return { summary, notable_alumni, patterns };
}

/** Parse + defensively validate the model's JSON before trusting it. */
export function parseReport(
  raw: unknown,
  fetchedUrl: string | null,
  fetchedUrls: string[] = [],
): ResearchReport | null {
  if (typeof raw !== "object" || raw === null) return null;
  const data = raw as RawResearch;

  const summary = typeof data.summary === "string" ? data.summary.slice(0, 1200) : "";
  if (!summary) return null;

  const sources: ResearchClaim[] = Array.isArray(data.sources)
    ? (data.sources as Record<string, unknown>[])
        .filter(
          (item): item is { claim: string; source_url: string } =>
            typeof item?.claim === "string" &&
            typeof item?.source_url === "string",
        )
        .slice(0, 20)
        .map((item) => ({ claim: item.claim, source_url: item.source_url }))
    : [];

  const deadline =
    typeof data.verified_deadline === "string" && data.verified_deadline.length > 0
      ? data.verified_deadline
      : null;

  return {
    summary,
    background:
      typeof data.background === "string" ? data.background.slice(0, 2000) : "",
    requirements: stringArray(data.requirements, 15),
    selection_criteria: stringArray(data.selection_criteria, 15),
    verified_deadline: deadline,
    past_winners:
      typeof data.past_winners === "string" && data.past_winners.length > 0
        ? data.past_winners.slice(0, 1200)
        : null,
    past_alumni: parseAlumni(data.past_alumni),
    application_process: stringArray(data.application_process, 12),
    application_tips: stringArray(data.application_tips, 12),
    notable_facts: stringArray(data.notable_facts, 12),
    sources,
    fetched_url: fetchedUrl,
    fetched_urls: fetchedUrls.length
      ? fetchedUrls.slice(0, MAX_FOLLOW_UPS + 1)
      : fetchedUrl
        ? [fetchedUrl]
        : [],
  };
}

/** The hosts the agent may fetch: the opportunity's own registered domains. */
function trustedHosts(opportunity: Opportunity): string[] {
  const hosts = new Set<string>();
  for (const candidate of [opportunity.source_url, opportunity.application_url]) {
    if (!candidate) continue;
    try {
      const host = new URL(candidate).hostname.replace(/^www\./, "");
      if (host) hosts.add(host);
    } catch {
      // Malformed URL in the DB row — skip it.
    }
  }
  return [...hosts];
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function isTrustedUrl(url: string, hosts: string[]): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function followUpScore(href: string, text: string): number {
  const haystack = `${href} ${text}`.toLowerCase();
  if (!FOLLOWUP_LINK_PATTERN.test(haystack) || SKIP_LINK_PATTERN.test(haystack)) {
    return -1;
  }
  let score = 1;
  if (/(alumni|winners?|past|previous|cohort|stor(y|ies)|success)/.test(haystack)) {
    score += 5;
  }
  if (/(fellow|scholar|participant)/.test(haystack)) score += 2;
  if (/(faq|eligib|criteria|apply|application|selection|judging|requirements|guidelines|timeline|process)/.test(haystack)) {
    score += 3;
  }
  return score;
}

interface FetchedPage {
  url: string;
  text: string;
}

async function collectOfficialPages(
  opportunity: Opportunity,
): Promise<{ pages: FetchedPage[]; error?: string }> {
  const config = createBrowsingConfig(MAX_RESEARCH_FETCHES);
  const hosts = trustedHosts(opportunity);
  const candidates = [opportunity.application_url, opportunity.source_url].filter(
    (url): url is string => Boolean(url) && hosts.length > 0,
  );
  if (candidates.length === 0) {
    return {
      pages: [],
      error: "This opportunity has no fetchable source URL",
    };
  }

  let primary: (FetchedPage & { links: { href: string; text: string }[] }) | null =
    null;
  for (const url of candidates) {
    if (config.currentFetches >= config.maxFetches) break;
    const page = await fetchPage(url, config, hosts);
    if (!page.error && page.text) {
      primary = { url, text: page.text, links: page.links ?? [] };
      break;
    }
  }
  if (!primary) {
    return {
      pages: [],
      error:
        "Could not fetch the official page (unreachable, blocked by robots.txt, or off-domain)",
    };
  }

  const pages: FetchedPage[] = [{ url: primary.url, text: primary.text }];
  const seen = new Set<string>([primary.url]);

  // Follow the most relevant official links (alumni stories, eligibility,
  // FAQ, application process) within the same fetch budget.
  const scored = primary.links
    .filter((link) => link.href && link.href.startsWith("http"))
    .map((link) => ({
      url: link.href.split("#")[0],
      score: followUpScore(link.href, link.text ?? ""),
    }))
    .filter(
      (link) =>
        link.score >= 3 &&
        !seen.has(link.url) &&
        isTrustedUrl(link.url, hosts),
    )
    .sort((a, b) => b.score - a.score);

  const followUps: string[] = [];
  for (const link of scored) {
    if (followUps.includes(link.url)) continue;
    followUps.push(link.url);
    if (followUps.length >= MAX_FOLLOW_UPS) break;
  }

  for (const url of followUps) {
    if (config.currentFetches >= config.maxFetches) break;
    const page = await fetchPage(url, config, hosts);
    if (!page.error && page.text && page.text.length > 120) {
      seen.add(url);
      pages.push({ url, text: page.text });
    }
  }

  return { pages };
}

function buildCorpus(pages: FetchedPage[]): string {
  const parts = pages.map((page, index) => {
    const limit = index === 0 ? PRIMARY_PAGE_CHARS : FOLLOWUP_PAGE_CHARS;
    return `=== PAGE ${index + 1}: ${page.url} ===\n${page.text.slice(0, limit)}`;
  });
  return parts.join("\n\n").slice(0, MAX_PAGE_TEXT);
}

async function extractReport(
  corpus: string,
  opportunity: Opportunity,
  pages: FetchedPage[],
  focus?: string,
): Promise<ResearchReport | null> {
  const userPrompt = [
    `Opportunity title: ${opportunity.title}`,
    `Primary page URL: ${pages[0]?.url ?? opportunity.application_url ?? opportunity.source_url}`,
    focus ? `User's focus for this research: ${focus}` : null,
    "",
    "PAGE TEXT:",
    corpus,
  ]
    .filter(Boolean)
    .join("\n");

  const messages: GroqMessage[] = [
    { role: "system", content: RESEARCH_SYSTEM_PROMPT },
    { role: "user", content: userPrompt },
  ];

  const fetchedUrls = pages.map((page) => page.url);
  let lastError = "No research model succeeded";
  for (const model of RESEARCH_MODEL_CANDIDATES) {
    try {
      const response = await groqChatCompletion({
        messages,
        model,
        temperature: 0.1,
        maxTokens: 3600,
      });
      const content = response.content?.trim() ?? "";
      const jsonStart = content.indexOf("{");
      const jsonEnd = content.lastIndexOf("}");
      if (jsonStart === -1 || jsonEnd <= jsonStart) {
        lastError = "Model returned no JSON object";
        continue;
      }
      const parsed: unknown = JSON.parse(content.slice(jsonStart, jsonEnd + 1));
      return parseReport(
        parsed,
        pages[0]?.url ?? opportunity.application_url ?? opportunity.source_url,
        fetchedUrls,
      );
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  console.warn(`[research-agent] extraction failed: ${lastError}`);
  return null;
}

export function deadlineCheck(
  dbDeadline: string | null,
  verifiedDeadline: string | null,
): DeadlineCheck {
  const base = {
    db_deadline: dbDeadline,
    verified_deadline: verifiedDeadline,
  };
  if (!verifiedDeadline) return { ...base, status: "not_stated" };
  if (!dbDeadline) return { ...base, status: "only_on_page" };
  const db = new Date(dbDeadline).getTime();
  const verified = new Date(verifiedDeadline).getTime();
  if (Number.isNaN(db) || Number.isNaN(verified)) {
    return { ...base, status: "differs" };
  }
  // Compare calendar days — scraper deadlines are often date-only while the
  // page states a time-of-day, which shouldn't count as a conflict.
  const sameDay =
    new Date(db).toISOString().slice(0, 10) ===
    new Date(verified).toISOString().slice(0, 10);
  return { ...base, status: sameDay ? "matches" : "differs" };
}

export async function runResearchAgent(
  supabase: TypedSupabaseClient,
  userId: string,
  input: ResearchInput,
): Promise<ResearchResult> {
  const { opportunity, focus, force } = input;

  // 1. Fresh cached report? Reuse it across users.
  if (!force) {
    const { data: cached } = await supabase
      .from("opportunity_research")
      .select("id, report, created_at")
      .eq("opportunity_id", opportunity.id)
      .gte("created_at", new Date(Date.now() - CACHE_TTL_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1);

    const cachedRow = cached?.[0];
    if (cachedRow?.report) {
      const raw = cachedRow.report as unknown as Partial<ResearchReport>;
      const normalized = parseReport(
        cachedRow.report,
        raw.fetched_url ?? opportunity.application_url ?? opportunity.source_url,
        Array.isArray(raw.fetched_urls) ? raw.fetched_urls : [],
      );
      if (normalized) {
        return { report: normalized, origin: "cached" };
      }
    }
  }

  // 2. Fetch official pages (primary + relevant linked pages).
  const collected = await collectOfficialPages(opportunity);
  if (collected.error || collected.pages.length === 0) {
    return { report: null, origin: "unavailable", reason: collected.error };
  }

  // 3. Extract the report with source-linked claims.
  const corpus = buildCorpus(collected.pages);
  const report = await extractReport(corpus, opportunity, collected.pages, focus);
  if (!report) {
    return {
      report: null,
      origin: "unavailable",
      reason: "Could not build a factual report from the official pages",
    };
  }

  // 4. Persist for reuse (best effort — never fail the answer over caching).
  try {
    await supabase.from("opportunity_research").insert({
      opportunity_id: opportunity.id,
      source_url: report.fetched_url ?? opportunity.source_url,
      report: report as unknown as Json,
      created_by: userId,
    });
  } catch (persistError) {
    console.warn("[research-agent] cache write failed:", persistError);
  }

  return { report, origin: "fetched" };
}
