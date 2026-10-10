-- ============================================================
-- 0023: حجم الملف مع المستند
--
-- عشان نعرف المساحة المستخدمة من غير ما نسأل التخزين كل مرة،
-- وعشان الإعدادات تقدر تقول: عندك كذا ميجا من الـ ١ جيجا.
-- ============================================================
alter table documents add column if not exists size_bytes bigint;

create or replace function storage_usage()
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'files', (select count(*) from documents where deleted_at is null),
    'bytes', (select coalesce(sum(size_bytes), 0) from documents where deleted_at is null),
    'removed_bytes', (select coalesce(sum(size_bytes), 0) from documents where deleted_at is not null)
  );
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;
