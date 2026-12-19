-- Run once in Supabase SQL Editor before the first replacement.
begin;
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
            'comment', n.comment, 'error_tags', coalesce(to_jsonb(n)->'error_tags', '[]'::jsonb),
            'highlights', n.highlights, 'seconds', n.seconds,
            'text_changed', (n.text_hash is distinct from r.text_hash),
            'updated_at', n.updated_at) order by r.lang, p.sort_order, r.model, n.annotator_id)
        from annotations n
        join responses r using (response_id)
        join problems p on p.uid = r.uid where r.active), '[]'::jsonb);
end $$;
notify pgrst, 'reload schema';
commit;
