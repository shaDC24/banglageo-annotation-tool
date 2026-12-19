-- Install once in the SQL Editor for the existing annotation site.
-- The service role must still publish the checked bundle using tools/sync_sample_20.py.
begin;
create or replace function public.sync_sample_20(p_before jsonb, p_after jsonb, p_preview boolean)
returns text language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    current_items jsonb;
    current_questions jsonb;
    q jsonb := p_after->'problems';
    r jsonb := p_after->'responses';
    item jsonb;
begin
    lock table public.problems, public.responses in share row exclusive mode;
    select jsonb_object_agg(response_id, to_jsonb(x) - 'active' - 'output' - 'created_at' - 'updated_at')
      into current_items from public.responses x where active;
    select jsonb_object_agg(uid, to_jsonb(x) - 'created_at') into current_questions
      from public.problems x where exists (select from public.responses y where y.uid=x.uid and y.active);
    if current_items is distinct from p_before->'responses'
       or current_questions is distinct from p_before->'problems'
       or exists (select from public.responses where active and text_hash<>md5(output)) then
        raise exception 'Site changed since backup. Check the current dataset.';
    end if;
    if p_preview is null or jsonb_array_length(q) is distinct from 20
       or jsonb_array_length(r) is distinct from 480
       or (select count(distinct v->>'uid') from jsonb_array_elements(q) v) <> 20
       or (select count(distinct (v->>'sort_order')::integer) from jsonb_array_elements(q) v) <> 20
       or (select count(distinct v->>'response_id') from jsonb_array_elements(r) v) <> 480
       or (select count(distinct model) from public.responses where active) <> 12
       or (select count(*) from public.responses where active) <> 480
       or (select count(distinct (v->>'uid',v->>'lang',v->>'model')) from jsonb_array_elements(r) v) <> 480
       or (select count(distinct v->>'model') from jsonb_array_elements(r) v) <> 12
       or not exists (select from jsonb_array_elements(r) v where v->>'model'='llava_2_8b')
       or not (current_questions ?& array['1304','5367'] or current_questions ?& array['3471','1676']) then
        raise exception 'Expected a complete previous sample and the 12-model rerun';
    end if;
    for item in select value from jsonb_array_elements(q) loop
        if item->>'uid' is distinct from
            (case item->>'sort_order' when '3' then '3471' when '15' then '1676'
                 else (select key from jsonb_each(current_questions)
                       where value->>'sort_order' = item->>'sort_order') end)
            or coalesce(item->>'problem','')='' or coalesce(item->>'gold_answer','')=''
            or coalesce(item->>'diagram','')='' or item->>'options' is distinct from '' then
            raise exception 'Unexpected question or slot';
        end if;
    end loop;
    if exists (
        select from jsonb_to_recordset(r) as x(response_id text,uid text,lang text,model text,
                                               prompt_type text,output text,text_hash text)
         where x.lang is null or x.lang not in ('bn','en')
           or coalesce(x.model,'')='' or x.model='llava_1_5_7b'
           or x.response_id is null
           or x.response_id not in (x.uid||'::'||x.lang||'::'||x.model,
                                    x.uid||'::'||x.lang||'::'||x.model||'::'||x.text_hash)
           or x.prompt_type is distinct from (case x.lang when 'bn' then 'diagram_bangla_reasoning' else 'diagram' end)
           or coalesce(btrim(x.output),'')='' or x.text_hash is distinct from md5(x.output)
           or not exists (select from jsonb_array_elements(q) p where p->>'uid'=x.uid)
           or (x.model <> 'llava_2_8b' and not exists
               (select from public.responses t where t.active and t.model=x.model))
           or exists (select from public.responses t where t.response_id=x.response_id and not t.active)
           or (current_items ? x.response_id and current_items->x.response_id->>'text_hash' is distinct from x.text_hash)
    ) then raise exception 'Invalid or conflicting response. Existing rating text must be preserved.'; end if;
    if p_preview then return 'ready'; end if;

    insert into public.problems as t(uid,sort_order,topic,class_level,problem,options,diagram,gold_answer)
    select uid,sort_order,topic,class_level,problem,options,diagram,gold_answer
      from jsonb_populate_recordset(null::public.problems,q)
    on conflict (uid) do update set class_level=excluded.class_level, problem=excluded.problem,
        topic=excluded.topic, options=excluded.options, diagram=excluded.diagram, gold_answer=excluded.gold_answer;
    insert into public.responses as t(response_id,uid,lang,model,prompt_type,output,predicted_answer,text_hash)
    select response_id,uid,lang,model,prompt_type,output,predicted_answer,text_hash
      from jsonb_populate_recordset(null::public.responses,r)
    on conflict (response_id) do update set predicted_answer=excluded.predicted_answer, updated_at=clock_timestamp()
    where t.predicted_answer is distinct from excluded.predicted_answer;
    -- Changed texts have new response IDs. Their original ratings stay with the inactive rows.
    update public.responses t set active=false, updated_at=clock_timestamp()
      where t.active and not exists (
          select from jsonb_array_elements(r) v where v->>'response_id'=t.response_id);
    if (select jsonb_object_agg(response_id,to_jsonb(x)-'active'-'updated_at'-'created_at')
        from public.responses x where active)
       is distinct from (select jsonb_object_agg(v->>'response_id',v) from jsonb_array_elements(r) v)
       or (select jsonb_object_agg(uid,to_jsonb(x)-'created_at') from public.problems x
           where exists (select from public.responses y where y.uid=x.uid and y.active))
       is distinct from (select jsonb_object_agg(v->>'uid',v) from jsonb_array_elements(q) v) then
        raise exception 'Active records differ from the requested bundle. Update cancelled.';
    end if;
    return 'synced';
end $$;
revoke all on function public.sync_sample_20(jsonb,jsonb,boolean) from public, anon, authenticated;
grant execute on function public.sync_sample_20(jsonb,jsonb,boolean) to service_role;
notify pgrst, 'reload schema';
commit;
