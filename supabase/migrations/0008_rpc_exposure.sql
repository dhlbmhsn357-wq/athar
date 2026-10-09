-- ============================================================
-- 0008: قفل الدوال في وش الزائر المجهول
--
-- Postgres بيدّي EXECUTE على أي دالة جديدة لـ PUBLIC تلقائيًا، وPostgREST
-- بيعرض أي دالة في public كـ endpoint. يعني كل دوالنا كانت قابلة للنداء
-- بالمفتاح العلني اللي موجود في ملف الجافاسكريبت المنشور.
--
-- الدوال اللي بتعدّل كانت محمية جوّاها (بتتحقق من الدور وترمي استثناء)،
-- لكن find_family_duplicates لأ: هي security definer عشان تتخطّى الـ RLS
-- (الباحث لازم يتحذّر من تكرار في حالة مش شايفها)، ومكانش فيها تحقق من
-- اللي بيناديها. يعني كان ينفع حد يجرب أرقام قومية أو تليفونات ويرجعله
-- اسم المستفيد وكود حالته. اتكشفت في فحص حي على الإنتاج قبل إدخال أي بيانات.
-- ============================================================

-- 1) كشف التكرار لمَن يسجّل الحالات بس
create or replace function find_family_duplicates(p_national_id text, p_phones text[], p_exclude uuid default null)
returns table (id uuid, code text, head_name text, match text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','supervisor','researcher']::app_role[]) then
    raise exception 'كشف التكرار لمن يسجّل الحالات فقط';
  end if;
  return query
    select f.id, f.code, f.head_name,
      case when p_national_id is not null and f.national_id = p_national_id then 'national_id' else 'phone' end
    from families f
    where f.deleted_at is null and (p_exclude is null or f.id <> p_exclude)
      and ((p_national_id is not null and p_national_id <> '' and f.national_id = p_national_id)
           or (coalesce(array_length(p_phones, 1), 0) > 0 and f.phones && p_phones))
    limit 10;
end $$;

-- 2) والعلاج الجذري: الزائر المجهول ما ينداش غير الدالة الوحيدة اللي محتاجها
--    قبل الدخول (شاشة "هل محتاجين نعمل حساب المدير؟").
--    لازم نشيل من PUBLIC كمان، مش من anon بس — anon بيورث صلاحيات PUBLIC.
revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

-- وأي دالة تتعمل بعدين ما تبقاش مكشوفة تلقائيًا
alter default privileges in schema public revoke execute on functions from public;
