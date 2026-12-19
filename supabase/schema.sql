-- =====================================================================
-- BanglaGeo annotation tool v2 — Supabase schema
--
-- Run ONCE in a NEW Supabase project:  SQL Editor -> New query -> paste -> Run.
-- Safe to re-run (everything is "if not exists" / "create or replace").
--
-- Security model
--   * Every table has Row Level Security ON and NO policy for anon, so the
--     public (anon) key cannot read or write any table directly.
--   * Annotation RPCs accept an active ID. Anyone who knows or guesses an
--     ID can read and change that ID's work. Admin RPCs require a secret.
--   * Data upload (push_responses.py) uses the service_role key, which
--     never goes into the website.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- problems --------------------------------------------------
create table if not exists public.problems (
    uid          text primary key,
    sort_order   int  not null default 0,
    topic        text,
    class_level  text,
    problem      text not null,
    options      text,
    diagram      text,            -- file name in the 'diagrams' storage bucket
    gold_answer  text,
    created_at   timestamptz not null default now()
);

-- ---------- model responses -------------------------------------------
-- response_id = <uid>::<lang>::<model>   (lang = 'bn' or 'en')
create table if not exists public.responses (
    response_id       text primary key,
    uid               text not null references public.problems(uid),
    lang              text not null check (lang in ('bn', 'en')),
    model             text not null,          -- real name (shown to annotators only if SHOW_MODEL_NAMES)
    prompt_type       text,
    output            text not null,
    predicted_answer  text,
    text_hash         text not null,          -- md5(output); changes if a response is re-run
    active            boolean not null default true,
    created_at        timestamptz not null default now(),
    updated_at        timestamptz not null default now()
);
create index if not exists responses_uid_lang on public.responses(uid, lang);
-- older versions had an upload "batch" label; it is no longer used
alter table public.responses drop column if exists batch;

-- ---------- annotators -------------------------------------------------
create table if not exists public.annotators (
    annotator_id  text primary key,           -- e.g. "A1"
    name          text,
    active        boolean not null default true,
    created_at    timestamptz not null default now()
);

create table if not exists public.admins (
    token  text primary key default encode(gen_random_bytes(16), 'hex'),
    note   text
);

-- ---------- annotations ------------------------------------------------
create table if not exists public.annotations (
    annotator_id  text not null references public.annotators(annotator_id),
    response_id   text not null references public.responses(response_id),
    visual        int check (visual    between 0 and 2),
    knowledge     int check (knowledge between 0 and 2),
    reasoning     int check (reasoning between 0 and 2),
    language      int check (language  between 0 and 2),
    flag          boolean not null default false,   -- "needs review"
    unsure        boolean not null default false,   -- "not confident"
    comment       text not null default '',
    highlights    jsonb not null default '[]'::jsonb, -- [{dim,start,end,text}]
    text_hash     text,                             -- response text the annotator saw
    seconds       int  not null default 0,          -- time spent on this response
    created_at    timestamptz not null default now(),
    updated_at    timestamptz not null default now(),
    primary key (annotator_id, response_id)
);

alter table public.annotations
    add column if not exists error_tags text[] not null default '{}';

-- every save, append-only (nothing is ever lost)
create table if not exists public.annotation_history (
    id            bigserial primary key,
    annotator_id  text not null,
    response_id   text not null,
    snapshot      jsonb not null,
    saved_at      timestamptz not null default now()
);

-- ---------- lock everything down ---------------------------------------
alter table public.problems           enable row level security;
alter table public.responses          enable row level security;
alter table public.annotators         enable row level security;
alter table public.admins             enable row level security;
alter table public.annotations        enable row level security;
alter table public.annotation_history enable row level security;

revoke all on public.problems, public.responses, public.annotators, public.admins,
              public.annotations, public.annotation_history from anon, authenticated;

-- =====================================================================
-- Functions the website calls
-- =====================================================================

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

-- Self-registration: the login name becomes the annotator ID.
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

create or replace function public._is_admin(p_token text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from admins where token = p_token);
$$;

-- Store only the last view in each tab, independently of annotations.
alter table public.annotators add column if not exists resume_view jsonb;

