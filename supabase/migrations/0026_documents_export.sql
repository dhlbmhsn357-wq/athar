-- ============================================================
-- 0026: تسجيل تنزيل المستندات المجمّع
-- التنزيل نفسه قراية بس (مابيعدّلش ولا بيحذف حاجة)، والصلاحيات
-- محكومة بسياسات documents و storage زي ما هي.
-- الدالة دي بتسجّل مين نزّل وإمتى وكام ملف، لأن المستندات فيها أرقام قومية.
-- ============================================================

create or replace function log_documents_export(p_scope text, p_families int, p_files int, p_failed int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'لازم تسجّل دخول'; end if;
  insert into audit_log (table_name, row_id, action, new, user_id)
  values ('documents', null, 'export',
          jsonb_build_object('scope', left(coalesce(p_scope, ''), 300),
                             'families', greatest(coalesce(p_families, 0), 0),
                             'files', greatest(coalesce(p_files, 0), 0),
                             'failed', greatest(coalesce(p_failed, 0), 0)),
          auth.uid());
end $$;

revoke execute on function log_documents_export(text, int, int, int) from public, anon;
grant execute on function log_documents_export(text, int, int, int) to authenticated;
