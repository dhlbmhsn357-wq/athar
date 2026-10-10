-- ============================================================
-- 0014: تصنيفات من عند الجمعية
--
-- التصنيفات كانت قايمة ثابتة من الأول (أرملة، أيتام، ذوي إعاقة…).
-- أي جمعية عندها تصنيفات بتاعتها، والقايمة الجاهزة مش بتوصفها.
-- دلوقتي المدير يضيف تصنيف باسمه، والتصنيف بيتبحث بيه زي أي واحد تاني.
--
-- الحذف ناعم زي كل حاجة في المنصة: العمود بيتضاف هنا والتصنيف
-- المحذوف بيختفي من القوايم بس بيفضل مربوط بالحالات القديمة.
-- ============================================================
alter table categories add column if not exists deleted_at timestamptz;

drop policy if exists cat_read on categories;
create policy cat_read on categories for select to authenticated
  using (deleted_at is null and is_member());

-- ------------------------------------------------------------
-- إضافة أو تعديل تصنيف. الكود بيتولّد لوحده — المستخدم بيكتب الاسم بس.
-- ------------------------------------------------------------
create or replace function save_category(p_name text, p_id uuid default null, p_zakat boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare nm text; cid uuid; code text;
begin
  if not has_role('admin') then raise exception 'إضافة التصنيفات للمدير بس'; end if;
  nm := btrim(coalesce(p_name, ''));
  if nm = '' then raise exception 'اكتب اسم التصنيف'; end if;
  if length(nm) > 40 then raise exception 'اسم التصنيف طويل — خليه أقصر'; end if;

  -- نفس الاسم مرتين بيلخبط الكشوف، والمقارنة بتتجاهل الهمزات والتشكيل
  if exists (select 1 from categories c
              where c.deleted_at is null and ar_norm(c.name) = ar_norm(nm)
                and (p_id is null or c.id <> p_id)) then
    raise exception 'فيه تصنيف بنفس الاسم بالفعل';
  end if;

  if p_id is null then
    code := 'c_' || substr(md5(gen_random_uuid()::text), 1, 8);
    insert into categories (code, name, is_zakat_eligible, sort)
    values (code, nm, coalesce(p_zakat, true),
            coalesce((select max(sort) from categories), 0) + 1)
    returning id into cid;
  else
    update categories set name = nm, is_zakat_eligible = coalesce(p_zakat, is_zakat_eligible)
     where id = p_id and deleted_at is null
    returning id into cid;
    if cid is null then raise exception 'التصنيف مش موجود'; end if;
  end if;
  return cid;
end $$;

-- ------------------------------------------------------------
-- التصنيف بقى نوع ينفع يتحذف ويرجع زي الباقي
-- ------------------------------------------------------------
create or replace function delete_record(p_entity text, p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare lbl text; n int; ts timestamptz := now();
begin
  if not has_role('admin') then raise exception 'الحذف للمدير بس'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الحذف'; end if;

  if p_entity = 'family' then
    select 'حالة ' || code || ' — ' || head_name into lbl
      from families where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'الحالة مش موجودة أو متحذوفة قبل كده'; end if;
    perform delete_family(p_id, p_note);

  elsif p_entity = 'document' then
    select 'مستند ' || kind into lbl from documents where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المستند مش موجود'; end if;
    perform remove_document(p_id, p_note);

  elsif p_entity = 'donor' then
    select 'متبرع — ' || name into lbl from donors where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المتبرع مش موجود أو متحذوف قبل كده'; end if;
    update pledges set deleted_at = ts, status = 'stopped'
     where donor_id = p_id and deleted_at is null;
    update donors set deleted_at = ts where id = p_id;

  elsif p_entity = 'member' then
    if p_id = auth.uid() then raise exception 'مينفعش تحذف حسابك انت'; end if;
    select 'عضو — ' || full_name into lbl from profiles where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'العضو مش موجود أو متحذوف قبل كده'; end if;
    select count(*) into n from user_roles ur join profiles p on p.id = ur.user_id
     where ur.role = 'admin' and p.is_active and p.deleted_at is null and p.id <> p_id;
    if n = 0 then raise exception 'ده آخر مدير — عيّن مدير تاني الأول'; end if;
    if exists (select 1 from tasks where assignee_id = p_id and deleted_at is null
                 and status not in ('done', 'cancelled')) then
      raise exception 'عليه مهام مفتوحة — حوّلها لحد تاني الأول';
    end if;
    update profiles set deleted_at = ts, is_active = false where id = p_id;

  elsif p_entity = 'volunteer' then
    select 'متطوع — ' || p.full_name into lbl
      from volunteers v join profiles p on p.id = v.profile_id
     where v.id = p_id and v.deleted_at is null;
    if lbl is null then raise exception 'المتطوع مش موجود أو متحذوف قبل كده'; end if;
    update volunteers set deleted_at = ts where id = p_id;

  elsif p_entity = 'task' then
    select 'مهمة — ' || title into lbl from tasks where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المهمة مش موجودة أو متحذوفة قبل كده'; end if;
    update tasks set deleted_at = ts where id = p_id;

  elsif p_entity = 'assessment' then
    select 'بحث ميداني — ' || to_char(visit_date, 'YYYY-MM-DD') into lbl
      from assessments where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'البحث مش موجود أو متحذوف قبل كده'; end if;
    update assessments set deleted_at = ts where id = p_id;

  elsif p_entity = 'category' then
    select 'تصنيف — ' || name into lbl from categories where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'التصنيف مش موجود أو متحذوف قبل كده'; end if;
    if exists (select 1 from family_categories fc join families f on f.id = fc.family_id
                where fc.category_id = p_id and f.deleted_at is null) then
      raise exception 'فيه حالات متصنّفة بيه — غيّر تصنيفها الأول';
    end if;
    update categories set deleted_at = ts where id = p_id;

  elsif p_entity = 'area' then
    select 'منطقة — ' || name into lbl from areas where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المنطقة مش موجودة أو متحذوفة قبل كده'; end if;
    if exists (select 1 from families where area_id = p_id and deleted_at is null) then
      raise exception 'فيه حالات في المنطقة دي — انقلها الأول';
    end if;
    if exists (select 1 from areas where parent_id = p_id and deleted_at is null) then
      raise exception 'فيه مناطق فرعية تحتها — احذفها الأول';
    end if;
    update areas set deleted_at = ts where id = p_id;

  else
    raise exception 'نوع سجل مش معروف: %', p_entity;
  end if;

  insert into deletions (entity, row_id, label, note, deleted_by, deleted_at)
  values (p_entity, p_id, lbl, btrim(p_note), auth.uid(), ts);
end $$;

create or replace function restore_record(p_entity text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d deletions;
begin
  if not has_role('admin') then raise exception 'الاسترجاع للمدير بس'; end if;

  select * into d from deletions
   where entity = p_entity and row_id = p_id and restored_at is null
   order by deleted_at desc limit 1;
  if d.id is null then raise exception 'السجل ده مش في المحذوفات'; end if;

  if p_entity = 'family' then
    begin
      perform restore_family(p_id);
    exception when unique_violation then
      raise exception 'فيه حالة تانية اتسجلت بنفس الرقم القومي — راجعها الأول';
    end;

  elsif p_entity = 'document' then
    update documents set deleted_at = null where id = p_id;

  elsif p_entity = 'donor' then
    update donors set deleted_at = null where id = p_id;
    update pledges set deleted_at = null, status = 'active'
     where donor_id = p_id and deleted_at = d.deleted_at;

  elsif p_entity = 'member' then
    begin
      update profiles set deleted_at = null, is_active = true where id = p_id;
    exception when unique_violation then
      raise exception 'فيه عضو تاني بنفس اسم المستخدم — غيّره الأول';
    end;

  elsif p_entity = 'volunteer' then
    update volunteers set deleted_at = null where id = p_id;

  elsif p_entity = 'task' then
    update tasks set deleted_at = null where id = p_id;

  elsif p_entity = 'assessment' then
    update assessments set deleted_at = null where id = p_id;

  elsif p_entity = 'category' then
    update categories set deleted_at = null where id = p_id;

  elsif p_entity = 'area' then
    update areas set deleted_at = null where id = p_id;

  else
    raise exception 'نوع سجل مش معروف: %', p_entity;
  end if;

  update deletions set restored_at = now(), restored_by = auth.uid() where id = d.id;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

-- ------------------------------------------------------------
-- cat_write و ref_write كانوا "for all"، يعني بيشتغلوا على SELECT كمان.
-- والسياسات بتتجمع بـ OR، فالمدير كان لسه بيشوف التصنيف والمنطقة
-- المحذوفين من القاعدة نفسها — الواجهة بس هي اللي بتخفيهم.
-- بنحصر صلاحية الكتابة في أوامر الكتابة، والقراءة تفضل من سياسة واحدة.
-- ------------------------------------------------------------
drop policy if exists cat_write on categories;
create policy cat_insert on categories for insert to authenticated
  with check (has_role('admin'));
create policy cat_update on categories for update to authenticated
  using (has_role('admin')) with check (has_role('admin'));
create policy cat_delete on categories for delete to authenticated
  using (has_role('admin'));

drop policy if exists ref_write on areas;
create policy area_insert on areas for insert to authenticated
  with check (has_role('admin'));
create policy area_update on areas for update to authenticated
  using (has_role('admin')) with check (has_role('admin'));
create policy area_delete on areas for delete to authenticated
  using (has_role('admin'));
