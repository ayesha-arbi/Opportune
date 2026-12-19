"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { authHeader } from "@/lib/supabase/client";
import { AppShell } from "@/components/common/AppShell";
import { OpportunityCard } from "@/components/opportunities/OpportunityCard";
import { OPPORTUNITY_TYPES } from "@/lib/search";
import type { Opportunity, TrackerStatus } from "@/types/database";

const selectClasses =
  "h-10 rounded-xl border border-[rgba(36,26,28,0.10)] bg-white/65 px-3 text-sm text-text-primary focus:border-text-primary focus:outline-none";

const WINDOWS = [
  { value: "upcoming", label: "Upcoming" },
  { value: "all", label: "All" },
  { value: "past", label: "Past deadlines" },
] as const;

export default function OpportunitiesPage() {
  const [items, setItems] = useState<Opportunity[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, TrackerStatus>>({});

  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [type, setType] = useState("");
  const [remote, setRemote] = useState(false);
  const [windowFilter, setWindowFilter] = useState<string>("upcoming");
  const [sort, setSort] = useState<"deadline" | "newest">("deadline");
  const [offset, setOffset] = useState(0);
  const limit = 24;
  const requestSeq = useRef(0);

  // Debounce the search box so we don't fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(q.trim()), 350);
    return () => clearTimeout(timer);
  }, [q]);

  const load = useCallback(
    async (nextOffset: number, append: boolean) => {
      const seq = ++requestSeq.current;
      setError(null);
      try {
        const params = new URLSearchParams({
          limit: String(limit),
          offset: String(nextOffset),
          window: windowFilter,
          sort,
        });
        if (debouncedQ) params.set("q", debouncedQ);
        if (type) params.set("type", type);
        if (remote) params.set("remote", "true");

        const response = await fetch(`/api/opportunities?${params}`, {
          headers: await authHeader(),
        });
        const body = (await response.json().catch(() => null)) as {
          items?: Opportunity[];
          total?: number;
          error?: string;
        } | null;
        if (!response.ok) {
          throw new Error(body?.error ?? "Could not load opportunities");
        }
        if (seq !== requestSeq.current) return; // stale response
        setItems((current) =>
          append ? [...(current ?? []), ...(body?.items ?? [])] : (body?.items ?? []),
        );
        setTotal(body?.total ?? 0);
        setOffset(nextOffset);
      } catch (loadError) {
        if (seq !== requestSeq.current) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load opportunities",
        );
        if (!append) setItems([]);
      }
    },
    [debouncedQ, type, remote, windowFilter, sort, limit],
  );

  // Reload from the top whenever a filter changes.
  useEffect(() => {
    void load(0, false);
  }, [load]);

  // Tracker statuses for the Save buttons.
  useEffect(() => {
    (async () => {
      try {
        const response = await fetch("/api/tracker", {
          headers: await authHeader(),
        });
        if (!response.ok) return;
        const body = (await response.json()) as {
          items: { opportunity_id: string; status: TrackerStatus }[];
        };
        const next: Record<string, TrackerStatus> = {};
        for (const item of body.items ?? []) {
          next[item.opportunity_id] = item.status;
        }
        setStatuses(next);
      } catch {
        // Best-effort — cards still render without status.
      }
    })();
  }, []);

  const hasMore = (items?.length ?? 0) < total;

  return (
    <AppShell>
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-8 lg:px-10">
        <h1 className="font-serif text-[22px] sm:text-[26px] leading-tight text-text-primary">
          Opportunities
        </h1>
        <p className="mt-1 text-[14px] sm:text-[15px] text-text-tertiary">
          Browse everything in the database — or ask the assistant to find
          matches for you.
        </p>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search
              size={16}
              strokeWidth={1.5}
              className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-text-muted"
            />
            <input
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="Search title, organizer, description…"
              aria-label="Search opportunities"
              className="h-11 w-full rounded-xl border border-[rgba(36,26,28,0.10)] bg-white/65 pl-10 pr-4 text-[15px] text-text-primary placeholder:text-text-muted focus:border-text-primary focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Type"
              value={type}
              onChange={(event) => setType(event.target.value)}
              className={selectClasses}
            >
              <option value="">All types</option>
              {OPPORTUNITY_TYPES.map((value) => (
                <option key={value} value={value}>
                  {value.charAt(0).toUpperCase() + value.slice(1)}
                </option>
              ))}
            </select>
            <select
              aria-label="Deadline window"
              value={windowFilter}
              onChange={(event) => setWindowFilter(event.target.value)}
              className={selectClasses}
            >
              {WINDOWS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Sort"
              value={sort}
              onChange={(event) => setSort(event.target.value as "deadline" | "newest")}
              className={selectClasses}
            >
              <option value="deadline">Soonest deadline</option>
              <option value="newest">Newest</option>
            </select>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={remote}
                onChange={(event) => setRemote(event.target.checked)}
                className="h-4 w-4 accent-[#241A1C]"
              />
              Remote only
            </label>
          </div>
        </div>

        <div className="mt-6">
          {items === null ? (
            <p className="text-[15px] text-text-tertiary">Loading…</p>
          ) : error ? (
            <div className="rounded-2xl border border-app-border bg-surface px-4 py-3">
              <p className="text-sm text-error" role="alert">
                {error}
              </p>
              <button
                type="button"
                onClick={() => void load(0, false)}
                className="mt-2 text-sm text-text-primary underline underline-offset-4"
              >
                Try again
              </button>
            </div>
          ) : items.length === 0 ? (
            <p className="rounded-2xl border border-app-border bg-surface/60 px-4 py-3 text-sm text-text-tertiary">
              No opportunities match those filters.
            </p>
          ) : (
            <>
              <p className="mb-3 text-xs text-text-muted">
                {total} {total === 1 ? "opportunity" : "opportunities"}
              </p>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {items.map((opportunity) => (
                  <OpportunityCard
                    key={opportunity.id}
                    opportunity={opportunity}
                    trackedStatus={statuses[opportunity.id]}
                    onSaved={(id, status) =>
                      setStatuses((current) => ({ ...current, [id]: status }))
                    }
                  />
                ))}
              </div>
              {hasMore ? (
                <div className="mt-6 text-center">
                  <button
                    type="button"
                    onClick={() => void load(offset + limit, true)}
                    className="h-10 rounded-full bg-text-primary px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#2A2A2A]"
                  >
                    Load more
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </AppShell>
  );
}
