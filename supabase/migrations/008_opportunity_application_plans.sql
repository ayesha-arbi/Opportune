-- ============================================
-- 008: OPPORTUNITY APPLICATION PLANS
-- Personalized, per-user application plans (fit analysis, strategy,
-- checklist, ready-to-edit drafts). Generated on demand when a user opens
-- one opportunity and asks for application help, from that opportunity's
-- research report + the user's profile.
-- ============================================

create table if not exists public.opportunity_application_plans (
    id uuid primary key default uuid_generate_v4(),

    user_id uuid not null references public.profiles(id) on delete cascade,
    opportunity_id uuid not null references public.opportunities(id) on delete cascade,

    -- Structured plan JSON: fit_summary, strengths, gaps, strategy,
    -- checklist, drafts, next_steps.
    plan jsonb not null,

    model text,
    created_at timestamptz default now(),
    updated_at timestamptz default now(),

    unique(user_id, opportunity_id)
);

drop trigger if exists set_opportunity_application_plans_updated_at
on public.opportunity_application_plans;
create trigger set_opportunity_application_plans_updated_at
before update on public.opportunity_application_plans
for each row execute function public.set_updated_at();

create index if not exists opportunity_application_plans_user_opportunity_idx
on public.opportunity_application_plans(user_id, opportunity_id);

alter table public.opportunity_application_plans enable row level security;

-- Plans are private to each user.
create policy "Users can view their own application plans"
on public.opportunity_application_plans
for select
to authenticated
using (auth.uid() = user_id);

create policy "Users can insert their own application plans"
on public.opportunity_application_plans
for insert
to authenticated
with check (auth.uid() = user_id);

create policy "Users can update their own application plans"
on public.opportunity_application_plans
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

create policy "Users can delete their own application plans"
on public.opportunity_application_plans
for delete
to authenticated
using (auth.uid() = user_id);
