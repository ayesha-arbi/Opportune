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
  ResearchClaim,
  ResearchInput,
  ResearchReport,
  ResearchResult,
} from "./types";

/**
 * Research agent: given ONE opportunity, fetches its official page and
 * extracts a source-linked report (requirements, selection criteria,
 * verified deadline, past cohorts). Every claim must trace to the page;
 * anything not stated is null — the agent never invents.
 *
 * Caching: reports are stored per opportunity in `opportunity_research`
 * and reused across users while fresh (14 days), so repeated questions
 * don't re-crawl or re-pay for the same extraction.
 */

const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_PAGE_TEXT = 12_000; // chars fed to the model
const RESEARCH_MODEL_CANDIDATES = [
  "openai/gpt-oss-120b", // stronger model for careful extraction
  "openai/gpt-oss-20b",
];

type TypedSupabaseClient = SupabaseClient<Database>;

const RESEARCH_SYSTEM_PROMPT = `You are the Research agent inside Opportune. You receive the text of ONE official opportunity page and must produce a factual research report.

HARD RULES:
- Use ONLY facts present in the provided page text. If something is not stated, return null or an empty array — NEVER guess, infer, or fill from your own knowledge.
- verified_deadline: the application deadline as literally stated on the page (ISO 8601, e.g. 2026-10-15T23:59:59Z). If the page shows no deadline or an ambiguous one, return null.
- Every entry in the "sources" array must quote a short exact snippet from the page text that supports the corresponding claim.
- If the page is a general info/blog page with no actionable opportunity details, say so in summary and leave the structured fields empty.

Return ONLY valid JSON matching this schema:
{
  "summary": string,
  "requirements": string[],
  "selection_criteria": string[],
  "verified_deadline": string | null,
  "past_winners": string | null,
  "notable_facts": string[],
  "sources": [{ "claim": string, "source_url": string, "quote": string }]
}`;

interface RawResearch {
  summary?: unknown;
  requirements?: unknown;
  selection_criteria?: unknown;
  verified_deadline?: unknown;
  past_winners?: unknown;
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

/** Parse + defensively validate the model's JSON before trusting it. */
export function parseReport(raw: unknown, fetchedUrl: string | null): ResearchReport | null {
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
        .slice(0, 15)
        .map((item) => ({ claim: item.claim, source_url: item.source_url }))
    : [];

  const deadline =
    typeof data.verified_deadline === "string" && data.verified_deadline.length > 0
      ? data.verified_deadline
      : null;

  return {
    summary,
    requirements: stringArray(data.requirements, 12),
    selection_criteria: stringArray(data.selection_criteria, 12),
    verified_deadline: deadline,
    past_winners:
      typeof data.past_winners === "string" && data.past_winners.length > 0
        ? data.past_winners.slice(0, 800)
        : null,
    notable_facts: stringArray(data.notable_facts, 10),
    sources,
    fetched_url: fetchedUrl,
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

async function fetchOfficialPage(
  opportunity: Opportunity,
): Promise<{ text: string; url: string; error?: string }> {
  const config = createBrowsingConfig(3); // hard budget for one research run
  const hosts = trustedHosts(opportunity);
  const candidates = [opportunity.application_url, opportunity.source_url].filter(
    (url): url is string => Boolean(url) && hosts.length > 0,
  );

  for (const url of candidates) {
    // Guard: only fetch URLs whose host is one of the opportunity's own
    // registered domains (belt-and-braces with fetchPage's own check).
    const page = await fetchPage(url, config, hosts);
    if (!page.error && page.text) {
      return { text: page.text.slice(0, MAX_PAGE_TEXT), url };
    }
  }
  return {
    text: "",
    url: "",
    error:
      candidates.length === 0
        ? "This opportunity has no fetchable source URL"
        : "Could not fetch the official page (unreachable, blocked by robots.txt, or off-domain)",
  };
}

async function extractReport(
  pageText: string,
  opportunity: Opportunity,
  focus?: string,
): Promise<ResearchReport | null> {
  const userPrompt = [
    `Opportunity title: ${opportunity.title}`,
    `Page URL: ${opportunity.application_url ?? opportunity.source_url}`,
    focus ? `User's focus for this research: ${focus}` : null,
    "",
    "PAGE TEXT:",
    pageText,
  ]
    .filter(Boolean)
    .join("\n");

  const messages: GroqMessage[] = [
    { role: "system", content: RESEARCH_SYSTEM_PROMPT },
    { role: "user", content: userPrompt },
  ];

  let lastError = "No research model succeeded";
  for (const model of RESEARCH_MODEL_CANDIDATES) {
    try {
      const response = await groqChatCompletion({
        messages,
        model,
        temperature: 0.1,
        maxTokens: 3000,
      });
      const content = response.content?.trim() ?? "";
      const jsonStart = content.indexOf("{");
      const jsonEnd = content.lastIndexOf("}");
      if (jsonStart === -1 || jsonEnd <= jsonStart) {
        lastError = "Model returned no JSON object";
        continue;
      }
      const parsed: unknown = JSON.parse(content.slice(jsonStart, jsonEnd + 1));
      return parseReport(parsed, opportunity.application_url ?? opportunity.source_url);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  console.warn(`[research-agent] extraction failed: ${lastError}`);
  return null;
}

export async function runResearchAgent(
  supabase: TypedSupabaseClient,
  userId: string,
  input: ResearchInput,
): Promise<ResearchResult> {
  const { opportunity, focus } = input;

  // 1. Fresh cached report? Reuse it across users.
  const { data: cached } = await supabase
    .from("opportunity_research")
    .select("id, report, created_at")
    .eq("opportunity_id", opportunity.id)
    .gte("created_at", new Date(Date.now() - CACHE_TTL_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(1);

  const cachedRow = cached?.[0];
  if (cachedRow?.report) {
    return {
      report: cachedRow.report as unknown as ResearchReport,
      origin: "cached",
    };
  }

  // 2. Fetch the official page.
  const page = await fetchOfficialPage(opportunity);
  if (page.error || !page.text) {
    return { report: null, origin: "unavailable", reason: page.error };
  }

  // 3. Extract the report with source-linked claims.
  const report = await extractReport(page.text, opportunity, focus);
  if (!report) {
    return {
      report: null,
      origin: "unavailable",
      reason: "Could not build a factual report from the page",
    };
  }
  report.fetched_url = page.url;

  // 4. Persist for reuse (best effort — never fail the answer over caching).
  try {
    await supabase.from("opportunity_research").insert({
      opportunity_id: opportunity.id,
      source_url: page.url,
      report: report as unknown as Json,
      created_by: userId,
    });
  } catch (persistError) {
    console.warn("[research-agent] cache write failed:", persistError);
  }

  return { report, origin: "fetched" };
}
