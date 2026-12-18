-- Apply once to an existing v2 site after all pending edits have synced.
-- This enables ID-only access. Anyone who guesses an active ID can edit its work.
-- Existing ratings, history, IDs and admin tokens stay in place.
begin;
-- Preserve the existing PostgREST parameter name for compatibility.
-- IDs are case-sensitive and do not prove identity.
create or replace function public._annotator(p_token text)
returns text language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
    select a.annotator_id into v from public.annotators a
    where a.active and a.annotator_id = nullif(btrim(p_token), '');
    if v is null then raise exception 'invalid_annotator_id' using errcode = '28000'; end if;
    return v;
end $$;
revoke all on function public._annotator(text) from public, anon, authenticated;

-- Retain historical values, but stop creating unused secrets on older schemas.
do $$
begin
    if exists (select 1 from information_schema.columns
               where table_schema='public' and table_name='annotators' and column_name='token') then
        alter table public.annotators alter column token drop not null, alter column token drop default;
    end if;
end $$;
commit;
