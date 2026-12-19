"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  FileSearch,
  GraduationCap,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { authHeader } from "@/lib/supabase/client";
import type {
  ApplicationDraft,
  ApplicationPlan,
  DeadlineCheck,
  ResearchReport,
} from "@/lib/ai/agents/types";

const DEADLINE_CHECK_LABEL: Record<
  DeadlineCheck["status"],
  { label: string; className: string }
> = {
  matches: { label: "Deadline confirmed on official page", className: "text-success" },
  differs: { label: "Deadline differs from our listing", className: "text-error" },
  only_on_page: { label: "Deadline found on official page", className: "text-text-secondary" },
  not_stated: { label: "No deadline stated on page", className: "text-text-muted" },
};

function formatDeadline(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function ListSection({
  title,
  items,
}: {
  title: string;
  items: string[];
}) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <h4 className="text-[13px] font-semibold text-text-tertiary">{title}</h4>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-text-secondary">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function DraftBlock({ draft }: { draft: ApplicationDraft }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.draft);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable — ignore.
    }
  };
  return (
    <div className="rounded-xl border border-app-border bg-surface-soft p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h5 className="text-sm font-semibold text-text-primary">{draft.title}</h5>
          {draft.prompt ? (
            <p className="mt-0.5 text-xs text-text-muted">{draft.prompt}</p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-app-border bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-soft hover:text-text-primary"
        >
          {copied ? <Check size={13} strokeWidth={2} /> : <Copy size={13} strokeWidth={1.5} />}
          {copied ? "Copied" : "Copy draft"}
        </button>
      </div>
      <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
        {draft.draft}
      </p>
      {draft.tips.length > 0 ? (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-text-tertiary">
          {draft.tips.map((tip, index) => (
            <li key={index}>{tip}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function OpportunityResearchPanel({
  opportunityId,
  initialReport,
  initialPlan,
  initialDeadlineCheck,
}: {
  opportunityId: string;
  initialReport: ResearchReport | null;
  initialPlan: ApplicationPlan | null;
  initialDeadlineCheck: DeadlineCheck | null;
}) {
  const [report, setReport] = useState<ResearchReport | null>(initialReport);
  const [plan, setPlan] = useState<ApplicationPlan | null>(initialPlan);
  const [check, setCheck] = useState<DeadlineCheck | null>(
    initialDeadlineCheck ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (force: boolean) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/opportunities/${opportunityId}/research`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(await authHeader()),
          },
          body: JSON.stringify({ force }),
        },
      );
      const body = (await response.json().catch(() => null)) as {
        report?: ResearchReport | null;
        report_origin?: string;
        reason?: string;
        deadline_check?: DeadlineCheck;
        plan?: ApplicationPlan | null;
        plan_origin?: string;
        plan_reason?: string;
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(body?.error ?? "Could not research this opportunity");
      }
      setReport(body?.report ?? null);
      setPlan(body?.plan ?? null);
      setCheck(body?.deadline_check ?? null);
      if (!body?.report) {
        setError(
          body?.reason ??
            "Could not build a factual report from the official pages.",
        );
      } else if (!body?.plan) {
        setNotice(
          body?.plan_reason ??
            "Research is ready, but the application plan could not be built. Try again.",
        );
      }
    } catch (runError) {
      setError(
        runError instanceof Error
          ? runError.message
          : "Could not research this opportunity",
      );
    } finally {
      setLoading(false);
    }
  };

  const checkInfo = check ? DEADLINE_CHECK_LABEL[check.status] : null;
  const alumni = report?.past_alumni ?? null;
  const process = report?.application_process ?? [];
  const tips = report?.application_tips ?? [];

  return (
    <section className="mt-3 rounded-2xl border border-app-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft">
            <FileSearch size={15} strokeWidth={1.5} className="text-accent-dark" />
          </span>
          <div className="min-w-0">
            <h2 className="font-serif text-[19px] leading-tight text-text-primary">
              Deep research &amp; application help
            </h2>
            <p className="mt-1 text-[13px] text-text-tertiary">
              Only runs when you ask — the agent reads the official pages and
              past cohort/alumni pages, then builds a plan for your profile.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!report ? (
            <button
              type="button"
              onClick={() => void run(false)}
              disabled={loading}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-text-primary px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#2A2A2A] disabled:opacity-60"
            >
              <Sparkles size={14} strokeWidth={1.5} />
              {loading ? "Researching…" : "Research this opportunity"}
            </button>
          ) : !plan ? (
            <button
              type="button"
              onClick={() => void run(false)}
              disabled={loading}
              className="inline-flex h-10 items-center gap-1.5 rounded-full bg-text-primary px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#2A2A2A] disabled:opacity-60"
            >
              <Sparkles size={14} strokeWidth={1.5} />
              {loading ? "Building plan…" : "Build my application plan"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void run(true)}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-app-border bg-surface px-4 text-sm font-medium text-text-primary transition-colors duration-150 hover:bg-surface-soft disabled:opacity-60"
            >
              <RefreshCw size={13} strokeWidth={1.5} />
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <p className="mt-4 rounded-xl bg-surface-soft px-3 py-2 text-sm text-text-tertiary">
          Reading official pages and past alumni/cohort pages, then drafting
          your plan. This can take up to a minute…
        </p>
      ) : null}

      {error ? (
        <p className="mt-4 rounded-xl bg-surface-soft px-3 py-2 text-sm text-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mt-4 rounded-xl bg-surface-soft px-3 py-2 text-sm text-text-tertiary">
          {notice}
        </p>
      ) : null}

      {report ? (
        <div className="mt-5 space-y-4">
          {report.background ? (
            <div>
              <h4 className="text-[13px] font-semibold text-text-tertiary">
                Background
              </h4>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
                {report.background}
              </p>
            </div>
          ) : null}

          <p className="text-sm leading-relaxed text-text-secondary">
            {report.summary}
          </p>

          {checkInfo ? (
            <div className="rounded-xl bg-surface-soft px-3 py-2">
              <p className={`text-[13px] font-medium ${checkInfo.className}`}>
                {checkInfo.label}
              </p>
              {check?.verified_deadline ? (
                <p className="mt-0.5 text-xs text-text-tertiary">
                  Official page says {formatDeadline(check.verified_deadline)}
                  {check.db_deadline
                    ? ` · our listing says ${formatDeadline(check.db_deadline)}`
                    : ""}
                </p>
              ) : null}
            </div>
          ) : null}

          <ListSection title="Requirements" items={report.requirements} />
          <ListSection title="What they look for" items={report.selection_criteria} />

          {alumni || report.past_winners ? (
            <div>
              <h4 className="flex items-center gap-1.5 text-[13px] font-semibold text-text-tertiary">
                <GraduationCap size={14} strokeWidth={1.5} />
                Past alumni &amp; winners
              </h4>
              {alumni?.summary ? (
                <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
                  {alumni.summary}
                </p>
              ) : report.past_winners ? (
                <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
                  {report.past_winners}
                </p>
              ) : null}
              {alumni && alumni.notable_alumni.length > 0 ? (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-text-secondary">
                  {alumni.notable_alumni.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {alumni && alumni.patterns.length > 0 ? (
                <div className="mt-2">
                  <p className="text-xs font-medium text-text-tertiary">
                    Patterns in past cohorts
                  </p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-text-secondary">
                    {alumni.patterns.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          <ListSection title="Application process" items={process} />
          <ListSection title="Application tips" items={tips} />
          <ListSection title="Worth knowing" items={report.notable_facts} />

          {report.sources && report.sources.length > 0 ? (
            <div>
              <h4 className="text-[13px] font-semibold text-text-tertiary">
                Sources
              </h4>
              <ul className="mt-1.5 space-y-1">
                {report.sources.map((source, index) => (
                  <li key={index} className="text-sm">
                    <a
                      href={source.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-text-primary underline underline-offset-2 hover:text-accent-dark"
                    >
                      {source.claim}
                      <ExternalLink size={11} strokeWidth={2} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {plan ? (
        <div className="mt-6 border-t border-[rgba(36,26,28,0.08)] pt-5">
          <div className="flex items-center gap-2">
            <Sparkles size={15} strokeWidth={1.5} className="text-accent-dark" />
            <h3 className="font-serif text-[18px] leading-tight text-text-primary">
              Your application plan
            </h3>
          </div>
          {plan.fit_summary ? (
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
              {plan.fit_summary}
            </p>
          ) : null}

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <ListSection title="Your strengths" items={plan.strengths} />
            <ListSection title="Gaps to address" items={plan.gaps} />
          </div>
          <div className="mt-4 space-y-4">
            <ListSection title="Application strategy" items={plan.strategy} />

            {plan.checklist.length > 0 ? (
              <div>
                <h4 className="text-[13px] font-semibold text-text-tertiary">
                  Checklist
                </h4>
                <ul className="mt-1.5 space-y-1.5">
                  {plan.checklist.map((item, index) => (
                    <li key={index} className="text-sm text-text-secondary">
                      <span className="font-medium text-text-primary">
                        {item.item}
                      </span>
                      {item.details ? ` — ${item.details}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {plan.drafts.length > 0 ? (
              <div>
                <h4 className="text-[13px] font-semibold text-text-tertiary">
                  Draft answers (edit before submitting)
                </h4>
                <div className="mt-2 space-y-3">
                  {plan.drafts.map((draft, index) => (
                    <DraftBlock key={index} draft={draft} />
                  ))}
                </div>
              </div>
            ) : null}

            <ListSection title="Next steps" items={plan.next_steps} />
          </div>
        </div>
      ) : null}
    </section>
  );
}
