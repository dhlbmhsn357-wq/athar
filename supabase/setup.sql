-- ============================================================
-- أثر — ملف التجهيز الكامل لقاعدة البيانات
-- الصقه كله في Supabase → SQL Editor → Run (مرة واحدة على مشروع جديد)
-- الملف ده متولّد من supabase/migrations و seed.sql — عدّل هناك وشغّل npm run db:bundle
-- ============================================================

-- >>>>>>>>>> supabase/migrations/0001_schema.sql
-- ============================================================
-- أثر — منصة إدارة الجمعية الخيرية
-- 0001: الجداول الأساسية (كل المراحل؛ المرحلة ١ تستخدم جزءًا منها)
-- ============================================================
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ---------- الأنواع ----------
create type app_role as enum (
  'admin', 'committee', 'supervisor', 'researcher',
  'distributor', 'donor_officer', 'treasurer', 'auditor'
);
create type family_status as enum (
  'new', 'researching', 'pending_approval', 'approved', 'suspended', 'closed', 'rejected'
);
create type housing_type as enum ('owned', 'rented', 'family', 'other');
create type task_type as enum (
  'research', 'follow_up', 'distribution', 'donor_follow_up', 'purchase', 'escort', 'general'
);
create type task_status as enum ('new', 'in_progress', 'done', 'cancelled');
create type priority as enum ('low', 'normal', 'high', 'critical');
create type approval_entity as enum ('family', 'aid_plan', 'urgent', 'disbursement');
create type request_status as enum ('open', 'approved', 'rejected', 'withdrawn');
create type vote_choice as enum ('approve', 'reject', 'clarify');
create type fund_kind as enum ('zakat', 'sadaqa', 'orphan', 'urgent', 'restricted');
create type money_type as enum ('zakat', 'sadaqa', 'orphan', 'restricted');
create type pay_method as enum ('cash', 'bank', 'wallet', 'instapay');
create type frequency as enum ('monthly', 'quarterly', 'yearly', 'once');
create type due_status as enum ('pending', 'paid', 'partial', 'late', 'waived');
create type aid_type as enum ('cash', 'in_kind', 'medicine', 'education', 'orphan_sponsorship');
create type delivery_status as enum ('pending', 'delivered', 'failed');

-- عمود موحّد لكل جدول
-- id, created_at, created_by, updated_at, deleted_at

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- المستخدمين ----------
create table areas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  parent_id uuid references areas(id),
  supervisor_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  username text unique,
  phone text,
  area_id uuid references areas(id),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table areas add constraint areas_supervisor_fk foreign key (supervisor_id) references profiles(id);

create table user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  role app_role not null,
  area_id uuid references areas(id),           -- null = كل المناطق
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  unique (user_id, role, area_id)
);

create table volunteers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references profiles(id) on delete cascade,
  skills text[] not null default '{}',
  has_car boolean not null default false,
  available_days smallint[] not null default '{}',  -- 0=السبت … 6=الجمعة
  notes text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  is_zakat_eligible boolean not null default true,
  sort smallint not null default 0,
  created_at timestamptz not null default now()
);

-- إعدادات عامة: النصاب، فترة السماح، إلخ
create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

-- ---------- الحالات ----------
create sequence family_code_seq start 1;

