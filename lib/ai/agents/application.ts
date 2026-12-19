import {
  groqChatCompletion,
  type GroqMessage,
} from "@/lib/ai/groq";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Opportunity, Profile } from "@/types/database";
import type {
  ApplicationDraft,
  ApplicationPlan,
  ApplicationPlanResult,
  ChecklistItem,
  ResearchReport,
} from "./types";

/**
 * Application Coach agent: runs per user + opportunity, only after the user
 * shows interest (opens the opportunity and asks for help). Turns the
 * verified research report + the user's profile into a tailored plan:
 * fit analysis, strategy, document checklist, ready-to-edit drafts, and
 * next steps. Cached per (user, opportunity) for 14 days.
 */

const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MODEL_CANDIDATES = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];

type TypedSupabaseClient = SupabaseClient<Database>;

const SYSTEM_PROMPT = `You are the Application Coach agent inside Opportune. You receive ONE opportunity, a verified research report about it, and the user's profile. Produce a personalized application plan.

HARD RULES:
- Use ONLY facts from the user's profile for claims about the user. NEVER invent achievements, grades, employers, awards, publications, or experiences. When a specific detail is needed but missing, insert a clearly marked placeholder like [your GPA], [project name], [duration], [measurable result].
- Use ONLY the research report for facts about the opportunity (requirements, process, deadline, alumni). Do not invent deadlines, fees, forms, or alumni. If something isn't in the report, add verifying it on the official page to next_steps.
- Drafts must be first-person, specific to the user's field/skills/goals, concise (120-180 words each), and ready to edit — no generic filler.
- Include 2-3 drafts covering the most likely application sections (e.g. personal statement / statement of purpose, why you / motivation, project or idea proposal) based on what the opportunity asks for.

Return ONLY valid JSON matching this schema:
{
  "fit_summary": string,
  "strengths": string[],
  "gaps": string[],
  "strategy": string[],
  "checklist": [{ "item": string, "details": string }],
  "drafts": [{ "title": string, "prompt": string, "draft": string, "tips": string[] }],
  "next_steps": string[]
}`;

function stringArray(value: unknown, max: number): string[] {
  return Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === "string" && item.length > 0)
        .slice(0, max)
    : [];
}

/** Parse + defensively validate the model's application plan JSON. */
export function parseApplicationPlan(raw: unknown): ApplicationPlan | null {
  if (typeof raw !== "object" || raw === null) return null;
  const data = raw as Record<string, unknown>;

  const fit_summary =
    typeof data.fit_summary === "string" ? data.fit_summary.slice(0, 2000) : "";
  const strengths = stringArray(data.strengths, 10);
  const gaps = stringArray(data.gaps, 10);
  const strategy = stringArray(data.strategy, 10);
  const next_steps = stringArray(data.next_steps, 10);
  if (!fit_summary && strengths.length === 0 && strategy.length === 0) {
    return null;
  }

  const checklist: ChecklistItem[] = Array.isArray(data.checklist)
    ? data.checklist
        .map((entry): ChecklistItem | null => {
          if (typeof entry === "string" && entry.trim()) {
            return { item: entry.trim(), details: "" };
          }
          if (typeof entry === "object" && entry !== null) {
            const row = entry as Record<string, unknown>;
            const item = typeof row.item === "string" ? row.item.trim() : "";
            if (!item) return null;
            return {
              item,
              details: typeof row.details === "string" ? row.details : "",
            };
          }
          return null;
        })
        .filter((entry): entry is ChecklistItem => entry !== null)
        .slice(0, 15)
    : [];

  const drafts: ApplicationDraft[] = Array.isArray(data.drafts)
    ? data.drafts
        .map((entry): ApplicationDraft | null => {
          if (typeof entry !== "object" || entry === null) return null;
          const row = entry as Record<string, unknown>;
          const title = typeof row.title === "string" ? row.title.trim() : "";
          const draft = typeof row.draft === "string" ? row.draft.trim().slice(0, 3000) : "";
          if (!title || !draft) return null;
          return {
            title,
            prompt: typeof row.prompt === "string" ? row.prompt : "",
            draft,
            tips: stringArray(row.tips, 6),
          };
        })
        .filter((entry): entry is ApplicationDraft => entry !== null)
        .slice(0, 4)
    : [];

  return {
    fit_summary,
    strengths,
    gaps,
    strategy,
    checklist,
    drafts,
    next_steps,
  };
}

