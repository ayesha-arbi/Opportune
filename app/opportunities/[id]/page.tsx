import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { createServerUserClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/common/AppShell";
import { DateStamp } from "@/components/common/DateStamp";
import { TrackControls } from "@/components/opportunities/TrackControls";
import { OpportunityResearchPanel } from "@/components/opportunities/OpportunityResearchPanel";
import { parseReport, deadlineCheck } from "@/lib/ai/agents/research";
import { parseApplicationPlan } from "@/lib/ai/agents/application";
import { educationLabel } from "@/lib/constants";
import { isUuid, normalizeEligibility, toStringList } from "@/lib/utils";
import type { ResearchReport } from "@/lib/ai/agents/types";
import type { Opportunity, TrackerStatus } from "@/types/database";

export const dynamic = "force-dynamic";

function formatDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatType(type: string): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <span className="text-sm text-text-tertiary">{label}</span>
      <span className="text-right text-sm text-text-primary">{value}</span>
    </div>
  );
}

export default async function OpportunityDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const supabase = await createServerUserClient().catch(() => null);
  if (!supabase) redirect("/login");
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: opportunity } = await supabase
    .from("opportunities")
    .select("*")
    .eq("id", id)
    .eq("is_active", true)
    .maybeSingle();
  if (!opportunity) notFound();

  const { data: tracked } = await supabase
    .from("user_opportunities")
    .select("status")
    .eq("user_id", user.id)
    .eq("opportunity_id", id)
    .maybeSingle();

  const opp = opportunity as Opportunity;

  const cacheCutoff = new Date(
    Date.now() - 14 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const [researchResult, planResult] = await Promise.all([
    supabase
      .from("opportunity_research")
      .select("report, source_url, created_at")
      .eq("opportunity_id", id)
      .gte("created_at", cacheCutoff)
      .order("created_at", { ascending: false })
      .limit(1),
    supabase
      .from("opportunity_application_plans")
      .select("plan")
      .eq("user_id", user.id)
      .eq("opportunity_id", id)
      .maybeSingle(),
  ]);

  let initialReport: ResearchReport | null = null;
  const researchRow = researchResult.data?.[0];
  if (researchRow?.report) {
    const raw = researchRow.report as unknown as Partial<ResearchReport>;
    initialReport = parseReport(
      researchRow.report,
      raw.fetched_url ?? researchRow.source_url,
      Array.isArray(raw.fetched_urls) ? raw.fetched_urls : [],
    );
  }
  const initialPlan = planResult.data?.plan
    ? parseApplicationPlan(planResult.data.plan)
    : null;
  const initialDeadlineCheck = initialReport
    ? deadlineCheck(opp.deadline, initialReport.verified_deadline)
    : null;

  const applyUrl = opp.application_url ?? opp.source_url;
  const eligibility = normalizeEligibility(opp.eligibility) ?? {};
  const eduLevels = (eligibility.edu_level ?? [])
    .map((level) => educationLabel(level) ?? level)
    .join(", ");
  const regions = eligibility.region ?? [];
  const fieldTags = toStringList(opp.field_tags);

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8 lg:px-10">
        <Link
          href="/opportunities"
          className="inline-flex items-center gap-1.5 text-sm text-text-tertiary transition-colors hover:text-text-primary"
        >
          <ArrowLeft size={15} strokeWidth={1.5} />
          All opportunities
        </Link>

        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="font-serif text-[24px] sm:text-[30px] leading-tight text-text-primary">
              {opp.title}
            </h1>
            <p className="mt-1.5 text-[14px] text-text-tertiary">
              {formatType(opp.type)}
              {opp.organizer ? ` · ${opp.organizer}` : ""}
              {opp.is_remote
                ? " · Remote"
                : opp.location
                  ? ` · ${opp.location}`
                  : ""}
            </p>
          </div>
          <DateStamp deadline={opp.deadline} />
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <TrackControls
            opportunityId={opp.id}
            initialStatus={(tracked?.status as TrackerStatus | undefined) ?? null}
          />
          <a
            href={applyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-app-border bg-surface px-5 text-sm font-medium text-text-primary transition-colors duration-150 hover:bg-surface-soft"
          >
            Apply
            <ExternalLink size={13} strokeWidth={2} />
          </a>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-3 md:grid-cols-2">
          <section className="rounded-2xl border border-app-border bg-surface p-5">
            <h2 className="text-[13px] font-semibold text-text-tertiary">
              Details
            </h2>
            <div className="mt-2 divide-y divide-[rgba(36,26,28,0.06)]">
              <DetailRow label="Organizer" value={opp.organizer} />
              <DetailRow
                label="Deadline"
                value={formatDate(opp.deadline)}
              />
              <DetailRow
                label="Starts"
                value={formatDate(opp.start_date)}
              />
              <DetailRow label="Ends" value={formatDate(opp.end_date)} />
              <DetailRow
                label="Location"
                value={opp.is_remote ? "Remote" : opp.location}
              />
              <DetailRow label="Prize / funding" value={opp.prize_info} />
              <DetailRow label="Source" value={opp.source_name} />
            </div>
          </section>

          <section className="rounded-2xl border border-app-border bg-surface p-5">
            <h2 className="text-[13px] font-semibold text-text-tertiary">
              Eligibility
            </h2>
            <div className="mt-2 divide-y divide-[rgba(36,26,28,0.06)]">
              <DetailRow label="Education level" value={eduLevels || null} />
              <DetailRow
                label="Regions"
                value={regions.length ? regions.join(", ") : null}
              />
              <DetailRow
                label="Max age"
                value={
                  typeof eligibility.age_max === "number"
                    ? String(eligibility.age_max)
                    : null
                }
              />
            </div>
            {fieldTags.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {fieldTags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-tag px-3 py-1 text-xs font-medium text-[#5E4547]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
          </section>
        </div>

        {opp.description ? (
          <section className="mt-3 rounded-2xl border border-app-border bg-surface p-5">
            <h2 className="text-[13px] font-semibold text-text-tertiary">
              About
            </h2>
            <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed text-text-secondary">
              {opp.description}
            </p>
          </section>
        ) : null}

        <OpportunityResearchPanel
          opportunityId={opp.id}
          initialReport={initialReport}
          initialPlan={initialPlan}
          initialDeadlineCheck={initialDeadlineCheck}
        />

        <p className="mt-4 text-xs text-text-muted">
          Listed by {opp.source_name ?? "an aggregator"} ·{" "}
          <a
            href={opp.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 hover:text-text-secondary"
          >
            view original listing
          </a>
        </p>
      </div>
    </AppShell>
  );
}
