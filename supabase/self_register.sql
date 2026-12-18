-- Self-registration: the login screen asks for a name and uses it as the annotator ID.
-- Run once in the Supabase SQL Editor (schema.sql already includes it for new projects).
-- Anyone with the site URL can create an ID. Set active = false to block one.
create or replace function public.register_annotator(p_name text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
    n text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
    v text; ok boolean;
begin
    if n = '' or char_length(n) > 64 then
        raise exception 'invalid_name' using errcode = '22023';
    end if;
    -- Reuse an existing ID that differs only in capitalization.
    select annotator_id, active into v, ok from public.annotators
    where lower(annotator_id) = lower(n) order by (annotator_id = n) desc limit 1;
    if v is null then
        insert into public.annotators (annotator_id, name) values (n, n)
        on conflict (annotator_id) do nothing;
        return n;
    end if;
    if not ok then raise exception 'invalid_annotator_id' using errcode = '28000'; end if;
    return v;
end $$;
revoke all on function public.register_annotator(text) from public;
grant execute on function public.register_annotator(text) to anon, authenticated;

-- Make the website see the new function right away.
notify pgrst, 'reload schema';