create table families (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('F-' || lpad(nextval('family_code_seq')::text, 5, '0')),
  head_name text not null,
  national_id text,
  phones text[] not null default '{}',
  address text,
  landmark text,
  lat double precision,
  lng double precision,
  area_id uuid references areas(id),
  members_count smallint not null default 1,
  monthly_income numeric(12,2) not null default 0,
  income_source text,
  housing housing_type,
  rent numeric(12,2) not null default 0,
  has_provider boolean not null default false,
  need_score smallint not null default 0 check (need_score between 0 and 100),
  status family_status not null default 'new',
  next_review_at date,
  notes text,
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index families_national_id_uq on families (national_id)
  where national_id is not null and deleted_at is null;
create index families_phones_gin on families using gin (phones);
create index families_area_idx on families (area_id);
create index families_status_idx on families (status);
create index families_name_trgm on families using gin (head_name gin_trgm_ops);

create table family_members (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  name text not null,
  relation text not null,
  birth_date date,
  is_orphan boolean not null default false,
  health_note text,           -- حساس
  education text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index family_members_family_idx on family_members (family_id);

create table family_categories (
  family_id uuid not null references families(id) on delete cascade,
  category_id uuid not null references categories(id),
  primary key (family_id, category_id)
);

create table assessments (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  researcher_id uuid not null references profiles(id),
  visit_date date not null default current_date,
  answers jsonb not null default '{}',
  recommendation text,
  score smallint,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index assessments_family_idx on assessments (family_id);

create table documents (
  id uuid primary key default gen_random_uuid(),
  owner_type text not null,           -- family | urgent | donation | disbursement | ...
  owner_id uuid not null,
  kind text not null,                 -- national_id | medical_report | death_certificate | receipt | ...
  storage_path text not null,
  is_sensitive boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  deleted_at timestamptz
);
create index documents_owner_idx on documents (owner_type, owner_id);

-- ---------- المالية (المرحلة ٢) ----------
create table funds (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind fund_kind not null,
  target_family_id uuid references families(id),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  deleted_at timestamptz
);

create table aid_plans (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  aid_type aid_type not null,
  amount numeric(12,2) not null default 0,
  item_id uuid,
  qty numeric(10,2),
  frequency frequency not null default 'monthly',
  fund_id uuid references funds(id),
  start_date date not null default current_date,
  end_date date,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table urgent_cases (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references families(id),
  title text not null,
  description text,
  needed_amount numeric(12,2) not null,
  deadline date,
  priority priority not null default 'high',
  status request_status not null default 'open',
  payee_name text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table donors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  type text not null default 'individual',
  is_anonymous boolean not null default false,
  preferred_channel text not null default 'whatsapp',
  status text not null default 'regular',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table pledges (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid not null references donors(id),
  amount numeric(12,2) not null,
  frequency frequency not null,
  due_day smallint check (due_day between 1 and 28),
  money_type money_type not null,
  fund_id uuid references funds(id),
  target_family_id uuid references families(id),
  target_urgent_id uuid references urgent_cases(id),
  start_date date not null default current_date,
  end_date date,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table pledge_dues (
  id uuid primary key default gen_random_uuid(),
  pledge_id uuid not null references pledges(id),
  period text not null,                -- 2026-10
  due_date date not null,
  expected_amount numeric(12,2) not null,
  paid_amount numeric(12,2) not null default 0,
  status due_status not null default 'pending',
  unique (pledge_id, period)
);

create table donations (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid references donors(id),
  amount numeric(12,2) not null check (amount > 0),
  method pay_method not null,
  received_at timestamptz not null default now(),
  received_by uuid references profiles(id),
  fund_id uuid not null references funds(id),
  receipt_no bigserial,
  proof_path text,
  cancelled_reason text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table donation_allocations (
  id uuid primary key default gen_random_uuid(),
  donation_id uuid not null references donations(id),
  due_id uuid not null references pledge_dues(id),
  amount numeric(12,2) not null check (amount > 0)
);

create table disbursements (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references funds(id),
  amount numeric(12,2) not null check (amount > 0),
  kind text not null,                  -- monthly_aid | urgent | admin
  family_id uuid references families(id),
  urgent_id uuid references urgent_cases(id),
  cycle_id uuid,
  payee_name text,
  requested_by uuid references profiles(id),
  paid_by uuid references profiles(id),
  paid_at timestamptz,
  proof_path text,
  cancelled_reason text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

-- ---------- التوزيع (المرحلة ٣) ----------
create table distribution_cycles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  period text not null unique,
  status text not null default 'draft',  -- draft | active | closed
  opened_by uuid references profiles(id),
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table disbursements add constraint disb_cycle_fk foreign key (cycle_id) references distribution_cycles(id);

create table items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  unit text not null default 'قطعة',
  est_value numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);
alter table aid_plans add constraint aid_item_fk foreign key (item_id) references items(id);

create table stock_moves (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items(id),
  qty numeric(10,2) not null,
  direction text not null check (direction in ('in', 'out')),
  ref_type text,
  ref_id uuid,
  expires_on date,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id)
);

create table distribution_items (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references distribution_cycles(id),
  family_id uuid not null references families(id),
  aid_plan_id uuid references aid_plans(id),
  amount numeric(12,2) not null default 0,
  item_id uuid references items(id),
  qty numeric(10,2),
  assignee_id uuid references profiles(id),
  status delivery_status not null default 'pending',
  fail_reason text,
  delivered_at timestamptz,
  lat double precision,
  lng double precision,
  note text,
  proof_path text,                      -- اختياري
  unique (cycle_id, aid_plan_id)
);

create table custody (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references distribution_cycles(id),
  volunteer_id uuid not null references profiles(id),
  given_amount numeric(12,2) not null default 0,
  returned_amount numeric(12,2) not null default 0,
  settled_at timestamptz
);

-- ---------- المهام ----------
create table tasks (
  id uuid primary key default gen_random_uuid(),
  type task_type not null default 'general',
  title text not null,
  details text,
  assignee_id uuid references profiles(id),
  assigned_by uuid references profiles(id),
  due_at date,
  priority priority not null default 'normal',
  status task_status not null default 'new',
  family_id uuid references families(id),
  donor_id uuid references donors(id),
  done_note text,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index tasks_assignee_idx on tasks (assignee_id, status);

-- ---------- اللجنة والاعتمادات ----------
create table approval_requests (
  id uuid primary key default gen_random_uuid(),
  entity_type approval_entity not null,
  entity_id uuid not null,
  title text not null,
  summary text,
  amount numeric(12,2),
  is_urgent boolean not null default false,
  required_votes smallint not null,
  status request_status not null default 'open',
  decided_at timestamptz,
  opened_by uuid references profiles(id),
  created_at timestamptz not null default now()
);
create index approval_requests_open_idx on approval_requests (status, created_at desc);
create unique index approval_requests_one_open on approval_requests (entity_type, entity_id)
  where status = 'open';

create table approvals (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references approval_requests(id) on delete cascade,
  member_id uuid not null references profiles(id),
  vote vote_choice not null,
  note text,
  voted_at timestamptz not null default now(),
  unique (request_id, member_id)
);

-- ---------- الاستيراد ----------
create table import_batches (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  uploaded_by uuid references profiles(id),
  rows_total int not null default 0,
  rows_imported int not null default 0,
  rows_duplicate int not null default 0,
  rows_invalid int not null default 0,
  status text not null default 'done',
  created_at timestamptz not null default now()
);
alter table families add constraint families_import_fk foreign key (import_batch_id) references import_batches(id);

-- ---------- النظام ----------
create table audit_log (
  id bigserial primary key,
  table_name text not null,
  row_id uuid,
  action text not null,
  old jsonb,
  new jsonb,
  user_id uuid,
  at timestamptz not null default now()
);
create index audit_row_idx on audit_log (table_name, row_id);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

-- updated_at triggers
do $$ declare t text; begin
  foreach t in array array['areas','profiles','volunteers','families','family_members','assessments',
                           'aid_plans','urgent_cases','donors','pledges','tasks'] loop
    execute format('create trigger %I_updated before update on %I for each row execute function set_updated_at()', t, t);
  end loop;
end $$;

-- أرصدة الصناديق محسوبة (لا تُخزَّن)
create view fund_balances as
select f.id, f.name, f.kind,
  coalesce((select sum(amount) from donations d where d.fund_id = f.id and d.cancelled_reason is null), 0)
  - coalesce((select sum(amount) from disbursements x where x.fund_id = f.id and x.cancelled_reason is null), 0)
  as balance
from funds f where f.deleted_at is null;


-- >>>>>>>>>> supabase/migrations/0002_security.sql
-- ============================================================
-- 0002: الصلاحيات (RLS) + سجل التدقيق + منطق اللجنة + كشف التكرار
-- القاعدة: الصلاحية تتفرض هنا في قاعدة البيانات، مش في الواجهة بس.
-- ============================================================

-- ---------- دوال مساعدة ----------
-- الحساب الموقوف (is_active = false) بيفقد كل صلاحياته فورًا
create or replace function has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = r and p.is_active);
$$;

create or replace function has_any_role(rs app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = any(rs) and p.is_active);
$$;

-- كل المناطق تحت منطقة (شجرة البلد ← الحي ← الشارع)
create or replace function area_subtree(root uuid) returns setof uuid
language sql stable as $$
  with recursive t as (
    select id from areas where id = root
    union all select a.id from areas a join t on a.parent_id = t.id
  ) select id from t;
$$;

-- المناطق اللي المشرف مسؤول عنها (بكل فروعها)
create or replace function my_supervised_areas() returns setof uuid
language sql stable security definer set search_path = public as $$
  select area_subtree(ur.area_id) from user_roles ur
  where ur.user_id = auth.uid() and ur.role = 'supervisor' and ur.area_id is not null
  union
  select id from areas where exists (
    select 1 from user_roles where user_id = auth.uid() and role = 'supervisor' and area_id is null);
$$;

create or replace function can_see_family(fid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    has_any_role(array['admin','committee','auditor']::app_role[])
    or exists (select 1 from families f where f.id = fid and f.area_id in (select my_supervised_areas()))
    or exists (select 1 from families f where f.id = fid and f.created_by = auth.uid())
    or exists (select 1 from tasks t where t.family_id = fid and t.assignee_id = auth.uid() and t.deleted_at is null)
    or exists (select 1 from assessments a where a.family_id = fid and a.researcher_id = auth.uid());
$$;

create or replace function can_edit_family(fid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    has_role('admin')
    or exists (select 1 from families f where f.id = fid and f.area_id in (select my_supervised_areas()))
    or (has_role('researcher') and can_see_family(fid)
        and exists (select 1 from families f where f.id = fid and f.status in ('new','researching')));
$$;

-- ---------- تفعيل RLS على كل الجداول ----------
do $$ declare t text; begin
  foreach t in array array['areas','profiles','user_roles','volunteers','categories','settings',
    'families','family_members','family_categories','assessments','documents',
    'funds','aid_plans','urgent_cases','donors','pledges','pledge_dues','donations',
    'donation_allocations','disbursements','distribution_cycles','items','stock_moves',
    'distribution_items','custody','tasks','approval_requests','approvals','import_batches',
    'audit_log','notifications'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- ---------- الإعدادات والمرجعيات ----------
create policy ref_read on areas for select to authenticated using (deleted_at is null);
create policy ref_write on areas for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy cat_read on categories for select to authenticated using (true);
create policy cat_write on categories for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy set_read on settings for select to authenticated using (true);
create policy set_write on settings for all to authenticated using (has_role('admin')) with check (has_role('admin'));

-- ---------- المستخدمين ----------
create policy prof_read on profiles for select to authenticated using (true);
create policy prof_self on profiles for update to authenticated using (id = auth.uid() or has_role('admin'));
create policy prof_admin on profiles for insert to authenticated with check (has_role('admin'));
create policy roles_read on user_roles for select to authenticated
  using (user_id = auth.uid() or has_any_role(array['admin','supervisor']::app_role[]));
create policy roles_write on user_roles for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy vol_read on volunteers for select to authenticated
  using (has_any_role(array['admin','supervisor','committee','auditor']::app_role[]) or profile_id = auth.uid());
create policy vol_write on volunteers for all to authenticated
  using (has_any_role(array['admin','supervisor']::app_role[]))
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- الحالات ----------
create policy fam_read on families for select to authenticated using (deleted_at is null and can_see_family(id));
create policy fam_insert on families for insert to authenticated
  with check (has_any_role(array['admin','supervisor','researcher']::app_role[]));
create policy fam_update on families for update to authenticated using (can_edit_family(id));

create policy mem_read on family_members for select to authenticated using (can_see_family(family_id));
create policy mem_write on family_members for all to authenticated
  using (can_edit_family(family_id)) with check (can_edit_family(family_id));
create policy fc_read on family_categories for select to authenticated using (can_see_family(family_id));
create policy fc_write on family_categories for all to authenticated
  using (can_edit_family(family_id)) with check (can_edit_family(family_id));

create policy ass_read on assessments for select to authenticated using (can_see_family(family_id));
create policy ass_insert on assessments for insert to authenticated
  with check (researcher_id = auth.uid() and can_see_family(family_id));
create policy ass_update on assessments for update to authenticated
  using (researcher_id = auth.uid() or has_role('admin'));

-- المستندات الحساسة: المدير واللجنة والباحث المسؤول بس
create policy doc_read on documents for select to authenticated using (
  deleted_at is null and (
    (owner_type = 'family' and can_see_family(owner_id)
      and (not is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
    or (owner_type <> 'family' and has_any_role(array['admin','treasurer','auditor','committee']::app_role[]))
  ));
create policy doc_insert on documents for insert to authenticated with check (created_by = auth.uid());

-- ---------- المهام ----------
create policy task_read on tasks for select to authenticated using (
  deleted_at is null and (assignee_id = auth.uid() or assigned_by = auth.uid()
    or has_any_role(array['admin','supervisor','auditor']::app_role[])));
create policy task_insert on tasks for insert to authenticated
  with check (has_any_role(array['admin','supervisor']::app_role[]));
create policy task_update on tasks for update to authenticated
  using (assignee_id = auth.uid() or has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- اللجنة ----------
create policy req_read on approval_requests for select to authenticated
  using (has_any_role(array['admin','committee','auditor','supervisor']::app_role[]));
create policy vote_read on approvals for select to authenticated
  using (has_any_role(array['admin','committee','auditor']::app_role[]));
create policy vote_cast on approvals for insert to authenticated with check (
  member_id = auth.uid() and has_role('committee')
  and exists (select 1 from approval_requests r where r.id = request_id and r.status = 'open'));
create policy vote_change on approvals for update to authenticated using (
  member_id = auth.uid()
  and exists (select 1 from approval_requests r where r.id = request_id and r.status = 'open'));

-- ---------- الاستيراد ----------
create policy imp_all on import_batches for all to authenticated
  using (has_any_role(array['admin','supervisor']::app_role[]))
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- المالية (المرحلة ٢) — الباحث والموزع ما يشوفوش المتبرعين ----------
create policy don_read on donors for select to authenticated
  using (has_any_role(array['admin','donor_officer','treasurer','auditor']::app_role[]));
create policy don_write on donors for all to authenticated
  using (has_any_role(array['admin','donor_officer']::app_role[]))
  with check (has_any_role(array['admin','donor_officer']::app_role[]));
create policy pl_read on pledges for select to authenticated
  using (has_any_role(array['admin','donor_officer','treasurer','auditor']::app_role[]));
create policy pl_write on pledges for all to authenticated
  using (has_any_role(array['admin','donor_officer']::app_role[]))
  with check (has_any_role(array['admin','donor_officer']::app_role[]));
create policy due_read on pledge_dues for select to authenticated
  using (has_any_role(array['admin','donor_officer','treasurer','auditor']::app_role[]));
create policy money_read on donations for select to authenticated
  using (has_any_role(array['admin','treasurer','donor_officer','auditor']::app_role[]));
create policy money_insert on donations for insert to authenticated
  with check (has_any_role(array['admin','treasurer']::app_role[]));
create policy alloc_read on donation_allocations for select to authenticated
  using (has_any_role(array['admin','treasurer','donor_officer','auditor']::app_role[]));
-- كل صرف ظاهر للجنة
create policy disb_read on disbursements for select to authenticated
  using (has_any_role(array['admin','treasurer','committee','auditor']::app_role[]));
create policy disb_insert on disbursements for insert to authenticated
  with check (has_any_role(array['admin','treasurer']::app_role[]));
create policy fund_read on funds for select to authenticated
  using (has_any_role(array['admin','treasurer','committee','auditor','donor_officer']::app_role[]));
create policy fund_write on funds for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy aid_read on aid_plans for select to authenticated using (can_see_family(family_id));
create policy aid_write on aid_plans for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy urg_read on urgent_cases for select to authenticated
  using (has_any_role(array['admin','committee','supervisor','auditor','treasurer']::app_role[]));
create policy urg_write on urgent_cases for all to authenticated
  using (has_any_role(array['admin','supervisor']::app_role[]))
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- التوزيع (المرحلة ٣) ----------
create policy cyc_read on distribution_cycles for select to authenticated using (true);
create policy cyc_write on distribution_cycles for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy di_read on distribution_items for select to authenticated using (
  assignee_id = auth.uid() or has_any_role(array['admin','supervisor','committee','auditor']::app_role[]));
create policy di_update on distribution_items for update to authenticated using (
  assignee_id = auth.uid() or has_any_role(array['admin','supervisor']::app_role[]));
create policy item_read on items for select to authenticated using (true);
create policy item_write on items for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy stock_read on stock_moves for select to authenticated
  using (has_any_role(array['admin','treasurer','supervisor','auditor']::app_role[]));
create policy custody_read on custody for select to authenticated using (
  volunteer_id = auth.uid() or has_any_role(array['admin','treasurer','auditor']::app_role[]));

-- ---------- النظام ----------
create policy audit_read on audit_log for select to authenticated
  using (has_any_role(array['admin','auditor']::app_role[]));
create policy notif_own on notifications for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============================================================
-- سجل التدقيق: مين عدّل إيه وإمتى والقيمة القديمة
-- ============================================================
create or replace function audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (table_name, row_id, action, old, new, user_id)
  values (tg_table_name,
          coalesce((case when tg_op = 'DELETE' then old.id else new.id end), null),
          lower(tg_op),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
          auth.uid());
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  -- جداول فيها عمود id (family_categories و settings مالهمش id فبيتسجلوا من خلال الجداول الأم)
  foreach t in array array['families','family_members','aid_plans','urgent_cases',
    'donations','donation_allocations','disbursements','pledges','distribution_items','custody',
    'approval_requests','approvals','user_roles','stock_moves'] loop
    execute format('create trigger %I_audit after insert or update or delete on %I
                    for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

-- لا حذف نهائي للسجلات المالية والتوزيع: الإلغاء بسبب
create or replace function forbid_delete() returns trigger language plpgsql as $$
begin raise exception 'الحذف النهائي غير مسموح لهذا السجل — استخدم الإلغاء مع ذكر السبب'; end $$;
do $$ declare t text; begin
  foreach t in array array['donations','donation_allocations','disbursements','distribution_items','custody',
                           'approvals','approval_requests','audit_log'] loop
    execute format('create trigger %I_no_delete before delete on %I for each row execute function forbid_delete()', t, t);
  end loop;
end $$;

-- ============================================================
-- اللجنة: النصاب والتصويت
-- settings.quorum = {"mode":"count"|"percent","normal":3,"urgent":2}
-- ============================================================
create or replace function required_votes(p_urgent boolean) returns smallint
language plpgsql stable security definer set search_path = public as $$
declare q jsonb; members int; v numeric;
begin
  select value into q from settings where key = 'quorum';
  q := coalesce(q, '{"mode":"count","normal":3,"urgent":2}'::jsonb);
  v := (q ->> case when p_urgent then 'urgent' else 'normal' end)::numeric;
  if q ->> 'mode' = 'percent' then
    select count(distinct user_id) into members from user_roles where role = 'committee';
    return greatest(1, ceil(members * v / 100.0))::smallint;
  end if;
  return greatest(1, v)::smallint;
end $$;

-- رفع حالة للجنة
create or replace function submit_family_for_approval(p_family uuid, p_summary text default null, p_urgent boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; fam families;
begin
  if not can_edit_family(p_family) then raise exception 'ليس لديك صلاحية على هذه الحالة'; end if;
  select * into fam from families where id = p_family;
  update families set status = 'pending_approval' where id = p_family;
  insert into approval_requests (entity_type, entity_id, title, summary, is_urgent, required_votes, opened_by)
  values ('family', p_family, 'اعتماد حالة: ' || fam.head_name, p_summary, p_urgent, required_votes(p_urgent), auth.uid())
  returning id into rid;
  return rid;
end $$;

-- بعد كل صوت: هل اكتمل النصاب؟
create or replace function resolve_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare r approval_requests; yes int; no int;
begin
  select * into r from approval_requests where id = new.request_id for update;
  if r.status <> 'open' then return new; end if;
  select count(*) filter (where vote = 'approve'), count(*) filter (where vote = 'reject')
    into yes, no from approvals where request_id = r.id;

  if yes >= r.required_votes then
    update approval_requests set status = 'approved', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'approved', next_review_at = current_date + interval '6 months'
      where id = r.entity_id;
    end if;
  elsif no >= r.required_votes then
    update approval_requests set status = 'rejected', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'rejected' where id = r.entity_id;
    end if;
  end if;
  return new;
end $$;
create trigger approvals_resolve after insert or update on approvals
  for each row execute function resolve_request();

-- ============================================================
-- كشف التكرار (بالرقم القومي أو أي تليفون)
-- ============================================================
create or replace function find_family_duplicates(p_national_id text, p_phones text[], p_exclude uuid default null)
returns table (id uuid, code text, head_name text, match text)
language sql stable security definer set search_path = public as $$
  select f.id, f.code, f.head_name,
    case when p_national_id is not null and f.national_id = p_national_id then 'national_id' else 'phone' end
  from families f
  where f.deleted_at is null and (p_exclude is null or f.id <> p_exclude)
    and ((p_national_id is not null and p_national_id <> '' and f.national_id = p_national_id)
         or (coalesce(array_length(p_phones, 1), 0) > 0 and f.phones && p_phones))
  limit 10;
$$;

-- ============================================================
-- الحسابات: الدخول باسم مستخدم، وأول واحد يسجّل يبقى المدير
-- اسم المستخدم بيتحول لإيميل داخلي <username>@athar.local (Supabase محتاج إيميل)
-- ============================================================
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- قفل عشان لو اتنين سجلوا في نفس اللحظة، واحد بس يبقى مدير
  perform pg_advisory_xact_lock(4242);
  insert into profiles (id, full_name, phone, username)
  values (new.id,
          coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
          new.raw_user_meta_data ->> 'phone',
          coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  if not exists (select 1 from user_roles where role = 'admin') then
    insert into user_roles (user_id, role) values (new.id, 'admin');
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- شاشة البداية: هل محتاجين نعمل حساب المدير؟ (متاحة قبل الدخول)
create or replace function needs_setup() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from user_roles where role = 'admin');
$$;
grant execute on function needs_setup() to anon, authenticated;

-- المدير يغيّر كلمة سر عضو
create or replace function admin_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not has_role('admin') then raise exception 'تغيير كلمة السر للمدير فقط'; end if;
  if length(p_password) < 6 then raise exception 'كلمة السر لازم تكون ٦ حروف أو أرقام على الأقل'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
                        updated_at = now()
   where id = p_user;
end $$;

-- ============================================================
-- التخزين: bucket خاص للمستندات (روابط مؤقتة فقط)
-- ============================================================
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
  on conflict (id) do nothing;
create policy docs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents');
create policy docs_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and has_any_role(array['admin','committee','researcher','supervisor']::app_role[]));


-- >>>>>>>>>> supabase/migrations/0003_rpc.sql
-- ============================================================
-- 0003: دوال تستدعيها الواجهة
-- ============================================================

-- عدد أعضاء اللجنة (للنصاب بالنسبة)
create or replace function committee_size() returns int
language sql stable security definer set search_path = public as $$
  select count(distinct user_id)::int from user_roles where role = 'committee';
$$;

-- لوحة التحكم في استدعاء واحد. security invoker: الـ RLS بتطبق، فكل واحد يشوف أرقام اللي يخصه.
create or replace function dashboard_stats() returns json
language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'families_total', (select count(*) from families where deleted_at is null),
    'by_status', (select coalesce(json_object_agg(status, n), '{}') from
                   (select status, count(*) n from families where deleted_at is null group by status) s),
    'by_category', (select coalesce(json_agg(json_build_object('name', c.name, 'count', x.n) order by x.n desc), '[]')
                    from (select fc.category_id, count(*) n from family_categories fc
                          join families f on f.id = fc.family_id
                          where f.status = 'approved' and f.deleted_at is null group by 1) x
                    join categories c on c.id = x.category_id),
    'by_area', (select coalesce(json_agg(json_build_object('name', a.name, 'count', x.n) order by x.n desc), '[]')
                from (select area_id, count(*) n from families
                      where status = 'approved' and deleted_at is null and area_id is not null group by 1) x
                join areas a on a.id = x.area_id),
    'open_requests', (select count(*) from approval_requests where status = 'open'),
    'my_pending_votes', (case when has_role('committee') then
        (select count(*) from approval_requests r where r.status = 'open'
          and not exists (select 1 from approvals v where v.request_id = r.id and v.member_id = auth.uid()))
      else 0 end),
    'tasks_overdue', (select count(*) from tasks where deleted_at is null
                      and status in ('new','in_progress') and due_at < current_date),
    'my_open_tasks', (select count(*) from tasks where deleted_at is null
                      and assignee_id = auth.uid() and status in ('new','in_progress')),
    'reviews_due', (select count(*) from families where deleted_at is null
                    and status = 'approved' and next_review_at <= current_date)
  );
$$;

-- بعد البحث الاجتماعي: الحالة تبقى "قيد البحث" ومهام البحث المسندة للباحث تتقفل
create or replace function after_assessment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update families set status = 'researching' where id = new.family_id and status = 'new';
  update tasks set status = 'done', done_at = now(), done_note = coalesce(done_note, 'تم البحث')
   where family_id = new.family_id and type = 'research' and assignee_id = new.researcher_id
     and status in ('new','in_progress');
  return new;
end $$;
create trigger assessments_after after insert on assessments
  for each row execute function after_assessment();


-- >>>>>>>>>> supabase/seed.sql
-- ============================================================
-- بيانات أولية: التصنيفات، المناطق، الإعدادات، الصناديق
-- مفيش حاجة تانية تعملها: أول واحد يسجّل من شاشة البداية في الموقع بيبقى المدير تلقائيًا.
-- ============================================================

insert into categories (code, name, is_zakat_eligible, sort) values
  ('cancer',     'مريض سرطان',            true, 1),
  ('chronic',    'مرض مزمن',              true, 2),
  ('widow',      'أرملة',                 true, 3),
  ('orphans',    'أيتام',                 true, 4),
  ('divorced',   'مطلقة تعول',            true, 5),
  ('elderly',    'كبير سن بلا عائل',      true, 6),
  ('disability', 'ذوي إعاقة',             true, 7),
  ('debtor',     'غارم',                  true, 8),
  ('student',    'طالب علم',              true, 9),
  ('poor',       'أسرة فقيرة',            true, 10)
on conflict (code) do nothing;

-- شجرة المناطق: عدّل الأسماء حسب البلد
with town as (
  insert into areas (name) values ('البلد') returning id
)
insert into areas (name, parent_id)
select n, town.id from town, unnest(array['الحي الشرقي','الحي الغربي','الحي القبلي','الحي البحري','العزبة']) n;

insert into settings (key, value) values
  ('quorum',           '{"mode":"count","normal":3,"urgent":2}'),
  ('review_months',    '6'),
  ('grace_days',       '7'),
  ('need_score_weights', '{"income":35,"illness":25,"housing":15,"provider":15,"orphans":10}')
on conflict (key) do nothing;

insert into funds (name, kind) values
  ('صندوق الزكاة', 'zakat'),
  ('الصدقات العامة', 'sadaqa'),
  ('كفالة الأيتام', 'orphan'),
  ('الحالات العاجلة', 'urgent');
