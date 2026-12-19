import { NextResponse } from "next/server";
import {
  getAuthenticatedUser,
  UnauthorizedError,
} from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";
import {
  runResearchAgent,
  parseReport,
  deadlineCheck,
} from "@/lib/ai/agents/research";
import {
  runApplicationPlanAgent,
  parseApplicationPlan,
} from "@/lib/ai/agents/application";
import type { ResearchReport } from "@/lib/ai/agents/types";
import type { Opportunity, Profile } from "@/types/database";

export const dynamic = "force-dynamic";
// Deep research fetches a few official pages + 2 LLM calls. Keep within
// Vercel hobby's 60s function envelope.
export const maxDuration = 60;

const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * GET /api/opportunities/[id]/research
 * Returns any fresh cached shared research report and the user's cached
 * application plan without calling the model.
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: "Opportunity id must be a valid UUID" },
        { status: 400 },
      );
    }
    const { user, supabase } = await getAuthenticatedUser(req);

    const [{ data: researchRows }, { data: planRow }] = await Promise.all([
      supabase
        .from("opportunity_research")
        .select("report, source_url, created_at")
        .eq("opportunity_id", id)
        .gte("created_at", new Date(Date.now() - CACHE_TTL_MS).toISOString())
        .order("created_at", { ascending: false })
        .limit(1),
      supabase
        .from("opportunity_application_plans")
        .select("plan, updated_at")
        .eq("user_id", user.id)
        .eq("opportunity_id", id)
        .maybeSingle(),
    ]);

    let report: ResearchReport | null = null;
    const row = researchRows?.[0];
    if (row?.report) {
      const raw = row.report as unknown as Partial<ResearchReport>;
      report = parseReport(
        row.report,
        raw.fetched_url ?? row.source_url,
        Array.isArray(raw.fetched_urls) ? raw.fetched_urls : [],
      );
    }
    const plan = planRow?.plan ? parseApplicationPlan(planRow.plan) : null;

    return NextResponse.json({ report, plan });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error("[opportunity-research] GET failed:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to load research",
      },
      { status: 500 },
    );
  }
}

/**
 * POST /api/opportunities/[id]/research
 * Body: { force?: boolean, focus?: string }
 * Runs deep research across the opportunity's official pages (background,
 * alumni/cohorts, process, tips) and builds a personalized application plan
 * from the user's profile. Both are cached.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: "Opportunity id must be a valid UUID" },
        { status: 400 },
      );
    }
    const { user, supabase } = await getAuthenticatedUser(req);

    const body = (await req.json().catch(() => null)) as {
      force?: unknown;
      focus?: unknown;
    } | null;
    const force = body?.force === true;
    const focus =
      typeof body?.focus === "string" && body.focus.trim()
        ? body.focus.trim().slice(0, 300)
        : undefined;

    const { data: opportunity } = await supabase
      .from("opportunities")
      .select("*")
      .eq("id", id)
      .eq("is_active", true)
      .maybeSingle();
    if (!opportunity) {
      return NextResponse.json(
        { error: "Opportunity not found" },
        { status: 404 },
      );
    }

    const { data: profileRow } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .maybeSingle();
    const profile = (profileRow as Profile | null) ?? null;
    const opp = opportunity as Opportunity;

    const research = await runResearchAgent(supabase, user.id, {
      opportunity: opp,
      focus,
      force,
    });
    const report = research.report;

    if (!report) {
      return NextResponse.json({
        report: null,
        report_origin: research.origin,
        reason: research.reason,
        deadline_check: deadlineCheck(opp.deadline, null),
        plan: null,
        plan_origin: "unavailable",
      });
    }

    const planResult = await runApplicationPlanAgent(supabase, user.id, {
      opportunity: opp,
      report,
      profile,
      focus,
      force,
    });

    return NextResponse.json({
      report,
      report_origin: research.origin,
      deadline_check: deadlineCheck(opp.deadline, report.verified_deadline),
      plan: planResult.plan,
      plan_origin: planResult.origin,
      plan_reason: planResult.reason,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error("[opportunity-research] POST failed:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Research request failed",
      },
      { status: 500 },
    );
  }
}