function profileContext(profile: Profile | null): string {
  if (!profile) {
    return "The user has not completed their profile yet. Do not invent details — use placeholders, note what profile details will strengthen the application, and include completing the profile in next_steps.";
  }
  return JSON.stringify({
    full_name: profile.full_name,
    education_level: profile.education_level,
    field_of_study: profile.field_of_study,
    university: profile.university,
    interests: profile.interests,
    skills: profile.skills,
    goals: profile.goals,
    goal_type: profile.goal_type,
    location: profile.location,
    remote_preference: profile.remote_preference,
    bio: profile.bio,
    dream_opportunity: profile.dream_opportunity,
    biggest_challenge: profile.biggest_challenge,
  });
}

function opportunityContext(opportunity: Opportunity): string {
  return JSON.stringify({
    title: opportunity.title,
    type: opportunity.type,
    organizer: opportunity.organizer,
    location: opportunity.location,
    is_remote: opportunity.is_remote,
    deadline: opportunity.deadline,
    prize_info: opportunity.prize_info,
    eligibility: opportunity.eligibility,
    field_tags: opportunity.field_tags,
    url: opportunity.application_url ?? opportunity.source_url,
    description: opportunity.description
      ? opportunity.description.slice(0, 1500)
      : null,
  });
}

function researchContext(report: ResearchReport): string {
  const compact = JSON.stringify({
    summary: report.summary,
    background: report.background,
    verified_deadline: report.verified_deadline,
    requirements: report.requirements,
    selection_criteria: report.selection_criteria,
    past_winners: report.past_winners,
    past_alumni: report.past_alumni,
    application_process: report.application_process,
    application_tips: report.application_tips,
    notable_facts: report.notable_facts,
  });
  return compact.slice(0, 8000);
}

async function generatePlan(
  opportunity: Opportunity,
  report: ResearchReport,
  profile: Profile | null,
  focus?: string,
): Promise<ApplicationPlan | null> {
  const userPrompt = [
    "OPPORTUNITY:",
    opportunityContext(opportunity),
    "",
    "RESEARCH REPORT (verified, source-linked):",
    researchContext(report),
    "",
    "USER PROFILE:",
    profileContext(profile),
    focus ? `\nUser's focus: ${focus}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const messages: GroqMessage[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userPrompt },
  ];

  let lastError = "No application model succeeded";
  for (const model of MODEL_CANDIDATES) {
    try {
      const response = await groqChatCompletion({
        messages,
        model,
        temperature: 0.4,
        maxTokens: 3800,
      });
      const content = response.content?.trim() ?? "";
      const jsonStart = content.indexOf("{");
      const jsonEnd = content.lastIndexOf("}");
      if (jsonStart === -1 || jsonEnd <= jsonStart) {
        lastError = "Model returned no JSON object";
        continue;
      }
      const parsed: unknown = JSON.parse(content.slice(jsonStart, jsonEnd + 1));
      const plan = parseApplicationPlan(parsed);
      if (plan) return plan;
      lastError = "Model returned an empty plan";
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  console.warn(`[application-agent] generation failed: ${lastError}`);
  return null;
}

export async function runApplicationPlanAgent(
  supabase: TypedSupabaseClient,
  userId: string,
  input: {
    opportunity: Opportunity;
    report: ResearchReport;
    profile: Profile | null;
    focus?: string;
    force?: boolean;
  },
): Promise<ApplicationPlanResult> {
  const { opportunity, report, profile, focus, force } = input;

  if (!force) {
    const { data: cached } = await supabase
      .from("opportunity_application_plans")
      .select("plan, updated_at")
      .eq("user_id", userId)
      .eq("opportunity_id", opportunity.id)
      .gte("updated_at", new Date(Date.now() - CACHE_TTL_MS).toISOString())
      .maybeSingle();
    if (cached?.plan) {
      const normalized = parseApplicationPlan(cached.plan);
      if (normalized) {
        return { plan: normalized, origin: "cached" };
      }
    }
  }

  const plan = await generatePlan(opportunity, report, profile, focus);
  if (!plan) {
    return {
      plan: null,
      origin: "unavailable",
      reason: "Could not build an application plan right now",
    };
  }

  // Persist per user (best effort — never fail the plan over caching).
  try {
    await supabase.from("opportunity_application_plans").upsert(
      {
        user_id: userId,
        opportunity_id: opportunity.id,
        plan: plan as unknown as Json,
      },
      { onConflict: "user_id,opportunity_id" },
    );
  } catch (persistError) {
    console.warn("[application-agent] cache write failed:", persistError);
  }

  return { plan, origin: "generated" };
}
