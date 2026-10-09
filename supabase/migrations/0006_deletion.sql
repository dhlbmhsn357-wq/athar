-- ============================================================
-- 0006: حذف الحالات والمستندات
-- عمود deleted_at كان موجود في كل الجداول ومحدش بيكتب فيه، فالحالة اللي
-- اتسجلت بالغلط كانت بتفضل في الكشوف للأبد، والصورة الغلط مفيش إزالة لها.
-- الحذف هنا "ناعم": السطر بيفضل في القاعدة وفي سجل التدقيق، بس بيختفي
-- من كل الشاشات. ومفيش حذف من غير سبب مكتوب.
-- ============================================================

-- الرقم القومي بيتحرر بعد الحذف (الفهرس الفريد شرطه deleted_at is null)،
-- فينفع تسجّل الأسرة من جديد صح.
create or replace function delete_family(p_family uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare fam families;
begin
  if not has_role('admin') then raise exception 'حذف الحالة للمدير بس'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الحذف'; end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة أو متحذوفة قبل كده'; end if;
  if exists (select 1 from approval_requests
              where entity_type = 'family' and entity_id = p_family and status = 'open') then
    raise exception 'الحالة مرفوعة للجنة — اسحب الطلب الأول';
  end if;

  perform set_config('athar.flow', 'on', true);
  update families set deleted_at = now(), status_note = 'اتحذفت: ' || btrim(p_note)
   where id = p_family;
  perform set_config('athar.flow', 'off', true);
end $$;

-- التراجع: البيانات كلها لسه موجودة، بس مفيش شاشة بتعرض المحذوف.
-- المدير بيرجّع حالة من SQL Editor: select restore_family('<id>');
create or replace function restore_family(p_family uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'استرجاع الحالة للمدير بس'; end if;
  perform set_config('athar.flow', 'on', true);
  update families set deleted_at = null, status_note = 'اترجّعت بعد الحذف'
   where id = p_family and deleted_at is not null;
  perform set_config('athar.flow', 'off', true);
end $$;

-- المستند: نفس الفكرة. سياسة docs_read على التخزين بتطلب سطر مستند
-- غير محذوف، فالملف نفسه مابقاش يتقرا من الرابط بعد الإزالة.
create or replace function remove_document(p_doc uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare doc documents;
begin
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الإزالة'; end if;
  select * into doc from documents where id = p_doc and deleted_at is null;
  if doc.id is null then raise exception 'المستند مش موجود'; end if;
  if not (has_role('admin')
          or (doc.owner_type = 'family' and can_edit_family(doc.owner_id))) then
    raise exception 'مش من صلاحيتك تشيل المستند ده';
  end if;
  update documents set deleted_at = now() where id = p_doc;
end $$;

-- الحالة المحذوفة مايشوفهاش حد حتى لو معاه اللينك المباشر
create or replace function can_see_family(fid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from families f where f.id = fid and f.deleted_at is null)
  and (
    has_any_role(array['admin','committee','auditor']::app_role[])
    or exists (select 1 from families f where f.id = fid and f.area_id in (select my_supervised_areas()))
    or exists (select 1 from families f where f.id = fid and f.created_by = auth.uid())
    or exists (select 1 from tasks t where t.family_id = fid and t.assignee_id = auth.uid() and t.deleted_at is null)
    or exists (select 1 from assessments a where a.family_id = fid and a.researcher_id = auth.uid())
  );
$$;
