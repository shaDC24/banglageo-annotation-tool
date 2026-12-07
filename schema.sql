-- ============================================================
-- Shared database for the workshop (Supabase).
-- REQUIRED for arrival-order grouping (first 3 people -> Group 1, …),
-- because "who arrived first" must be known across everyone's browsers.
--
-- Supabase -> SQL Editor -> New query -> paste all of this -> Run.
-- ============================================================

-- 1) Arrival order: each new ID gets the next seat number automatically.
create table if not exists public.assignments (
    id          text primary key,            -- the annotator's ID
    seat        bigserial,                   -- 1,2,3,… in order of first login
    created_at  timestamptz not null default now()
);

alter table public.assignments enable row level security;
drop policy if exists "asg_all" on public.assignments;
create policy "asg_all" on public.assignments for all to anon using (true) with check (true);

-- 2) The annotations themselves.
create table if not exists public.annotations (
    id            text not null,
    response_key  text not null,
    uid           text,
    topic         text,
    model         text,
    visual        int check (visual    between 0 and 2),
    knowledge     int check (knowledge between 0 and 2),
    reasoning     int check (reasoning between 0 and 2),
    language      int check (language  between 0 and 2),
    comment       text,
    highlights    jsonb default '[]'::jsonb,
    updated_at    timestamptz not null default now(),
    primary key (id, response_key)
);

alter table public.annotations enable row level security;
drop policy if exists "anon_all" on public.annotations;
create policy "anon_all" on public.annotations for all to anon using (true) with check (true);
