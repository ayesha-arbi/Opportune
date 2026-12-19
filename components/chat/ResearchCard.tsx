import Link from "next/link";
import { ExternalLink, FileSearch } from "lucide-react";
import type { ResearchReport } from "@/lib/ai/agents/types";
import type { TrackerStatus } from "@/types/database";
import { StatusStub } from "@/components/common/StatusStub";

export interface ResearchMessage {
  opportunity_id: string;
  title: string;
  origin: "fetched" | "cached" | "unavailable";
  reason?: string;
  report: ResearchReport | null;
  deadline_check?: {
    status: "matches" | "differs" | "only_on_page" | "not_stated";
    db_deadline: string | null;
    verified_deadline: string | null;
  };
  trackedStatus?: TrackerStatus;
}

const DEADLINE_CHECK_LABEL: Record<
  NonNullable<ResearchMessage["deadline_check"]>["status"],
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
  if (items.length === 0) return null;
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

/**
 * Source-linked research report rendered under an assistant reply after the
 * `research_opportunity` tool runs. Everything shown traces back to the
 * official page the agent fetched.
 */
export function ResearchCard({ research }: { research: ResearchMessage }) {
  const report = research.report;
  const check = research.deadline_check;
  const checkInfo = check ? DEADLINE_CHECK_LABEL[check.status] : null;

  return (
    <article className="rounded-2xl border border-app-border bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft">
            <FileSearch size={15} strokeWidth={1.5} className="text-accent-dark" />
          </span>
          <div className="min-w-0">
            <Link
              href={`/opportunities/${research.opportunity_id}`}
              className="font-serif text-[17px] leading-tight text-text-primary hover:underline"
            >
              {research.title}
            </Link>
            <p className="mt-0.5 text-xs text-text-muted">
              Researched from the official page
              {research.origin === "cached" ? " · cached" : ""}
            </p>
          </div>
        </div>
        {research.trackedStatus ? (
          <StatusStub status={research.trackedStatus} />
        ) : null}
      </div>

      {!report ? (
        <p className="mt-3 text-sm text-text-tertiary">
          {research.reason ?? "Couldn't build a report from the official page."}
        </p>
      ) : (
        <div className="mt-3 space-y-4">
          {report.background ? (
            <div>
              <h4 className="text-[13px] font-semibold text-text-tertiary">
                Background
              </h4>
              <p className="mt-1 text-sm leading-relaxed text-text-secondary">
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
          <ListSection
            title="What they look for"
            items={report.selection_criteria}
          />

          {report.past_alumni || report.past_winners ? (
            <div>
              <h4 className="text-[13px] font-semibold text-text-tertiary">
                Past winners / alumni
              </h4>
              {report.past_alumni?.summary ? (
                <p className="mt-1 text-sm text-text-secondary">
                  {report.past_alumni.summary}
                </p>
              ) : report.past_winners ? (
                <p className="mt-1 text-sm text-text-secondary">
                  {report.past_winners}
                </p>
              ) : null}
              {report.past_alumni && report.past_alumni.notable_alumni.length > 0 ? (
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-text-secondary">
                  {report.past_alumni.notable_alumni.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {report.past_alumni && report.past_alumni.patterns.length > 0 ? (
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-text-secondary">
                  {report.past_alumni.patterns.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <ListSection
            title="Application process"
            items={report.application_process ?? []}
          />
          <ListSection
            title="Application tips"
            items={report.application_tips ?? []}
          />

          {report.notable_facts.length > 0 ? (
            <div>
              <h4 className="text-[13px] font-semibold text-text-tertiary">
                Worth knowing
              </h4>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-text-secondary">
                {report.notable_facts.map((fact, index) => (
                  <li key={index}>{fact}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {report.sources.length > 0 ? (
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
      )}
    </article>
  );
}
