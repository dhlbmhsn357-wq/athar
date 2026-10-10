-- ============================================================
-- 0013: الاعتماد من غير تصويت لجنة
--
-- المنصة كانت بتفرض طريق واحد للاعتماد: رفع للجنة ← أصوات توصل
-- النصاب ← الحالة تتعتمد. الجمعية الصغيرة اللي مفيهاش لجنة فعلية
-- كان ده بيعطّلها: الحالة تفضل «بانتظار اللجنة» ومحدش يصوّت.
--
-- دلوقتي فيه إعداد واحد بيحدد طريقة الاعتماد:
--   committee = تصويت اللجنة بالنصاب (الافتراضي، زي ما كان)
--   direct    = المدير بيعتمد أو يرفض بنفسه بسبب مكتوب
--
-- في الحالتين القرار بيتسجّل في approval_requests وفي سجل التدقيق،
-- فالسجل بيفضل كامل ومفيش اعتماد من غير أثر.
-- ============================================================

insert into settings (key, value) values ('approval_mode', '"committee"')
on conflict (key) do nothing;

create or replace function approval_mode() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select value #>> '{}' from settings where key = 'approval_mode'),
    'committee');
$$;

-- ------------------------------------------------------------
-- قرار مباشر على حالة: اعتماد أو رفض من غير تصويت.
-- للمدير بس — تقليل عدد المصوّتين حاجة، وفتح الاعتماد لأي حد حاجة
-- تانية. ولو فيه طلب مفتوح على اللجنة، القرار بيقفله ومعاه السبب.
-- ------------------------------------------------------------
create or replace function decide_family(p_family uuid, p_approved boolean, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare fam families; req approval_requests; new_status family_status; verb text;
begin
  if not has_role('admin') then
    raise exception 'الاعتماد المباشر للمدير بس';
  end if;
  if approval_mode() <> 'direct' then
    raise exception 'الاعتماد دلوقتي بتصويت اللجنة — غيّره من الإعدادات لو عايز قرار مباشر';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب القرار'; end if;

  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if p_approved and fam.status = 'approved' then raise exception 'الحالة معتمدة بالفعل'; end if;
  if not p_approved and fam.status = 'rejected' then raise exception 'الحالة مرفوضة بالفعل'; end if;

  new_status := case when p_approved then 'approved' else 'rejected' end;
  verb := case when p_approved then 'اعتمدها المدير' else 'رفضها المدير' end;

  -- لو كانت مرفوعة للجنة، الطلب بيتقفل بنفس القرار
  select * into req from approval_requests
   where entity_type = 'family' and entity_id = p_family and status = 'open';

  if req.id is null then
    -- مفيش طلب: بنسجّل القرار كطلب متقرر عشان السجل يفضل شكل واحد.
    -- required_votes = 0 معناها قرار إداري مش تصويت.
    insert into approval_requests
      (entity_type, entity_id, title, summary, is_urgent, required_votes, status, decided_at, opened_by)
    values ('family', p_family, 'قرار مباشر: ' || fam.head_name, btrim(p_note),
            false, 0, new_status::text::request_status, now(), auth.uid());
  else
    update approval_requests
       set status = new_status::text::request_status, decided_at = now(),
           summary = coalesce(summary || ' · ', '') || verb || ': ' || btrim(p_note)
     where id = req.id;
  end if;

  perform set_config('athar.flow', 'on', true);
  update families
     set status = new_status,
         status_note = verb || ': ' || btrim(p_note),
         next_review_at = case when p_approved
           then current_date + make_interval(months => review_months()) else null end
   where id = p_family;
  perform set_config('athar.flow', 'off', true);
end $$;

-- ------------------------------------------------------------
-- الرفع للجنة ما ينفعش وطريقة الاعتماد مباشرة — عشان الحالة
-- ما تعلّقش في «بانتظار اللجنة» ومحدش يصوّت.
-- ------------------------------------------------------------
create or replace function submit_family_for_approval(p_family uuid, p_summary text default null, p_urgent boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; fam families;
begin
  if approval_mode() <> 'committee' then
    raise exception 'الاعتماد دلوقتي بقرار المدير مباشرة — مفيش رفع للجنة';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if not (has_role('admin') or fam.area_id in (select my_supervised_areas())) then
    raise exception 'رفع الحالة للجنة من صلاحية مشرف المنطقة أو المدير';
  end if;
  if fam.status = 'approved' then raise exception 'الحالة معتمدة بالفعل'; end if;
  if exists (select 1 from approval_requests where entity_type = 'family' and entity_id = p_family and status = 'open') then
    raise exception 'الحالة دي مرفوعة للجنة بالفعل ومستنية التصويت';
  end if;

  perform set_config('athar.flow', 'on', true);
  update families set status = 'pending_approval' where id = p_family;
  perform set_config('athar.flow', 'off', true);

  insert into approval_requests (entity_type, entity_id, title, summary, is_urgent, required_votes, opened_by)
  values ('family', p_family, 'اعتماد حالة: ' || fam.head_name, nullif(trim(coalesce(p_summary, '')), ''),
          p_urgent, required_votes(p_urgent), auth.uid())
  returning id into rid;
  return rid;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;
