-- Existing annotation sites. Apply before deploying the new frontend.
-- Existing scores, comments, highlights and history are retained. Safe to repeat.
begin;
alter table public.annotations
    add column if not exists error_tags text[] not null default '{}';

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
notify pgrst, 'reload schema';
commit;