create or replace function public.save_resume_view(p_token text, p_view jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare a text := _annotator(p_token);
begin
    if p_view is null or jsonb_typeof(p_view) <> 'object'
       or coalesce(p_view->>'tab','') not in ('en','bn')
       or octet_length(p_view::text) > 65536 then
        raise exception 'bad_view';
    end if;
    update public.annotators set resume_view = p_view where annotator_id = a;
    return jsonb_build_object('ok', true);
end $$;
revoke all on function public.save_resume_view(text,jsonb) from public;
grant execute on function public.save_resume_view(text,jsonb) to anon, authenticated;

-- everything one annotator needs: problems, responses, own annotations and position
create or replace function public.get_workload(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a text := _annotator(p_token);
begin
    return jsonb_build_object(
        'annotator', (select jsonb_build_object('id', annotator_id, 'name', name)
                      from annotators where annotator_id = a),
        'resume_view', (select resume_view from annotators where annotator_id = a),
        'problems', coalesce((select jsonb_agg(to_jsonb(p) - 'created_at' order by p.sort_order, p.uid)
                     from problems p
                     where exists (select 1 from responses r where r.uid = p.uid and r.active)), '[]'::jsonb),
        -- the model name is included so the site can show it when
        -- CONFIG.SHOW_MODEL_NAMES is true; the order inside a problem is a
        -- stable per-annotator shuffle, and the label (A, B, C, ...) follows it
        'responses', coalesce((select jsonb_agg(jsonb_build_object(
                        'response_id', x.response_id, 'uid', x.uid, 'lang', x.lang, 'model', x.model,
                        'ord', x.ord, 'label', chr(64 + x.ord::int),
                        'output', x.output, 'predicted_answer', x.predicted_answer,
                        'text_hash', x.text_hash))
                     from (select r.*, row_number() over (
                               partition by r.uid, r.lang
                               order by md5(a || '|' || r.response_id)) as ord
                           from responses r where r.active) x), '[]'::jsonb),
        'annotations', coalesce((select jsonb_agg(to_jsonb(n) - 'annotator_id' - 'created_at')
                     from annotations n where n.annotator_id = a), '[]'::jsonb),
        'stamp', (select jsonb_build_object('n', count(*), 't', max(updated_at))
                  from responses where active)
    );
end $$;

-- cheap check: has new data been uploaded since the page loaded?
create or replace function public.workload_stamp(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a text := _annotator(p_token);
begin
    return (select jsonb_build_object('n', count(*), 't', max(updated_at))
            from responses where active);
end $$;

-- save (insert or update) one annotation; also appends to history
create or replace function public.save_annotation(p_token text, p_response_id text, p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
    a   text := _annotator(p_token);
    row annotations;
    hl  jsonb := coalesce(p_data->'highlights', '[]'::jsonb);
    tags text[] := '{}';
begin
    if not exists (select 1 from responses where response_id = p_response_id) then
        raise exception 'unknown_response';
    end if;
    if jsonb_typeof(hl) <> 'array' or jsonb_array_length(hl) > 200 then
        raise exception 'bad_highlights';
    end if;
    if p_data ? 'error_tags' then
        if jsonb_typeof(p_data->'error_tags') <> 'array' or jsonb_array_length(p_data->'error_tags') > 11 then
            raise exception 'bad_error_tags';
        end if;
        tags := array(select jsonb_array_elements_text(p_data->'error_tags'));
        if not (tags <@ array[
            'excessive_length', 'repetition', 'missing_steps',
            'irrelevant_reasoning', 'incorrect_formula', 'calculation_error',
            'incorrect_application', 'algebra_error', 'mixed_language',
            'incorrect_terminology', 'mixed_scripts'
        ]::text[]) or cardinality(tags) <> (select count(distinct k) from unnest(tags) as u(k)) then
            raise exception 'bad_error_tags';
        end if;
    end if;
    insert into annotations as t (annotator_id, response_id, visual, knowledge, reasoning, language,
                                  flag, unsure, comment, error_tags, highlights, text_hash, seconds, updated_at)
    values (a, p_response_id,
            (p_data->>'visual')::int, (p_data->>'knowledge')::int,
            (p_data->>'reasoning')::int, (p_data->>'language')::int,
            coalesce((p_data->>'flag')::boolean, false),
            coalesce((p_data->>'unsure')::boolean, false),
            left(coalesce(p_data->>'comment', ''), 5000), tags, hl,
            p_data->>'text_hash', greatest(0, coalesce((p_data->>'seconds')::int, 0)), now())
    on conflict (annotator_id, response_id) do update set
        visual = excluded.visual, knowledge = excluded.knowledge,
        reasoning = excluded.reasoning, language = excluded.language,
        flag = excluded.flag, unsure = excluded.unsure, comment = excluded.comment,
        -- A pre-upgrade tab omits this field. Only an explicit [] clears the selections.
        error_tags = case when p_data ? 'error_tags' then excluded.error_tags else t.error_tags end,
        highlights = excluded.highlights, text_hash = excluded.text_hash,
        seconds = excluded.seconds, updated_at = now()
    returning * into row;

    insert into annotation_history (annotator_id, response_id, snapshot)
    values (a, p_response_id, to_jsonb(row));

    return jsonb_build_object('ok', true, 'updated_at', row.updated_at, 'error_tags', row.error_tags);
end $$;

-- ---------- admin ------------------------------------------------------
-- progress per annotator and language
create or replace function public.admin_progress(p_admin text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if not _is_admin(p_admin) then raise exception 'not_admin' using errcode = '28000'; end if;
    return jsonb_build_object(
        'totals', (select coalesce(jsonb_object_agg(lang, n), '{}'::jsonb)
                   from (select lang, count(*) n from responses where active group by lang) t),
        'annotators', (select coalesce(jsonb_agg(jsonb_build_object(
                          'id', an.annotator_id, 'name', an.name,
                          'bn', (select count(*) from annotations n join responses r using (response_id)
                                 where n.annotator_id = an.annotator_id and r.active and r.lang = 'bn'
                                   and n.visual is not null and n.knowledge is not null
                                   and n.reasoning is not null and n.language is not null),
                          'en', (select count(*) from annotations n join responses r using (response_id)
                                 where n.annotator_id = an.annotator_id and r.active and r.lang = 'en'
                                   and n.visual is not null and n.knowledge is not null
                                   and n.reasoning is not null and n.language is not null),
                          'flags', (select count(*) from annotations n
                                    join responses r using (response_id) where r.active and n.annotator_id = an.annotator_id and n.flag),
                          'last', (select max(n.updated_at) from annotations n
                                   join responses r using (response_id) where r.active and n.annotator_id = an.annotator_id))
                          order by an.annotator_id), '[]'::jsonb)
                       from annotators an)
    );
end $$;

-- Export only ratings of active responses. Archived rows remain in the database.
create or replace function public.admin_export(p_admin text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
    if not _is_admin(p_admin) then raise exception 'not_admin' using errcode = '28000'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object(
            'annotator_id', n.annotator_id, 'response_id', n.response_id,
            'uid', r.uid, 'lang', r.lang, 'model', r.model,
            'topic', p.topic, 'problem', p.problem, 'gold_answer', p.gold_answer,
            'predicted_answer', r.predicted_answer, 'output', r.output,
            'visual', n.visual, 'knowledge', n.knowledge, 'reasoning', n.reasoning,
            'language', n.language, 'flag', n.flag, 'unsure', n.unsure,
            'comment', n.comment, 'error_tags', n.error_tags,
            'highlights', n.highlights, 'seconds', n.seconds,
            'text_changed', (n.text_hash is distinct from r.text_hash),
            'updated_at', n.updated_at) order by r.lang, p.sort_order, r.model, n.annotator_id)
        from annotations n
        join responses r using (response_id)
        join problems p on p.uid = r.uid where r.active), '[]'::jsonb);
end $$;

-- The caller can only read their own previous versions on this response.
create index if not exists annotation_history_recent
  on public.annotation_history (annotator_id, response_id, id desc);

create or replace function public.my_annotation_history(p_token text, p_response_id text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a text := _annotator(p_token);
begin
    return (select coalesce(jsonb_agg(v.snapshot - 'annotator_id' order by v.id desc), '[]'::jsonb)
        from (select h.snapshot, h.id from public.annotation_history h
              where h.annotator_id = a and h.response_id = p_response_id
              order by h.id desc limit 40) v);
end $$;
revoke all on function public.my_annotation_history(text,text) from public;
grant execute on function public.my_annotation_history(text,text) to anon, authenticated;

-- One atomic replacement. Only the backend uploader can call this RPC.
create or replace function public.replace_site_problem(
    p_old text, p_question jsonb, p_rows jsonb, p_expected jsonb, p_preview boolean
) returns text language plpgsql volatile security definer
set search_path = pg_catalog, public as $$
declare
    dst text := p_question->>'uid';
    slot integer;
    current_hashes jsonb;
    target_count integer;
begin
    if p_preview is null or p_old is null or dst is null or dst !~ '^[0-9]+$'
       or dst = p_old or jsonb_typeof(p_rows) is distinct from 'array'
       or jsonb_array_length(p_rows) <> 24 then
        raise exception 'Expected a new question and 24 responses';
    end if;
    -- Check the original snapshot once more under a writer lock.
    lock table public.problems, public.responses in share row exclusive mode;
    select jsonb_object_agg(response_id, text_hash) into current_hashes
    from public.responses where active;
    select count(*) + 24 into target_count from public.responses
      where active and uid not in (p_old, dst);
    if current_hashes is distinct from p_expected
       or (select count(distinct uid) from public.responses where active and uid not in (p_old, dst)) <> 19
       or not exists (select 1 from public.responses where active and uid in (p_old,dst)) then
        raise exception 'Active bundle changed or incomplete. Refresh local inputs';
    end if;
    slot := (p_question->>'sort_order')::integer;
    if slot is null or exists (
        select 1 from public.problems p where uid in (p_old,dst) and sort_order <> slot
    ) or exists (
        select 1 from public.problems p where uid=dst and (to_jsonb(p) - 'created_at') <> p_question
    ) or exists (
        select 1 from public.responses r where r.uid=dst and (
            not r.active or not p_rows @> jsonb_build_array(to_jsonb(r) - 'active' - 'created_at' - 'updated_at')
        )
    ) then
        raise exception 'Slot conflict or destination differs from the proposed replacement';
    end if;
    if coalesce(btrim(p_question->>'problem'),'') = ''
       or coalesce(btrim(p_question->>'gold_answer'),'') = ''
       or coalesce(btrim(p_question->>'diagram'),'') = '' then
        raise exception 'Incomplete question';
    end if;
    if exists (
        select 1 from jsonb_to_recordset(p_rows) as x(
            response_id text, uid text, model text, lang text, prompt_type text, output text, text_hash text)
        where x.uid is distinct from dst
           or x.response_id is distinct from (dst || '::' || x.lang || '::' || x.model)
           or x.prompt_type is distinct from
              (case x.lang when 'bn' then 'diagram_bangla_reasoning' when 'en' then 'diagram' end)
           or coalesce(btrim(x.output), '') = '' or md5(x.output) is distinct from x.text_hash
           or not exists (select 1 from public.responses r
                          where r.active and r.uid not in (p_old,dst) and r.model=x.model and r.lang=x.lang)
    ) or (select count(distinct item->>'response_id') from jsonb_array_elements(p_rows) item) <> 24 then
        raise exception 'Invalid response IDs, model-language pairs, prompts or hashes';
    end if;
    if p_preview then return 'ready'; end if;

    insert into public.problems(uid, sort_order, topic, class_level, problem, options, diagram, gold_answer)
    values (dst, slot, p_question->>'topic', p_question->>'class_level', p_question->>'problem',
            p_question->>'options', p_question->>'diagram', p_question->>'gold_answer') on conflict (uid) do nothing;
    insert into public.responses(response_id, uid, lang, model, prompt_type, output, predicted_answer, text_hash)
    select response_id, uid, lang, model, prompt_type, output, predicted_answer, text_hash
    from jsonb_to_recordset(p_rows) as x(response_id text, uid text, lang text, model text,
                                        prompt_type text, output text, predicted_answer text, text_hash text)
    on conflict (response_id) do nothing;
    update public.responses set active=false, updated_at=clock_timestamp() where uid=p_old and active;
    update public.responses set updated_at=clock_timestamp() where uid=dst and active;
    if (select count(*) from public.responses where active and uid=dst) <> 24
       or (select count(*) from public.responses where active) <> target_count then
        raise exception 'Unexpected active count';
    end if;
    return 'replaced';
end $$;
revoke all on function public.replace_site_problem(text,jsonb,jsonb,jsonb,boolean)
from public, anon, authenticated;
grant execute on function public.replace_site_problem(text,jsonb,jsonb,jsonb,boolean) to service_role;

-- only the functions are callable from the website
revoke all on function public._annotator(text), public._is_admin(text) from public, anon, authenticated;
grant execute on function public.get_workload(text), public.workload_stamp(text),
                          public.save_annotation(text, text, jsonb),
                          public.admin_progress(text), public.admin_export(text)
      to anon, authenticated;

-- ---------- diagram images (public, read-only bucket) -------------------
do $$
begin
    if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
        insert into storage.buckets (id, name, public)
        values ('diagrams', 'diagrams', true)
        on conflict (id) do nothing;
    end if;
end $$;
