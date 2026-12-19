-- ============================================
-- 007: OPPORTUNITY RESEARCH (multi-agent, Research agent output)
-- Cached, source-linked research reports per opportunity, produced by the
-- chat's Research agent and reused across users until stale.
-- ============================================

create table if not exists public.opportunity_research (
    id uuid primary key default uuid_generate_v4(),

    opportunity_id uuid not null references public.opportunities(id) on delete cascade,

    -- The page the report was built from (every claim must trace here).
    source_url text not null,

    -- Structured report JSON: requirements, selection criteria, deadlines,
    -- past cohorts/winners, verified_deadline, gaps, per-claim sources.
    report jsonb not null,

    model text,
    created_by uuid references public.profiles(id) on delete set null,

    created_at timestamptz default now()
);

create index if not exists opportunity_research_opportunity_idx
on public.opportunity_research(opportunity_id, created_at desc);

alter table public.opportunity_research enable row level security;

-- Reports are shared across users (they describe the opportunity, not the
-- user), so any authenticated user can read them.
create policy "Authenticated users can view opportunity research"
on public.opportunity_research
for select
to authenticated
using (true);

-- Any signed-in user can generate-and-store a report.
create policy "Authenticated users can insert opportunity research"
on public.opportunity_research
for insert
to authenticated
with check (true);
