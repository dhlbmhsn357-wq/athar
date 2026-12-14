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


-- >>>>>>>>>> supabase/migrations/0004_hardening.sql
-- ============================================================
-- 0004: تحصين — نتيجة الفحص الشامل (AUDIT.md)
-- الملف ده آمن تشغيله على قاعدة موجودة أو جديدة (كله drop if exists / or replace).
-- ============================================================

-- ---------- دالة مساعدة: هل المستخدم عضو فعلي في الجمعية؟ ----------
-- (عنده دور واحد على الأقل وحسابه نشط) — بتستخدم لمنع حساب من غير أدوار
-- من قراءة أسماء وتليفونات الفريق. [S4]
create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and p.is_active);
$$;

-- ============================================================
-- S1: الحساب الموقوف كان يقدر يرجّع نفسه نشط
-- سياسة prof_self كانت بتسمح بتعديل أي عمود في سطر المستخدم نفسه،
-- ومن بينهم is_active — فالإيقاف كان بيتلف بطلب واحد على REST API.
-- ============================================================
create or replace function profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- المدير، أو شغل داخلي/service_role (auth.uid() فاضية)، ماشي
  if auth.uid() is null or has_role('admin') then return new; end if;
  if new.id is distinct from old.id
     or new.username is distinct from old.username
     or new.is_active is distinct from old.is_active
     or new.area_id is distinct from old.area_id
     or new.deleted_at is distinct from old.deleted_at then
    raise exception 'تعديل حالة الحساب أو اسم المستخدم للمدير بس';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard on profiles;
create trigger profiles_guard before update on profiles
  for each row execute function profiles_guard();

-- ولمنع سطر من غير أدوار من قراءة بيانات الفريق [S4]
drop policy if exists prof_read on profiles;
create policy prof_read on profiles for select to authenticated
  using (id = auth.uid() or is_member());

-- ============================================================
-- S3: حلقة في شجرة المناطق كانت تعلّق كل استعلام على الحالات
-- area_subtree بتتنادى من can_see_family، وشاشة الإعدادات كانت
-- بتسمح تخلي منطقة تابعة لفرع من فروعها.
-- ============================================================
-- سقف عمق: لو فيه حلقة قديمة في البيانات، الاستعلام يرجع مش يعلّق
create or replace function area_subtree(root uuid) returns setof uuid
language sql stable as $$
  with recursive t as (
    select id, 1 as depth from areas where id = root
    union all
    select a.id, t.depth + 1 from areas a join t on a.parent_id = t.id where t.depth < 50
  ) select distinct id from t;
$$;

create or replace function areas_no_cycle() returns trigger
language plpgsql set search_path = public as $$
declare p uuid; depth int := 0;
begin
  if new.parent_id is null then return new; end if;
  if new.parent_id = new.id then raise exception 'المنطقة ماتقدرش تكون تابعة لنفسها'; end if;
  p := new.parent_id;
  while p is not null loop
    depth := depth + 1;
    if p = new.id then raise exception 'مش ممكن تخلي المنطقة تابعة لفرع من فروعها'; end if;
    if depth > 50 then raise exception 'شجرة المناطق عميقة أوي أو فيها حلقة'; end if;
    select parent_id into p from areas where id = p;
  end loop;
  return new;
end $$;
drop trigger if exists areas_no_cycle on areas;
create trigger areas_no_cycle before insert or update on areas
  for each row execute function areas_no_cycle();

-- ============================================================
-- C7 + S2: درجة الاحتياج بتتحسب في القاعدة، مش في المتصفح
-- نفس أوزان src/lib/needScore.ts بالحرف (فيه اختبار بيقارن الاتنين).
-- الدخل للفرد ٣٥، المرض ٢٥، السكن ١٥، غياب العائل ١٥، الأيتام ١٠.
-- ============================================================
create or replace function compute_need_score(
  p_income numeric, p_members int, p_housing housing_type, p_rent numeric,
  p_has_provider boolean, p_codes text[], p_orphans int
) returns smallint language plpgsql immutable as $$
declare per_capita numeric; burden numeric; s_income int; s_illness int; s_housing int := 0; s_provider int; s_orphans int;
begin
  p_members := greatest(1, coalesce(p_members, 1));
  p_income := coalesce(p_income, 0);
  p_codes := coalesce(p_codes, '{}');
  per_capita := p_income / p_members;

  -- ٥٠٠ ج للفرد أو أقل = الدرجة كاملة، ٣٠٠٠ أو أكتر = صفر
  s_income := round(35 * least(1, greatest(0, (3000 - per_capita) / 2500)));

  s_illness := case
    when 'cancer' = any(p_codes) then 25
    when 'chronic' = any(p_codes) or 'disability' = any(p_codes) then 18
    else 0 end;

  if p_housing = 'rented' then
    burden := case when p_income > 0 then coalesce(p_rent, 0) / p_income else 1 end;
    s_housing := case when burden >= 0.5 then 15 when burden >= 0.25 then 11 else 8 end;
  elsif p_housing in ('family', 'other') then
    s_housing := 6;
  end if;

  s_provider := case when p_has_provider then 0 else 15 end;
  s_orphans := least(10, greatest(0, coalesce(p_orphans, 0)) * 4);

  return least(100, greatest(0, s_income + s_illness + s_housing + s_provider + s_orphans))::smallint;
end $$;

-- الدرجة بتتحسب جوه القاعدة على أي إدخال أو تعديل — اللي جاي من العميل بيتجاهل
create or replace function families_score() returns trigger
language plpgsql security definer set search_path = public as $$
declare codes text[]; orphans int;
begin
  select coalesce(array_agg(c.code), '{}') into codes
    from family_categories fc join categories c on c.id = fc.category_id
   where fc.family_id = new.id;
  select count(*) into orphans from family_members
   where family_id = new.id and is_orphan and deleted_at is null;
  new.need_score := compute_need_score(new.monthly_income, new.members_count, new.housing,
                                       new.rent, new.has_provider, codes, orphans);
  return new;
end $$;
drop trigger if exists families_score on families;
create trigger families_score before insert or update on families
  for each row execute function families_score();

-- تغيير التصنيفات أو الأفراد بيلمس سطر الأسرة، وtrigger اللي فوق بيعيد الحساب
create or replace function refresh_family_score() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update families set need_score = 0 where id = coalesce(new.family_id, old.family_id);
  return null;
end $$;
drop trigger if exists fc_score on family_categories;
create trigger fc_score after insert or delete on family_categories
  for each row execute function refresh_family_score();
drop trigger if exists fm_score on family_members;
create trigger fm_score after insert or update or delete on family_members
  for each row execute function refresh_family_score();

-- ============================================================
-- S2: تخطّي اللجنة بتعديل status مباشر
-- fam_update كانت بتسمح بتعديل أي عمود، فأي مشرف يقدر يحوّل الحالة
-- لـ approved من غير تصويت. القاعدة بقت هي اللي بتحكم الانتقالات.
-- ============================================================
create or replace function families_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status
     and coalesce(current_setting('athar.flow', true), '') <> 'on'
     and auth.uid() is not null
     and not has_role('admin') then
    -- اليدوي المسموح للمشرف: إيقاف، إنهاء، إعادة فتح
    if not (has_role('supervisor') and new.status in ('suspended', 'closed', 'researching')) then
      raise exception 'تغيير حالة الملف لـ "%" بيحصل من خلال اللجنة بس', new.status;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists families_guard on families;
create trigger families_guard before update on families
  for each row execute function families_guard();

-- والمسجّل لازم يكون هو نفسه [S5 متعلقة]
drop policy if exists fam_insert on families;
create policy fam_insert on families for insert to authenticated
  with check (has_any_role(array['admin','supervisor','researcher']::app_role[])
              and (created_by is null or created_by = auth.uid()));

-- ============================================================
-- S5: أي مستخدم كان يقدر يعلّق مستند على أي حالة
-- ============================================================
drop policy if exists doc_insert on documents;
create policy doc_insert on documents for insert to authenticated with check (
  created_by = auth.uid() and (
    (owner_type = 'family' and can_edit_family(owner_id))
    or (owner_type <> 'family' and has_any_role(array['admin','treasurer']::app_role[]))
  ));

-- والتخزين نفسه يتربط بالحالة، مش بالدور بس:
-- قراءة الملف بقت مشروطة بوجود سطر مستند مسموح لك تشوفه
drop policy if exists docs_upload on storage.objects;
create policy docs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and has_any_role(array['admin','committee','supervisor','researcher']::app_role[]));
drop policy if exists docs_read on storage.objects;
create policy docs_read on storage.objects for select to authenticated using (
  bucket_id = 'documents' and exists (
    select 1 from documents d
     where d.storage_path = storage.objects.name and d.deleted_at is null
       and ((d.owner_type = 'family' and can_see_family(d.owner_id)
             and (not d.is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
         or (d.owner_type <> 'family' and has_any_role(array['admin','treasurer','auditor','committee']::app_role[])))
  ));

-- ============================================================
-- S4: التسجيل الذاتي كان مفتوح لأي حد معاه رابط الموقع
-- بقى بدعوة: المدير بيسجّل العضو في member_invites الأول، والأدوار
-- بتتحدد من الدعوة نفسها (عملية واحدة بدل خطوتين).
-- ============================================================
create table if not exists member_invites (
  username text primary key,
  full_name text not null,
  phone text,
  roles jsonb not null default '[]',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  used_at timestamptz
);
alter table member_invites enable row level security;
drop policy if exists inv_admin on member_invites;
create policy inv_admin on member_invites for all to authenticated
  using (has_role('admin')) with check (has_role('admin'));

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare uname text; inv member_invites; has_admin boolean;
begin
  -- قفل عشان لو اتنين سجلوا في نفس اللحظة، واحد بس يبقى مدير
  perform pg_advisory_xact_lock(4242);
  uname := lower(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)));
  has_admin := exists (select 1 from user_roles where role = 'admin');

  if has_admin then
    select * into inv from member_invites where username = uname and used_at is null;
    if inv.username is null then
      raise exception 'التسجيل مقفول — مدير الجمعية هو اللي بيضيف الأعضاء';
    end if;
  end if;

  insert into profiles (id, full_name, phone, username)
  values (new.id,
          coalesce(inv.full_name, new.raw_user_meta_data ->> 'full_name', uname),
          coalesce(inv.phone, new.raw_user_meta_data ->> 'phone'),
          uname)
  on conflict (id) do nothing;

  if inv.username is not null then
    update member_invites set used_at = now() where username = inv.username;
    insert into user_roles (user_id, role, area_id)
    select new.id, (r ->> 'role')::app_role, nullif(r ->> 'area_id', '')::uuid
      from jsonb_array_elements(inv.roles) r
    on conflict do nothing;
  elsif not has_admin then
    insert into user_roles (user_id, role) values (new.id, 'admin');
  end if;
  return new;
end $$;

-- المرجعيات برضه مش لحساب من غير أدوار [S4]
drop policy if exists ref_read on areas;
create policy ref_read on areas for select to authenticated using (deleted_at is null and is_member());
drop policy if exists cat_read on categories;
create policy cat_read on categories for select to authenticated using (is_member());
drop policy if exists set_read on settings;
create policy set_read on settings for select to authenticated using (is_member());
drop policy if exists cyc_read on distribution_cycles;
create policy cyc_read on distribution_cycles for select to authenticated using (is_member());
drop policy if exists item_read on items;
create policy item_read on items for select to authenticated using (is_member());

-- ============================================================
-- C3: النصاب بالنسبة كان بيحسب الأعضاء الموقوفين
-- النتيجة كانت طلبات مستحيل توصل نصابها.
-- ============================================================
create or replace function committee_size() returns int
language sql stable security definer set search_path = public as $$
  select count(distinct ur.user_id)::int from user_roles ur join profiles p on p.id = ur.user_id
   where ur.role = 'committee' and p.is_active;
$$;

create or replace function required_votes(p_urgent boolean) returns smallint
language plpgsql stable security definer set search_path = public as $$
declare q jsonb; members int; v numeric;
begin
  select value into q from settings where key = 'quorum';
  q := coalesce(q, '{"mode":"count","normal":3,"urgent":2}'::jsonb);
  v := (q ->> case when p_urgent then 'urgent' else 'normal' end)::numeric;
  if q ->> 'mode' = 'percent' then
    members := committee_size();
    return greatest(1, ceil(members * v / 100.0))::smallint;
  end if;
  -- مينفعش نطلب أصوات أكتر من الأعضاء اللي يقدروا يصوّتوا فعلًا
  return greatest(1, least(v, greatest(1, committee_size())))::smallint;
end $$;

-- ============================================================
-- C2: إعداد "إعادة التقييم كل X شهور" كان متجاهَل (٦ شهور ثابتة)
-- ============================================================
create or replace function review_months() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from settings where key = 'review_months'), 6);
$$;

create or replace function resolve_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare r approval_requests; yes int; no int;
begin
  select * into r from approval_requests where id = new.request_id for update;
  if r.status <> 'open' then return new; end if;
  select count(*) filter (where vote = 'approve'), count(*) filter (where vote = 'reject')
    into yes, no from approvals where request_id = r.id;

  if yes >= r.required_votes then
    perform set_config('athar.flow', 'on', true);
    update approval_requests set status = 'approved', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'approved', status_note = 'اعتمدتها اللجنة',
             next_review_at = current_date + make_interval(months => review_months())
       where id = r.entity_id;
    end if;
    perform set_config('athar.flow', 'off', true);
  elsif no >= r.required_votes then
    perform set_config('athar.flow', 'on', true);
    update approval_requests set status = 'rejected', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'rejected', status_note = 'رفضتها اللجنة' where id = r.entity_id;
    end if;
    perform set_config('athar.flow', 'off', true);
  end if;
  return new;
end $$;

-- ============================================================
-- Q10: الرفع للجنة للمشرف والمدير (زي ما الـ README بيوزّع الأدوار)
-- + رسالة عربية بدل خطأ القيد لما الحالة مرفوعة بالفعل
-- ============================================================
create or replace function submit_family_for_approval(p_family uuid, p_summary text default null, p_urgent boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; fam families;
begin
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

-- ============================================================
-- Q9: مفيش طريقة لسحب طلب من اللجنة (withdrawn كانت قيمة ميتة)
-- ============================================================
alter table families add column if not exists status_note text;

create or replace function withdraw_request(p_request uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r approval_requests;
begin
  select * into r from approval_requests where id = p_request;
  if r.id is null then raise exception 'الطلب مش موجود'; end if;
  if r.status <> 'open' then raise exception 'الطلب اتقرر خلاص'; end if;
  if not (has_role('admin') or r.opened_by = auth.uid()) then
    raise exception 'سحب الطلب للمدير أو اللي رفعه'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'اكتب سبب السحب'; end if;

  perform set_config('athar.flow', 'on', true);
  update approval_requests set status = 'withdrawn', decided_at = now() where id = p_request;
  if r.entity_type = 'family' then
    update families set status = 'researching',
           status_note = 'سحب الطلب من اللجنة: ' || trim(p_note)
     where id = r.entity_id;
  end if;
  perform set_config('athar.flow', 'off', true);
end $$;

-- ============================================================
-- C1: سبب تغيير حالة الملف كان بيضيع
-- الواجهة بتفرض السبب، والإنتاج كان بيرميه. بقى بيتكتب في سجل التدقيق
-- (اللي مفيهوش حذف نهائي) وبيظهر في تبويب السجل.
-- ============================================================
create or replace function set_family_status(p_family uuid, p_status family_status, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_edit_family(p_family) then raise exception 'ليس لديك صلاحية على هذه الحالة'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'لازم تكتب سبب تغيير حالة الملف'; end if;
  if p_status in ('approved', 'rejected', 'pending_approval') and not has_role('admin') then
    raise exception 'الاعتماد والرفض من خلال اللجنة بس';
  end if;
  if exists (select 1 from approval_requests
              where entity_type = 'family' and entity_id = p_family and status = 'open') then
    raise exception 'الحالة مرفوعة للجنة — اسحب الطلب الأول';
  end if;

  -- السبب بيتخزّن على الحالة، فالـ audit trigger بياخده معاه في نفس السطر
  perform set_config('athar.flow', 'on', true);
  update families set status = p_status, status_note = trim(p_note),
         next_review_at = case when p_status = 'approved' then next_review_at else null end
   where id = p_family;
  perform set_config('athar.flow', 'off', true);
end $$;

-- ============================================================
-- سجل التدقيق: كان ناقص الجداول اللي بتوصف "مين عمل إيه" للناس والمستندات
-- ============================================================
do $$ declare t text; begin
  foreach t in array array['profiles', 'areas', 'tasks', 'documents', 'volunteers'] loop
    execute format('drop trigger if exists %I_audit on %I', t, t);
    execute format('create trigger %I_audit after insert or update or delete on %I
                    for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

-- إعدادات مزروعة ومحدش بيقراها (الأوزان بقت جوه compute_need_score)
delete from settings where key in ('need_score_weights', 'grace_days');


-- >>>>>>>>>> supabase/migrations/0005_search.sql
-- ============================================================
-- 0005: البحث العربي — «احمد» تلاقي «أحمد»
-- Postgres بيشوف الهمزة حرف مختلف، والناس بتكتب من غير همزات،
-- فالبحث كان بيفوّت أكتر من نص الأسماء. وكمان البحث بالتليفون كان
-- بيطلب الرقم كامل، فآخر ٤ أرقام ماكانتش بتنفع.
-- ============================================================

-- نفس منطق src/lib/arabic.ts بالحرف (فيه اختبار بيقارن الاتنين)
-- ملاحظة على translate: لما يكون النص الهدف أقصر من المصدر، الحروف الزيادة
-- بتتشال — وده اللي بنستغله عشان نشيل الهمزة المفردة (ء) في آخر القايمة.
create or replace function ar_norm(t text) returns text
language sql immutable parallel safe as $$
  select lower(btrim(regexp_replace(
    translate(
      regexp_replace(coalesce(t, ''), E'[ً-ْٰـ]', '', 'g'),  -- تشكيل وتطويل
      E'أإآٱىئؤةء',  -- أ إ آ ٱ ى ئ ؤ ة ء
      E'ااااييوه'         -- ا ا ا ا ي ي و ه  (و"ء" بتتشال)
    ),
    '\s+', ' ', 'g')));
$$;

-- array_to_string معرّفة stable، والأعمدة المتولدة بتطلب immutable.
-- التحويل من text[] لـ text حتمي، فالالتفاف ده آمن.
create or replace function phones_text(p text[]) returns text
language sql immutable parallel safe as $$
  select array_to_string(coalesce(p, '{}'), ' ');
$$;

alter table families add column if not exists search_name text
  generated always as (ar_norm(head_name)) stored;
alter table families add column if not exists search_phones text
  generated always as (phones_text(phones)) stored;

create index if not exists families_search_name_trgm on families using gin (search_name gin_trgm_ops);
create index if not exists families_search_phones_trgm on families using gin (search_phones gin_trgm_ops);
-- الفهرس القديم على الاسم الخام مابقاش مستخدم في البحث
drop index if exists families_name_trgm;


-- >>>>>>>>>> supabase/migrations/0006_deletion.sql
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


-- >>>>>>>>>> supabase/migrations/0007_money_policies.sql
-- ============================================================
-- 0007: سد ثغرات جداول المرحلة ٢ و٣ (اتكشفت بـ tests/db-money.test.mjs)
-- الجداول دي اتكتبت من بدري ومحدش جرّب سياساتها، فطلع فيها:
--  1) أرصدة الصناديق مكشوفة لأي حد — حتى الزائر غير المسجّل
--  2) مستحيل تسجّل أي تسليم في دورة توزيع، حتى للمدير
--  3) سجلات المتبرعين والتعهدات والحالات العاجلة ينفع تتحذف نهائي
-- ============================================================

-- ------------------------------------------------------------
-- 1) أرصدة الصناديق
-- fund_balances كانت view عادية: الـ view بتشتغل بصلاحية مالكها فبتتخطّى
-- الـ RLS، وSupabase بتدّي صلاحية القراءة لـ anon و authenticated تلقائيًا.
-- النتيجة: إجمالي تبرعات الجمعية ومصروفاتها مكشوف للإنترنت.
--
-- والحل مش security_invoker لوحده: عضو اللجنة بيشوف الصرف ومايشوفش التبرعات،
-- فكان هيطلعله رصيد سالب غلط. فالأحسن إن الـ view ترجع صفر صفوف لأي حد
-- مش شايف الطرفين، بدل ما ترجّع رقم مضلّل.
-- ------------------------------------------------------------
drop view if exists fund_balances;
create view fund_balances as
select f.id, f.name, f.kind,
  coalesce((select sum(amount) from donations d where d.fund_id = f.id and d.cancelled_reason is null), 0)
  - coalesce((select sum(amount) from disbursements x where x.fund_id = f.id and x.cancelled_reason is null), 0)
  as balance
from funds f
where f.deleted_at is null
  and has_any_role(array['admin','treasurer','auditor']::app_role[]);

revoke all on fund_balances from anon;
grant select on fund_balances to authenticated;

-- ------------------------------------------------------------
-- 2) التوزيع: كان فيه سياسة قراءة وتعديل ومفيش إضافة خالص،
--    يعني مفيش طريقة أصلًا تعمل كشف توزيع.
-- ------------------------------------------------------------
drop policy if exists di_insert on distribution_items;
create policy di_insert on distribution_items for insert to authenticated
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ------------------------------------------------------------
-- 3) نفس قاعدة المشروع: السجلات اللي ليها أثر مالي ما تتحذفش نهائي،
--    بتتلغي بسبب. كانت مطبقة على التبرعات والصرف والتصويت، وناقصة
--    على المتبرعين والتعهدات والحالات العاجلة.
-- ------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['donors', 'pledges', 'pledge_dues', 'urgent_cases'] loop
    execute format('drop trigger if exists %I_no_delete on %I', t, t);
    execute format('create trigger %I_no_delete before delete on %I
                    for each row execute function forbid_delete()', t, t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- ملاحظة مقصودة: pledge_dues و donation_allocations و custody و stock_moves
-- لسه قراءة بس — مفيش سياسات كتابة لأن الشاشات بتاعتها لسه ما اتعملتش.
-- لما تتبني المرحلة ٢ و٣، كل جدول بيحتاج سياسة كتابة + اختبار في
-- tests/db-money.test.mjs قبل ما يتوصل بشاشة.
-- ------------------------------------------------------------


-- >>>>>>>>>> supabase/migrations/0008_rpc_exposure.sql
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


-- >>>>>>>>>> supabase/migrations/0009_donors.sql
-- ============================================================
-- 0009: المتبرعين والتحصيل الشهري (المرحلة ٢)
--
-- الجداول كانت موجودة من 0001 ومحدش بيكتب فيها. بدل ما نفتح سياسات
-- كتابة على pledge_dues و donation_allocations، كل الكتابة بتمر من
-- دوال هنا بتتحقق من الدور وبتعمل كل خطوات العملية في معاملة واحدة.
-- النتيجة أضيق: مفيش طريق تاني يكتب في جداول الفلوس غير الدوال دي.
-- ============================================================

-- اسم الجمعية — بيظهر في الإيصالات ورسايل التذكير والتقارير
insert into settings (key, value) values ('org_name', '"الجمعية الخيرية"')
on conflict (key) do nothing;

-- ------------------------------------------------------------
-- استحقاقات الشهر: سطر لكل تعهد شهري نشط
-- الدالة تتنادى أكتر من مرة من غير ما تكرّر (on conflict do nothing)
-- ------------------------------------------------------------
create or replace function generate_month_dues(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare first_day date; last_day date; n int;
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'توليد استحقاقات الشهر لمسؤول المتبرعين أو الخزينة';
  end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;

  first_day := to_date(p_period || '-01', 'YYYY-MM-DD');
  last_day := (first_day + interval '1 month - 1 day')::date;

  insert into pledge_dues (pledge_id, period, due_date, expected_amount)
  select p.id, p_period,
         -- يوم الاستحقاق، وبنقصّه لو الشهر أقصر (٣٠ في فبراير مثلًا)
         first_day + (least(coalesce(p.due_day, 1), extract(day from last_day)::int) - 1),
         p.amount
    from pledges p
   where p.deleted_at is null and p.status = 'active' and p.frequency = 'monthly'
     and p.start_date <= last_day
     and (p.end_date is null or p.end_date >= first_day)
  on conflict (pledge_id, period) do nothing;

  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------
-- تسجيل تحصيل: التبرع + ربطه بالاستحقاق + تحديث حالته، عملية واحدة
-- p_due فاضية = تبرع لمرة واحدة من غير تعهد
-- ------------------------------------------------------------
create or replace function record_donation(
  p_donor uuid,
  p_amount numeric,
  p_method pay_method,
  p_due uuid default null,
  p_received_at timestamptz default now(),
  p_fund uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare d pledge_dues; pl pledges; fund uuid; don uuid; paid numeric;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تسجيل التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if p_donor is null or not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;

  if p_due is not null then
    select * into d from pledge_dues where id = p_due;
    if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
    if d.status = 'paid' then raise exception 'الاستحقاق ده متحصّل بالكامل'; end if;
    select * into pl from pledges where id = d.pledge_id;
    if pl.donor_id <> p_donor then raise exception 'الاستحقاق ده لمتبرع تاني'; end if;
    fund := pl.fund_id;
  end if;

  -- الصندوق: من التعهد، أو اللي اتبعت، أو صندوق الصدقات العامة
  fund := coalesce(fund, p_fund, (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));
  if fund is null then raise exception 'مفيش صندوق متسجّل — ضيف صندوق من الإعدادات'; end if;

  insert into donations (donor_id, amount, method, received_at, received_by, fund_id, created_by)
  values (p_donor, p_amount, p_method, coalesce(p_received_at, now()), auth.uid(), fund, auth.uid())
  returning id into don;

  if p_due is not null then
    insert into donation_allocations (donation_id, due_id, amount) values (don, p_due, p_amount);
    paid := d.paid_amount + p_amount;
    update pledge_dues
       set paid_amount = paid,
           status = case when paid >= d.expected_amount then 'paid'::due_status else 'partial'::due_status end
     where id = p_due;
  end if;

  return don;
end $$;

-- ------------------------------------------------------------
-- إلغاء تحصيل اتسجّل بالغلط — مفيش حذف، إلغاء بسبب والمبلغ بيرجع
-- ------------------------------------------------------------
create or replace function cancel_donation(p_donation uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare don donations; a donation_allocations; paid numeric; d pledge_dues;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into don from donations where id = p_donation;
  if don.id is null then raise exception 'التحصيل مش موجود'; end if;
  if don.cancelled_reason is not null then raise exception 'ملغي بالفعل'; end if;

  update donations set cancelled_reason = btrim(p_reason) where id = p_donation;

  -- نرجّع المبلغ على الاستحقاق لو كان مربوط بواحد
  for a in select * from donation_allocations where donation_id = p_donation loop
    select * into d from pledge_dues where id = a.due_id;
    paid := greatest(0, d.paid_amount - a.amount);
    update pledge_dues
       set paid_amount = paid,
           status = case when paid <= 0 then 'pending'::due_status
                         when paid >= d.expected_amount then 'paid'::due_status
                         else 'partial'::due_status end
     where id = a.due_id;
  end loop;
end $$;

-- ------------------------------------------------------------
-- إعفاء استحقاق (المتبرع اعتذر عن الشهر ده)
-- ------------------------------------------------------------
create or replace function waive_due(p_due uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'إعفاء الاستحقاق لمسؤول المتبرعين أو الخزينة';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الإعفاء'; end if;
  if exists (select 1 from pledge_dues where id = p_due and paid_amount > 0) then
    raise exception 'الاستحقاق ده متحصّل منه جزء — الغي التحصيل الأول';
  end if;
  update pledge_dues set status = 'waived' where id = p_due;
end $$;

-- ------------------------------------------------------------
-- ملخص الشهر في استدعاء واحد (security invoker: الـ RLS بتطبّق)
-- ------------------------------------------------------------
create or replace function month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'period', p_period,
    'expected', coalesce((select sum(expected_amount) from pledge_dues where period = p_period and status <> 'waived'), 0),
    'collected', coalesce((select sum(paid_amount) from pledge_dues where period = p_period), 0),
    'donors_total', (select count(*) from donors where deleted_at is null),
    'dues_total', (select count(*) from pledge_dues where period = p_period),
    'dues_paid', (select count(*) from pledge_dues where period = p_period and status = 'paid'),
    'dues_partial', (select count(*) from pledge_dues where period = p_period and status = 'partial'),
    'dues_pending', (select count(*) from pledge_dues where period = p_period and status = 'pending'),
    'dues_waived', (select count(*) from pledge_dues where period = p_period and status = 'waived'),
    'late', (select count(*) from pledge_dues where period = p_period
             and status in ('pending','partial') and due_date < current_date),
    -- تحصيل خارج التعهدات (تبرعات لمرة واحدة)
    'one_off', coalesce((select sum(d.amount) from donations d
      where d.cancelled_reason is null
        and to_char(d.received_at, 'YYYY-MM') = p_period
        and not exists (select 1 from donation_allocations a where a.donation_id = d.id)), 0)
  );
$$;

-- الدوال الجديدة لازم تتمنح صراحةً بعد الـ revoke اللي في 0008
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;


-- >>>>>>>>>> supabase/migrations/0010_reports.sql
-- ============================================================
-- 0010: بيانات التقرير الشهري في استدعاء واحد
-- security invoker عشان الـ RLS تطبّق — كل واحد يشوف أرقام اللي يخصه،
-- والمراجع والمدير بيشوفوا الصورة كاملة.
-- ============================================================
create or replace function month_report(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  with bounds as (
    select to_date(p_period || '-01', 'YYYY-MM-DD') as a,
           (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month')::date as b
  )
  select json_build_object(
    'period', p_period,

    -- حركة الشهر
    'new_cases', (select count(*) from families, bounds
                  where deleted_at is null and created_at >= a and created_at < b),
    'approved_cases', (select count(*) from approval_requests, bounds
                       where entity_type = 'family' and status = 'approved'
                         and decided_at >= a and decided_at < b),
    'rejected_cases', (select count(*) from approval_requests, bounds
                       where entity_type = 'family' and status = 'rejected'
                         and decided_at >= a and decided_at < b),
    'assessments_done', (select count(*) from assessments, bounds
                         where deleted_at is null and visit_date >= a and visit_date < b),
    'tasks_done', (select count(*) from tasks, bounds
                   where deleted_at is null and status = 'done' and done_at >= a and done_at < b),

    -- الصورة الحالية
    'families_total', (select count(*) from families where deleted_at is null),
    'by_status', (select coalesce(json_object_agg(status, n), '{}') from
                   (select status, count(*) n from families where deleted_at is null group by status) s),
    'by_category', (select coalesce(json_agg(json_build_object('name', c.name, 'count', x.n) order by x.n desc), '[]')
                    from (select fc.category_id, count(*) n from family_categories fc
                          join families f on f.id = fc.family_id
                          where f.status = 'approved' and f.deleted_at is null group by 1) x
                    join categories c on c.id = x.category_id),
    'by_area', (select coalesce(json_agg(json_build_object('name', a2.name, 'count', x.n) order by x.n desc), '[]')
                from (select area_id, count(*) n from families
                      where status = 'approved' and deleted_at is null and area_id is not null group by 1) x
                join areas a2 on a2.id = x.area_id),

    -- أشد الحالات احتياجًا (للمتابعة)
    'top_need', (select coalesce(json_agg(json_build_object(
                    'code', code, 'name', head_name, 'score', need_score) order by need_score desc), '[]')
                 from (select code, head_name, need_score from families
                       where deleted_at is null and status = 'approved'
                       order by need_score desc limit 10) t)
  );
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;


-- >>>>>>>>>> supabase/migrations/0011_due_day.sql
-- ============================================================
-- 0011: يوم الاستحقاق من ١ لـ ٣١
--
-- القيد القديم كان ١–٢٨ عشان يضمن إن اليوم موجود في كل الشهور.
-- بس ده بيمنع متبرع بيحوّل يوم ٣٠ من إنه يسجّل يومه الحقيقي.
-- التوليد في generate_month_dues أصلًا بيقصّ اليوم على آخر يوم في
-- الشهر (least(due_day, آخر يوم))، فـ ٣١ في فبراير بتبقى ٢٨/٢٩.
-- ============================================================
alter table pledges drop constraint if exists pledges_due_day_check;
alter table pledges add constraint pledges_due_day_check
  check (due_day between 1 and 31);


-- >>>>>>>>>> supabase/migrations/0012_trash.sql
-- ============================================================
-- 0012: حذف واسترجاع لكل السجلات — سلة محذوفات حقيقية
--
-- 0006 عمل حذف للحالات والمستندات بس، والاسترجاع كان من SQL Editor.
-- هنا بقى لكل حاجة: متبرع، عضو، متطوع، مهمة، منطقة، تقييم، حالة،
-- مستند. الحذف ناعم دايمًا — السطر بيفضل في القاعدة وبيختفي من
-- الشاشات — ومعاه سبب مكتوب ومين عمله وإمتى، وينفع يترجّع بضغطة.
--
-- الفلوس مستثناة: التبرع المسجّل والصرف مابيتحذفوش، بيتلغوا بسبب
-- (cancel_donation) عشان الرصيد يفضل متطابق مع الورق.
-- ============================================================

-- ------------------------------------------------------------
-- 1) الحساب المحذوف يفقد صلاحياته فورًا
--    الدوال دي كانت بتبص على is_active بس، فالعضو المحذوف كان
--    هيفضل معاه كل صلاحياته لحد ما حد يوقفه يدوي.
-- ------------------------------------------------------------
create or replace function has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = r
                   and p.is_active and p.deleted_at is null);
$$;

create or replace function has_any_role(rs app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = any(rs)
                   and p.is_active and p.deleted_at is null);
$$;

create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and p.is_active and p.deleted_at is null);
$$;

-- اللجنة: المحذوف مايتحسبش في النصاب، زي الموقوف بالظبط
create or replace function committee_size() returns int
language sql stable security definer set search_path = public as $$
  select count(distinct ur.user_id)::int from user_roles ur join profiles p on p.id = ur.user_id
   where ur.role = 'committee' and p.is_active and p.deleted_at is null;
$$;

-- ------------------------------------------------------------
-- 2) سجل الحذف: السبب ومين عمله، ومنه بتتبني شاشة المحذوفات
-- ------------------------------------------------------------
create table if not exists deletions (
  id bigserial primary key,
  entity text not null,
  row_id uuid not null,
  label text not null,                 -- وصف مقروء اتسجّل وقت الحذف
  note text not null,
  deleted_by uuid references profiles(id),
  deleted_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid references profiles(id)
);
create index if not exists deletions_open_idx on deletions (entity, row_id) where restored_at is null;
create index if not exists deletions_recent_idx on deletions (deleted_at desc);

alter table deletions enable row level security;
drop policy if exists del_read on deletions;
create policy del_read on deletions for select to authenticated
  using (has_any_role(array['admin','auditor']::app_role[]));
-- مفيش سياسة كتابة: السطر بيتكتب من الدوال اللي تحت بس
revoke all on deletions from anon;

-- ------------------------------------------------------------
-- 3) الحذف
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
    -- تعهداته بتتوقف معاه عشان مايتولدش ليه استحقاق الشهر الجاي.
    -- التبرعات المسجّلة بتفضل زي ما هي — دي فلوس اتسلمت فعلًا.
    update pledges set deleted_at = ts, status = 'stopped'
     where donor_id = p_id and deleted_at is null;

    update donors set deleted_at = ts where id = p_id;

  elsif p_entity = 'member' then
    if p_id = auth.uid() then raise exception 'مينفعش تحذف حسابك انت'; end if;
    select 'عضو — ' || full_name into lbl from profiles where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'العضو مش موجود أو متحذوف قبل كده'; end if;
    -- آخر مدير مايتحذفش، وإلا الجمعية تقفل على نفسها
    select count(*) into n from user_roles ur join profiles p on p.id = ur.user_id
     where ur.role = 'admin' and p.is_active and p.deleted_at is null and p.id <> p_id;
    if n = 0 then raise exception 'ده آخر مدير — عيّن مدير تاني الأول'; end if;
    if exists (select 1 from tasks where assignee_id = p_id and deleted_at is null
                 and status not in ('done', 'cancelled')) then
      raise exception 'عليه مهام مفتوحة — حوّلها لحد تاني الأول';
    end if;
    -- الإيقاف جنب الحذف: has_role بتبص على الاتنين، والدخول بيترفض فورًا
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

-- ------------------------------------------------------------
-- 4) الاسترجاع
-- ------------------------------------------------------------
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
    -- لو اتسجلت أسرة تانية بنفس الرقم القومي بعد الحذف، الفهرس الفريد
    -- هيرفض الاسترجاع — وده صح، بس الرسالة لازم تبقى مفهومة
    begin
      perform restore_family(p_id);
    exception when unique_violation then
      raise exception 'فيه حالة تانية اتسجلت بنفس الرقم القومي — راجعها الأول';
    end;

  elsif p_entity = 'document' then
    update documents set deleted_at = null where id = p_id;

  elsif p_entity = 'donor' then
    update donors set deleted_at = null where id = p_id;
    -- التعهدات اللي اتوقفت مع الحذف بالظبط بترجع معاه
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

  elsif p_entity = 'area' then
    update areas set deleted_at = null where id = p_id;

  else
    raise exception 'نوع سجل مش معروف: %', p_entity;
  end if;

  update deletions set restored_at = now(), restored_by = auth.uid() where id = d.id;
end $$;

-- ------------------------------------------------------------
-- 5) شاشة المحذوفات
-- ------------------------------------------------------------
create or replace function deleted_records()
returns table (entity text, row_id uuid, label text, note text,
               deleted_at timestamptz, deleted_by_name text)
language sql stable security definer set search_path = public as $$
  select d.entity, d.row_id, d.label, d.note, d.deleted_at, p.full_name
    from deletions d left join profiles p on p.id = d.deleted_by
   where d.restored_at is null
     and has_any_role(array['admin','auditor']::app_role[])
   order by d.deleted_at desc
   limit 200;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;


-- >>>>>>>>>> supabase/migrations/0013_approval_mode.sql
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


-- >>>>>>>>>> supabase/migrations/0014_categories.sql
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


-- >>>>>>>>>> supabase/migrations/0015_created_by.sql
-- ============================================================
-- 0015: created_by بيتحدّد من القاعدة مش من المتصفح
--
-- سياسة التسجيل بتشترط created_by = auth.uid()، والمتصفح كان بيبعت
-- القيمة دي بنفسه. لو الجلسة اختلفت ولو بفارق بسيط بين الطلبين
-- (auth.getUser ثم الكتابة)، الشرط بيفشل والمستخدم بيشوف رسالة
-- "violates row-level security" من غير ما يفهم السبب.
--
-- القيمة دلوقتي default auth.uid() — القاعدة هي اللي بتحطها،
-- والمتصفح مابقاش يبعتها أصلًا، فمفيش فرصة لاختلاف.
-- ============================================================
do $$ declare t text; begin
  foreach t in array array['areas','volunteers','families','family_members','assessments',
    'documents','funds','aid_plans','urgent_cases','donors','pledges','donations',
    'disbursements','distribution_cycles','items','stock_moves','distribution_items',
    'custody','tasks','approval_requests','import_batches','member_invites'] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = t and column_name = 'created_by') then
      execute format('alter table %I alter column created_by set default auth.uid()', t);
    end if;
  end loop;
end $$;


-- >>>>>>>>>> supabase/migrations/0016_insert_returning.sql
-- ============================================================
-- 0016: تسجيل الحالة كان بيترفض دايمًا — والسبب RETURNING
--
-- المنصة بتسجّل الحالة وبتطلب رقمها في نفس الطلب
-- (insert ... returning id) عشان تفتح الملف على طول.
-- في Postgres، الـ RETURNING بيعدّي على سياسة القراءة كمان.
--
-- وسياسة القراءة كانت can_see_family(id)، والدالة دي بتروح تدوّر
-- على السطر في جدول families تاني:
--     exists (select 1 from families f where f.id = fid ...)
-- والسطر اللي لسه اتكتب في نفس الأمر مابيبانش للاستعلام ده
-- (snapshot الأمر الحالي)، فالنتيجة بتطلع false والسياسة بترفض.
--
-- النتيجة: كل محاولة تسجيل حالة من المنصة كانت بتفشل برسالة
-- "new row violates row-level security policy" مهما كانت صلاحياتك.
--
-- الحل: السياسة بتقرا أعمدة السطر نفسه بدل ما تدوّر عليه تاني.
-- نفس الصلاحيات بالظبط، من غير استعلام على الجدول.
-- ============================================================
drop policy if exists fam_read on families;
create policy fam_read on families for select to authenticated using (
  deleted_at is null
  and (
    has_any_role(array['admin','committee','auditor']::app_role[])
    or area_id in (select my_supervised_areas())
    or created_by = auth.uid()
    or exists (select 1 from tasks t
                where t.family_id = families.id and t.assignee_id = auth.uid()
                  and t.deleted_at is null)
    or exists (select 1 from assessments a
                where a.family_id = families.id and a.researcher_id = auth.uid())
  )
);

-- وعشان الباحث والمشرف يشوفوا الحالة اللي لسه سجّلوها، created_by
-- لازم تتحط من القاعدة. (نفس محتوى 0015 — مكرر هنا عشان يتصلّح
-- حتى لو 0015 ما اتشغلتش.)
do $$ declare t text; begin
  foreach t in array array['areas','volunteers','families','family_members','assessments',
    'documents','funds','aid_plans','urgent_cases','donors','pledges','donations',
    'disbursements','distribution_cycles','items','stock_moves','distribution_items',
    'custody','tasks','approval_requests','import_batches','member_invites'] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = t and column_name = 'created_by') then
      execute format('alter table %I alter column created_by set default auth.uid()', t);
    end if;
  end loop;
end $$;


-- >>>>>>>>>> supabase/migrations/0017_document_name.sql
-- ============================================================
-- 0017: اسم الملف الأصلي مع المستند
--
-- مفتاح التخزين كان بيتبني من اسم الملف نفسه، فاسم زي
-- "Screenshot 2026-10-10 at 15.53.12.png" (مسافات ونقط) كان بيعمل
-- مفتاح مكسور — الرفع بينجح والفتح بيفشل.
--
-- المفتاح بقى <uuid>.<ext> نضيف، والاسم الأصلي بيتخزّن هنا عشان
-- يفضل ظاهر للمستخدم زي ما هو.
-- ============================================================
alter table documents add column if not exists file_name text;


-- >>>>>>>>>> supabase/migrations/0018_aid.sql
-- ============================================================
-- 0018: المساعدات الشهرية ومتابعة التسليم
--
-- جدول aid_plans كان موجود من 0001 ومحدش بيكتب فيه، ومفيش حتة
-- في المنصة بتقول: الأسرة دي بتاخد إيه كل شهر، وإمتى، ومين سلّمها.
--
-- الفكرة نفس فكرة تعهدات المتبرعين بالظبط عشان الناس تتعلّم حاجة
-- واحدة: خطة ثابتة للأسرة، وكل شهر بيتولّد منها "استحقاق"،
-- والاستحقاق بيتقفل لما حد يسلّمه فعلًا.
--
-- كل الكتابة بتمر من دوال هنا — مفيش طريق تاني يكتب في جداول
-- المساعدات، فالصلاحيات والتسجيل مايتخطّاش.
-- ============================================================

alter table aid_plans add column if not exists due_day smallint;
alter table aid_plans add column if not exists status text not null default 'active';
alter table aid_plans add column if not exists note text;
do $$ begin
  alter table aid_plans add constraint aid_plans_due_day_check check (due_day between 1 and 31);
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- استحقاق المساعدة: سطر لكل خطة في كل شهر
-- ------------------------------------------------------------
create table if not exists aid_dues (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references aid_plans(id),
  family_id uuid not null references families(id),
  period text not null,                        -- 2026-10
  due_date date not null,
  amount numeric(12,2) not null default 0,
  status delivery_status not null default 'pending',
  delivered_at timestamptz,
  delivered_by uuid references profiles(id),   -- مين سلّم فعلًا
  note text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  deleted_at timestamptz,
  unique (plan_id, period)
);
create index if not exists aid_dues_period_idx on aid_dues (period, status);
create index if not exists aid_dues_family_idx on aid_dues (family_id, period desc);

alter table aid_dues enable row level security;
drop policy if exists aid_due_read on aid_dues;
create policy aid_due_read on aid_dues for select to authenticated
  using (deleted_at is null and (
    has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[])
    or can_see_family(family_id)));
-- مفيش سياسة كتابة: الدوال اللي تحت بس
drop trigger if exists aid_dues_no_delete on aid_dues;
create trigger aid_dues_no_delete before delete on aid_dues
  for each row execute function forbid_delete();
drop trigger if exists aid_dues_audit on aid_dues;
create trigger aid_dues_audit after insert or update on aid_dues
  for each row execute function audit_trigger();

-- الخطة نفسها: المدير وأمين الصندوق بيقروا ويكتبوا، والموزّع بيقرا
drop policy if exists aid_read on aid_plans;
create policy aid_read on aid_plans for select to authenticated
  using (deleted_at is null and (
    has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[])
    or can_see_family(family_id)));
drop policy if exists aid_write on aid_plans;
-- الكتابة من الدوال بس برضه
drop trigger if exists aid_plans_no_delete on aid_plans;
create trigger aid_plans_no_delete before delete on aid_plans
  for each row execute function forbid_delete();

-- ------------------------------------------------------------
-- خطة مساعدة للأسرة: إضافة أو تعديل
-- ------------------------------------------------------------
create or replace function save_aid_plan(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_due_day smallint default 1,
  p_fund uuid default null,
  p_note text default null,
  p_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; fam families;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تخصيص المساعدات للمدير أو أمين الصندوق';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if fam.status <> 'approved' then
    raise exception 'الحالة لازم تكون معتمدة الأول عشان تتخصّصلها مساعدة';
  end if;
  if coalesce(p_amount, 0) < 0 then raise exception 'المبلغ مايصحّش يكون بالسالب'; end if;
  if coalesce(p_due_day, 1) not between 1 and 31 then raise exception 'يوم الاستحقاق من ١ لـ ٣١'; end if;

  if p_id is null then
    if exists (select 1 from aid_plans
                where family_id = p_family and deleted_at is null and status = 'active') then
      raise exception 'الأسرة دي عندها خطة مساعدة شغالة — عدّلها أو أوقفها الأول';
    end if;
    insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note)
    values (p_family, p_type, coalesce(p_amount, 0), 'monthly', coalesce(p_due_day, 1), p_fund, nullif(btrim(p_note), ''))
    returning id into pid;
  else
    update aid_plans
       set aid_type = p_type, amount = coalesce(p_amount, 0),
           due_day = coalesce(p_due_day, 1), fund_id = p_fund,
           note = nullif(btrim(p_note), ''), updated_at = now()
     where id = p_id and deleted_at is null
    returning id into pid;
    if pid is null then raise exception 'الخطة مش موجودة'; end if;
  end if;
  return pid;
end $$;

-- إيقاف الخطة: المساعدة بتقف من الشهر الجاي، واللي اتسلّم يفضل مسجّل
create or replace function stop_aid_plan(p_plan uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إيقاف المساعدة للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الإيقاف'; end if;
  update aid_plans
     set status = 'stopped', end_date = current_date,
         note = 'اتوقفت: ' || btrim(p_note), updated_at = now()
   where id = p_plan and deleted_at is null and status = 'active';
  if not found then raise exception 'الخطة مش موجودة أو متوقفة بالفعل'; end if;
  -- الاستحقاقات اللي لسه ماتسلّمتش في الشهر ده بتتلغي معاها
  update aid_dues set status = 'failed', note = coalesce(note || ' · ', '') || 'اتوقفت الخطة'
   where plan_id = p_plan and status = 'pending' and deleted_at is null;
end $$;

-- ------------------------------------------------------------
-- استحقاقات الشهر: سطر لكل خطة شغالة. بتتنادى أكتر من مرة من غير تكرار.
-- ------------------------------------------------------------
create or replace function generate_aid_dues(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare first_day date; last_day date; n int;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'توليد استحقاقات الشهر للمدير أو أمين الصندوق';
  end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;

  first_day := to_date(p_period || '-01', 'YYYY-MM-DD');
  last_day := (first_day + interval '1 month - 1 day')::date;

  insert into aid_dues (plan_id, family_id, period, due_date, amount)
  select p.id, p.family_id, p_period,
         first_day + (least(coalesce(p.due_day, 1), extract(day from last_day)::int) - 1),
         p.amount
    from aid_plans p
    join families f on f.id = p.family_id
   where p.deleted_at is null and p.status = 'active' and p.frequency = 'monthly'
     and f.deleted_at is null and f.status = 'approved'
     and p.start_date <= last_day
     and (p.end_date is null or p.end_date >= first_day)
  on conflict (plan_id, period) do nothing;

  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------
-- تسجيل التسليم: مين سلّم وإمتى
-- ------------------------------------------------------------
create or replace function deliver_aid(
  p_due uuid,
  p_by uuid default null,
  p_at timestamptz default now(),
  p_note text default null
) returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues; who uuid;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'تسجيل التسليم للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.status = 'delivered' then raise exception 'اتسلّم بالفعل'; end if;

  -- الموزّع بيسجّل باسمه هو بس، والمدير يقدر يسجّل باسم حد تاني
  who := coalesce(p_by, auth.uid());
  if who <> auth.uid() and not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تقدر تسجّل التسليم باسمك انت بس';
  end if;
  if not exists (select 1 from profiles where id = who and deleted_at is null and is_active) then
    raise exception 'اللي سلّم لازم يكون عضو نشط';
  end if;

  update aid_dues
     set status = 'delivered', delivered_at = coalesce(p_at, now()),
         delivered_by = who, note = nullif(btrim(p_note), '')
   where id = p_due;
end $$;

-- ما اتسلّمش: بسبب مكتوب، والسطر بيفضل في الكشف
create or replace function fail_aid(p_due uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'تعديل الاستحقاق للمدير أو أمين الصندوق أو الموزّع';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب السبب'; end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.status = 'delivered' then raise exception 'اتسلّم خلاص — مينفعش ترجّعه'; end if;
  update aid_dues set status = 'failed', note = btrim(p_note) where id = p_due;
end $$;

-- ------------------------------------------------------------
-- ملخص الشهر — security invoker عشان كل واحد يشوف اللي يخصه
-- ------------------------------------------------------------
create or replace function aid_month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'period', p_period,
    'families', (select count(*) from aid_dues where period = p_period and deleted_at is null),
    'due_total', (select coalesce(sum(amount), 0) from aid_dues where period = p_period and deleted_at is null),
    'delivered', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'delivered'),
    'delivered_total', (select coalesce(sum(amount), 0) from aid_dues
                         where period = p_period and deleted_at is null and status = 'delivered'),
    'pending', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'pending'),
    'failed', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'failed'),
    'late', (select count(*) from aid_dues
              where period = p_period and deleted_at is null and status = 'pending' and due_date < current_date)
  );
$$;

-- ------------------------------------------------------------
-- الحذف: الخطة والاستحقاق بقوا أنواع تتحذف وترجع زي الباقي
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

  elsif p_entity = 'aid_plan' then
    select 'مساعدة — ' || f.head_name into lbl
      from aid_plans a join families f on f.id = a.family_id
     where a.id = p_id and a.deleted_at is null;
    if lbl is null then raise exception 'الخطة مش موجودة أو متحذوفة قبل كده'; end if;
    if exists (select 1 from aid_dues where plan_id = p_id and status = 'delivered' and deleted_at is null) then
      raise exception 'فيه مساعدات اتسلّمت على الخطة دي — أوقفها بدل ما تحذفها';
    end if;
    update aid_dues set deleted_at = ts where plan_id = p_id and deleted_at is null;
    update aid_plans set deleted_at = ts, status = 'stopped' where id = p_id;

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
  elsif p_entity = 'aid_plan' then
    update aid_plans set deleted_at = null, status = 'active' where id = p_id;
    update aid_dues set deleted_at = null where plan_id = p_id and deleted_at = d.deleted_at;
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


-- >>>>>>>>>> supabase/migrations/0019_aid_start_and_alerts.sql
-- ============================================================
-- 0019: بداية المساعدة + تنبيه المتأخر + إسناد المهام للفريق
--
-- ١) الخطة كانت بتبدأ من يوم ما تتسجّل. لكن ساعات بتتفق مع الأسرة
--    على مساعدة تبدأ الشهر الجاي — فبقى فيه تاريخ بداية تختاره.
-- ٢) الرئيسية مكانتش بتنبّه على مساعدة فات ميعادها ولسه ماتسلّمتش.
-- ٣) إسناد المهام كان للمدير والمشرف بس، وقايمة المسند له مكانش
--    فيها المدير أصلًا — فمحدش يقدر يقول للمدير "ده شغلك".
-- ============================================================

-- ------------------------------------------------------------
-- ١) تاريخ بداية الخطة
-- ------------------------------------------------------------
-- النسخة القديمة (٧ معاملات) لازم تتشال، وإلا بيبقى فيه نسختين
-- والاستدعاء بيبقى ملخبط (function is not unique)
drop function if exists save_aid_plan(uuid, aid_type, numeric, smallint, uuid, text, uuid);

create or replace function save_aid_plan(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_due_day smallint default 1,
  p_fund uuid default null,
  p_note text default null,
  p_id uuid default null,
  p_start date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; fam families; starts date;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تخصيص المساعدات للمدير أو أمين الصندوق';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if fam.status <> 'approved' then
    raise exception 'الحالة لازم تكون معتمدة الأول عشان تتخصّصلها مساعدة';
  end if;
  if coalesce(p_amount, 0) < 0 then raise exception 'المبلغ مايصحّش يكون بالسالب'; end if;
  if coalesce(p_due_day, 1) not between 1 and 31 then raise exception 'يوم الاستحقاق من ١ لـ ٣١'; end if;

  -- البداية بتتظبط على أول الشهر: الاستحقاق نفسه بيتحدد من due_day
  starts := date_trunc('month', coalesce(p_start, current_date))::date;

  if p_id is null then
    if exists (select 1 from aid_plans
                where family_id = p_family and deleted_at is null and status = 'active') then
      raise exception 'الأسرة دي عندها خطة مساعدة شغالة — عدّلها أو أوقفها الأول';
    end if;
    insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note, start_date)
    values (p_family, p_type, coalesce(p_amount, 0), 'monthly', coalesce(p_due_day, 1),
            p_fund, nullif(btrim(p_note), ''), starts)
    returning id into pid;
  else
    update aid_plans
       set aid_type = p_type, amount = coalesce(p_amount, 0),
           due_day = coalesce(p_due_day, 1), fund_id = p_fund,
           note = nullif(btrim(p_note), ''),
           start_date = case when p_start is null then start_date else starts end,
           updated_at = now()
     where id = p_id and deleted_at is null
    returning id into pid;
    if pid is null then raise exception 'الخطة مش موجودة'; end if;
  end if;
  return pid;
end $$;

-- ------------------------------------------------------------
-- ٢) تنبيهات المساعدات في الرئيسية
--    security invoker زي ما هي، فكل واحد بيشوف اللي يخصه بس
-- ------------------------------------------------------------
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
                    and status = 'approved' and next_review_at <= current_date),

    -- مساعدة فات ميعادها ولسه ماتسلّمتش — ده اللي محتاج تدخّل
    'aid_late', (select count(*) from aid_dues
                 where deleted_at is null and status = 'pending' and due_date < current_date),
    -- ومساعدات الشهر اللي لسه مستنية (ميعادها ما جاش)
    'aid_pending', (select count(*) from aid_dues
                    where deleted_at is null and status = 'pending' and due_date >= current_date),
    -- حالات معتمدة من غير خطة مساعدة خالص
    'aid_unplanned', (select count(*) from families f
                      where f.deleted_at is null and f.status = 'approved'
                        and not exists (select 1 from aid_plans p
                                        where p.family_id = f.id and p.deleted_at is null and p.status = 'active'))
  );
$$;

-- ------------------------------------------------------------
-- ٣) أي عضو يقدر يسند مهمة — والمسند له ممكن يكون أي حد في الفريق
--    (المدير من ضمنهم). اسم اللي أسند بيتسجّل، فمفيش مهمة مجهولة.
-- ------------------------------------------------------------
drop policy if exists task_insert on tasks;
create policy task_insert on tasks for insert to authenticated
  with check (is_member() and (assigned_by is null or assigned_by = auth.uid()));

drop policy if exists task_update on tasks;
create policy task_update on tasks for update to authenticated
  using (assignee_id = auth.uid() or assigned_by = auth.uid()
         or has_any_role(array['admin','supervisor']::app_role[]));

drop policy if exists task_read on tasks;
create policy task_read on tasks for select to authenticated using (
  deleted_at is null and (assignee_id = auth.uid() or assigned_by = auth.uid()
    or has_any_role(array['admin','supervisor','auditor']::app_role[])));

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;


-- >>>>>>>>>> supabase/migrations/0020_aid_money.sql
-- ============================================================
-- 0020: المساعدة بتتخصم من الصندوق فعلًا + تسليم جزئي + مساعدة لمرة واحدة
--
-- أهم حاجة هنا: تسجيل التسليم كان بيغيّر حالة الاستحقاق بس ومابيلمسش
-- الفلوس. يعني رصيد الصندوق كان بيزيد بالتبرعات ومابينقصش بالمساعدات —
-- رقم غلط في الشاشة والتقرير. دلوقتي كل تسليم فيه مبلغ بيكتب سطر صرف
-- (disbursement) على الصندوق، وده اللي view الأرصدة بتطرحه.
--
-- وكمان:
--  • تسليم جزئي: ممكن تسلّم جزء النهارده والباقي بعدين.
--  • إلغاء تسليم: بيلغي الصرف ويرجّع الرصيد والاستحقاق زي ما كان.
--  • مساعدة لمرة واحدة: مش كل حالة ليها استحقاق شهري.
-- ============================================================

alter table aid_dues add column if not exists paid_amount numeric(12,2) not null default 0;
alter table aid_dues add column if not exists fund_id uuid references funds(id);
alter table disbursements add column if not exists aid_due_id uuid references aid_dues(id);
create index if not exists disb_aid_due_idx on disbursements (aid_due_id) where aid_due_id is not null;

-- الصرف بقى بيتكتب من دوال المساعدات كمان، فالقراءة لازم توصل للموزّع
drop policy if exists disb_read on disbursements;
create policy disb_read on disbursements for select to authenticated
  using (has_any_role(array['admin','treasurer','committee','auditor','distributor']::app_role[]));

-- ------------------------------------------------------------
-- الصندوق المناسب للمساعدة: اللي على الخطة، وإلا الصدقات العامة
-- ------------------------------------------------------------
create or replace function aid_fund(p_plan uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select fund_id from aid_plans where id = p_plan),
    (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));
$$;

-- ------------------------------------------------------------
-- تسجيل التسليم — كامل أو جزئي، وبيخصم من الصندوق
-- النسخة القديمة (٤ معاملات) لازم تتشال، وإلا الاستدعاء يبقى ملخبط
-- ------------------------------------------------------------
drop function if exists deliver_aid(uuid, uuid, timestamptz, text);

create or replace function deliver_aid(
  p_due uuid,
  p_by uuid default null,
  p_at timestamptz default now(),
  p_note text default null,
  p_amount numeric default null
) returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues; who uuid; pay numeric; rest numeric; fund uuid;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'تسجيل التسليم للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.status = 'delivered' then raise exception 'اتسلّم بالكامل بالفعل'; end if;

  -- الموزّع بيسجّل باسمه هو بس، والمدير يقدر يسجّل باسم حد تاني
  who := coalesce(p_by, auth.uid());
  if who <> auth.uid() and not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تقدر تسجّل التسليم باسمك انت بس';
  end if;
  if not exists (select 1 from profiles where id = who and deleted_at is null and is_active) then
    raise exception 'اللي سلّم لازم يكون عضو نشط';
  end if;

  rest := d.amount - d.paid_amount;

  -- مساعدة عينية (من غير مبلغ): بتتقفل من غير أي حركة فلوس
  if d.amount = 0 then
    update aid_dues
       set status = 'delivered', delivered_at = coalesce(p_at, now()),
           delivered_by = who, note = nullif(btrim(p_note), '')
     where id = p_due;
    return;
  end if;

  pay := coalesce(p_amount, rest);
  if pay <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if pay > rest then
    raise exception 'المبلغ أكبر من المتبقي (%)', to_char(rest, 'FM999999990.00');
  end if;

  fund := aid_fund(d.plan_id);
  if fund is null then raise exception 'مفيش صندوق متسجّل — ضيف صندوق الأول'; end if;

  -- ده السطر اللي بيخلّي رصيد الصندوق ينقص فعلًا
  insert into disbursements (fund_id, amount, kind, family_id, aid_due_id,
                             requested_by, paid_by, paid_at, created_by)
  values (fund, pay, 'monthly_aid', d.family_id, d.id,
          auth.uid(), who, coalesce(p_at, now()), auth.uid());

  update aid_dues
     set paid_amount = d.paid_amount + pay,
         fund_id = fund,
         status = case when d.paid_amount + pay >= d.amount then 'delivered'::delivery_status
                       else 'pending'::delivery_status end,
         delivered_at = coalesce(p_at, now()),
         delivered_by = who,
         note = nullif(btrim(p_note), '')
   where id = p_due;
end $$;

-- ------------------------------------------------------------
-- إلغاء تسليم: بيرجّع الفلوس للصندوق والاستحقاق لحالته
-- (الصرف مابيتحذفش — بيتلغي بسبب، زي كل الفلوس في المنصة)
-- ------------------------------------------------------------
create or replace function cancel_aid_delivery(p_due uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء التسليم للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.paid_amount = 0 and d.status <> 'delivered' then raise exception 'مفيش تسليم مسجّل عشان يتلغي'; end if;

  update disbursements set cancelled_reason = btrim(p_reason)
   where aid_due_id = p_due and cancelled_reason is null;

  update aid_dues
     set paid_amount = 0, status = 'pending', delivered_at = null, delivered_by = null,
         note = 'اتلغى التسليم: ' || btrim(p_reason)
   where id = p_due;
end $$;

-- ------------------------------------------------------------
-- الخطة الشهرية: القيد "خطة واحدة شغالة" يخص الشهري بس،
-- عشان المساعدات اللي لمرة واحدة ما تتمنعش
-- ------------------------------------------------------------
create or replace function save_aid_plan(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_due_day smallint default 1,
  p_fund uuid default null,
  p_note text default null,
  p_id uuid default null,
  p_start date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; fam families; starts date;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تخصيص المساعدات للمدير أو أمين الصندوق';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if fam.status <> 'approved' then
    raise exception 'الحالة لازم تكون معتمدة الأول عشان تتخصّصلها مساعدة';
  end if;
  if coalesce(p_amount, 0) < 0 then raise exception 'المبلغ مايصحّش يكون بالسالب'; end if;
  if coalesce(p_due_day, 1) not between 1 and 31 then raise exception 'يوم الاستحقاق من ١ لـ ٣١'; end if;

  starts := date_trunc('month', coalesce(p_start, current_date))::date;

  if p_id is null then
    if exists (select 1 from aid_plans
                where family_id = p_family and deleted_at is null
                  and status = 'active' and frequency = 'monthly') then
      raise exception 'الأسرة دي عندها خطة مساعدة شغالة — عدّلها أو أوقفها الأول';
    end if;
    insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note, start_date)
    values (p_family, p_type, coalesce(p_amount, 0), 'monthly', coalesce(p_due_day, 1),
            p_fund, nullif(btrim(p_note), ''), starts)
    returning id into pid;
  else
    update aid_plans
       set aid_type = p_type, amount = coalesce(p_amount, 0),
           due_day = coalesce(p_due_day, 1), fund_id = p_fund,
           note = nullif(btrim(p_note), ''),
           start_date = case when p_start is null then start_date else starts end,
           updated_at = now()
     where id = p_id and deleted_at is null
    returning id into pid;
    if pid is null then raise exception 'الخطة مش موجودة'; end if;
  end if;
  return pid;
end $$;

-- ------------------------------------------------------------
-- مساعدة لمرة واحدة: مش كل حالة ليها استحقاق شهري
-- بتتسجّل كخطة frequency = once (التوليد الشهري بيعدّيها)
-- ومعاها استحقاق واحد جاهز للتسليم
-- ------------------------------------------------------------
create or replace function add_one_off_aid(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_fund uuid default null,
  p_note text default null,
  p_date date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare fam families; pid uuid; did uuid; on_day date;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'صرف المساعدات للمدير أو أمين الصندوق';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if fam.status <> 'approved' then
    raise exception 'الحالة لازم تكون معتمدة الأول';
  end if;
  if coalesce(p_amount, 0) < 0 then raise exception 'المبلغ مايصحّش يكون بالسالب'; end if;

  on_day := coalesce(p_date, current_date);

  insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note,
                         start_date, end_date, status)
  values (p_family, p_type, coalesce(p_amount, 0), 'once', extract(day from on_day)::smallint,
          p_fund, nullif(btrim(p_note), ''), on_day, on_day, 'active')
  returning id into pid;

  insert into aid_dues (plan_id, family_id, period, due_date, amount)
  values (pid, p_family, to_char(on_day, 'YYYY-MM'), on_day, coalesce(p_amount, 0))
  returning id into did;

  return did;
end $$;

-- ------------------------------------------------------------
-- ملخص الشهر: بقى يفرّق بين المتسلّم كامل والمتسلّم جزء
-- ------------------------------------------------------------
create or replace function aid_month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'period', p_period,
    'families', (select count(*) from aid_dues where period = p_period and deleted_at is null),
    'due_total', (select coalesce(sum(amount), 0) from aid_dues where period = p_period and deleted_at is null),
    'delivered', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'delivered'),
    'delivered_total', (select coalesce(sum(paid_amount), 0) from aid_dues
                         where period = p_period and deleted_at is null),
    'partial', (select count(*) from aid_dues where period = p_period and deleted_at is null
                 and status = 'pending' and paid_amount > 0),
    'pending', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'pending'),
    'failed', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'failed'),
    'late', (select count(*) from aid_dues
              where period = p_period and deleted_at is null and status = 'pending' and due_date < current_date)
  );
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;


-- >>>>>>>>>> supabase/migrations/0021_store.sql
-- ============================================================
-- 0021: المخزن والموارد
--
-- الجمعية بيوصلها حاجات مش فلوس: ثلاجة، غسالة، كراتين، ملابس، دوا —
-- وساعات من ناس مش متسجّلين كمتبرعين أصلًا. وكان مفيش حتة تقول:
-- عندنا إيه دلوقتي، جه منين، وراح لمين.
--
-- items و stock_moves كانوا موجودين من 0001 ومحدش بيكتب فيهم.
-- هنا بيتكمّلوا: تصنيف للصنف، ومصدر للحركة (متبرع مسجّل أو اسم
-- مكتوب)، والصرف بيتربط بالأسرة. وكل الكتابة من دوال، فالرصيد
-- مايبقاش سالب ومفيش حركة من غير اسم صاحبها.
--
-- والموارد المالية مش محتاجة أي تسجيل جديد: التبرعات بتدخل من شاشة
-- المتبرعين والمساعدات بتخرج من شاشة المساعدات، فالأرصدة بتتحسب
-- لوحدها. الصفحة بتجمّع الاتنين في مكان واحد.
-- ============================================================

alter table items add column if not exists category text;
alter table items add column if not exists note text;
alter table items add column if not exists deleted_at timestamptz;
alter table items add column if not exists created_by uuid references auth.users(id) default auth.uid();

alter table stock_moves add column if not exists donor_id uuid references donors(id);
alter table stock_moves add column if not exists source_name text;
alter table stock_moves add column if not exists family_id uuid references families(id);
alter table stock_moves add column if not exists note text;
alter table stock_moves add column if not exists deleted_at timestamptz;
alter table stock_moves add column if not exists est_value numeric(12,2) not null default 0;

create index if not exists stock_item_idx on stock_moves (item_id, created_at desc);

-- القراءة: اللي ليه علاقة بالمخزن أو بالمراجعة
drop policy if exists item_read on items;
create policy item_read on items for select to authenticated
  using (deleted_at is null and is_member());
drop policy if exists stock_read on stock_moves;
create policy stock_read on stock_moves for select to authenticated
  using (deleted_at is null and has_any_role(
    array['admin','treasurer','auditor','distributor','supervisor']::app_role[]));

-- item_write كانت "for all" يعني بتشتغل على SELECT كمان، والسياسات
-- بتتجمع بـ OR — فالمدير كان هيفضل شايف الصنف المحذوف. الكتابة من
-- الدوال بس، فالسياسة دي مالهاش لزمة أصلًا.
drop policy if exists item_write on items;

-- مفيش سياسة كتابة: الدوال بس
drop trigger if exists stock_moves_no_delete on stock_moves;
create trigger stock_moves_no_delete before delete on stock_moves
  for each row execute function forbid_delete();

-- ------------------------------------------------------------
-- الصنف: اسمه ووحدته وتصنيفه وقيمته التقديرية
-- ------------------------------------------------------------
create or replace function save_item(
  p_name text,
  p_unit text default 'قطعة',
  p_category text default null,
  p_est_value numeric default 0,
  p_note text default null,
  p_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare iid uuid; nm text;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'المخزن للمدير أو أمين الصندوق أو الموزّع';
  end if;
  nm := btrim(coalesce(p_name, ''));
  if nm = '' then raise exception 'اكتب اسم الصنف'; end if;
  if coalesce(p_est_value, 0) < 0 then raise exception 'القيمة مايصحّش تكون بالسالب'; end if;
  if exists (select 1 from items i where i.deleted_at is null and ar_norm(i.name) = ar_norm(nm)
               and (p_id is null or i.id <> p_id)) then
    raise exception 'فيه صنف بنفس الاسم بالفعل';
  end if;

  if p_id is null then
    insert into items (name, unit, category, est_value, note)
    values (nm, coalesce(nullif(btrim(p_unit), ''), 'قطعة'), nullif(btrim(p_category), ''),
            coalesce(p_est_value, 0), nullif(btrim(p_note), ''))
    returning id into iid;
  else
    update items set name = nm, unit = coalesce(nullif(btrim(p_unit), ''), 'قطعة'),
                     category = nullif(btrim(p_category), ''),
                     est_value = coalesce(p_est_value, 0), note = nullif(btrim(p_note), '')
     where id = p_id and deleted_at is null
    returning id into iid;
    if iid is null then raise exception 'الصنف مش موجود'; end if;
  end if;
  return iid;
end $$;

-- ------------------------------------------------------------
-- استلام: تبرع عيني داخل المخزن
-- المصدر إما متبرع مسجّل أو اسم مكتوب — واحد منهم لازم
-- ------------------------------------------------------------
create or replace function stock_in(
  p_item uuid,
  p_qty numeric,
  p_donor uuid default null,
  p_source text default null,
  p_note text default null,
  p_value numeric default null,
  p_expires date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الاستلام للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;
  if p_donor is null and coalesce(btrim(p_source), '') = '' then
    raise exception 'اكتب مين تبرع بيها — متبرع مسجّل أو اسم';
  end if;
  if p_donor is not null and not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;

  insert into stock_moves (item_id, qty, direction, donor_id, source_name, note,
                           est_value, expires_on, ref_type)
  values (p_item, p_qty, 'in', p_donor, nullif(btrim(p_source), ''), nullif(btrim(p_note), ''),
          coalesce(p_value, it.est_value * p_qty), p_expires, 'donation')
  returning id into mid;
  return mid;
end $$;

-- ------------------------------------------------------------
-- صرف: خروج من المخزن لأسرة — والرصيد ماينفعش ينزل تحت الصفر
-- ------------------------------------------------------------
create or replace function stock_out(
  p_item uuid,
  p_qty numeric,
  p_family uuid default null,
  p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; have numeric; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الصرف من المخزن للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;

  select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
    from stock_moves where item_id = p_item and deleted_at is null;
  if p_qty > have then
    raise exception 'المتاح في المخزن % % بس', to_char(have, 'FM999999990.##'), it.unit;
  end if;
  if p_family is not null and not exists (select 1 from families where id = p_family and deleted_at is null) then
    raise exception 'الحالة مش موجودة';
  end if;

  insert into stock_moves (item_id, qty, direction, family_id, note, ref_type)
  values (p_item, p_qty, 'out', p_family, nullif(btrim(p_note), ''), 'aid')
  returning id into mid;
  return mid;
end $$;

-- إلغاء حركة اتسجّلت غلط (حذف ناعم — الرصيد بيترجع)
create or replace function cancel_stock_move(p_move uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m stock_moves; have numeric;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء حركة المخزن للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into m from stock_moves where id = p_move and deleted_at is null;
  if m.id is null then raise exception 'الحركة مش موجودة'; end if;

  -- لو هنلغي استلام، لازم الرصيد يفضل موجب بعده
  if m.direction = 'in' then
    select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
      from stock_moves where item_id = m.item_id and deleted_at is null and id <> p_move;
    if have < 0 then raise exception 'الكمية دي اتصرفت خلاص — مينفعش تلغي استلامها'; end if;
  end if;

  update stock_moves set deleted_at = now(), note = coalesce(note || ' · ', '') || 'اتلغت: ' || btrim(p_reason)
   where id = p_move;
end $$;

-- ------------------------------------------------------------
-- أرصدة المخزن
-- ------------------------------------------------------------
create or replace function stock_levels()
returns table (id uuid, name text, unit text, category text, est_value numeric,
               qty numeric, in_qty numeric, out_qty numeric, last_move timestamptz)
language sql stable security invoker set search_path = public as $$
  select i.id, i.name, i.unit, i.category, i.est_value,
         coalesce(sum(case when m.direction = 'in' then m.qty else -m.qty end), 0) as qty,
         coalesce(sum(case when m.direction = 'in' then m.qty else 0 end), 0) as in_qty,
         coalesce(sum(case when m.direction = 'out' then m.qty else 0 end), 0) as out_qty,
         max(m.created_at) as last_move
    from items i
    left join stock_moves m on m.item_id = i.id and m.deleted_at is null
   where i.deleted_at is null
   group by i.id, i.name, i.unit, i.category, i.est_value
   order by i.name;
$$;

-- ------------------------------------------------------------
-- ملخص الموارد: فلوس وعيني في مكان واحد
-- المنتظم = تبرع اتربط باستحقاق تعهد، واللي غيره لمرة واحدة
-- ------------------------------------------------------------
create or replace function resources_summary()
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'cash_total', (select coalesce(sum(balance), 0) from fund_balances),
    'funds', (select coalesce(json_agg(json_build_object(
                'name', name, 'kind', kind, 'balance', balance) order by name), '[]')
              from fund_balances),
    'donated_total', (select coalesce(sum(amount), 0) from donations where cancelled_reason is null),
    'spent_total', (select coalesce(sum(amount), 0) from disbursements where cancelled_reason is null),
    'regular_total', (select coalesce(sum(d.amount), 0) from donations d
                      where d.cancelled_reason is null
                        and exists (select 1 from donation_allocations a where a.donation_id = d.id)),
    'one_off_total', (select coalesce(sum(d.amount), 0) from donations d
                      where d.cancelled_reason is null
                        and not exists (select 1 from donation_allocations a where a.donation_id = d.id)),
    'regular_donors', (select count(distinct p.donor_id) from pledges p
                       where p.deleted_at is null and p.status = 'active'),
    'donors_total', (select count(*) from donors where deleted_at is null),
    'items_count', (select count(*) from items where deleted_at is null),
    'stock_value', (select coalesce(sum(x.qty * i.est_value), 0)
                    from items i join (
                      select item_id, sum(case when direction = 'in' then qty else -qty end) qty
                        from stock_moves where deleted_at is null group by item_id) x
                      on x.item_id = i.id
                    where i.deleted_at is null and x.qty > 0),
    'in_this_month', (select count(*) from stock_moves
                      where deleted_at is null and direction = 'in'
                        and created_at >= date_trunc('month', current_date))
  );
$$;

-- ------------------------------------------------------------
-- الصنف بقى نوع يتحذف ويرجع زي الباقي
-- ------------------------------------------------------------
create or replace function delete_record(p_entity text, p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare lbl text; n int; ts timestamptz := now(); have numeric;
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

  elsif p_entity = 'aid_plan' then
    select 'مساعدة — ' || f.head_name into lbl
      from aid_plans a join families f on f.id = a.family_id
     where a.id = p_id and a.deleted_at is null;
    if lbl is null then raise exception 'الخطة مش موجودة أو متحذوفة قبل كده'; end if;
    if exists (select 1 from aid_dues where plan_id = p_id and status = 'delivered' and deleted_at is null) then
      raise exception 'فيه مساعدات اتسلّمت على الخطة دي — أوقفها بدل ما تحذفها';
    end if;
    update aid_dues set deleted_at = ts where plan_id = p_id and deleted_at is null;
    update aid_plans set deleted_at = ts, status = 'stopped' where id = p_id;

  elsif p_entity = 'item' then
    select 'صنف — ' || name into lbl from items where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'الصنف مش موجود أو متحذوف قبل كده'; end if;
    select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
      from stock_moves where item_id = p_id and deleted_at is null;
    if have > 0 then raise exception 'لسه فيه كمية في المخزن — اصرفها الأول'; end if;
    update items set deleted_at = ts where id = p_id;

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
  elsif p_entity = 'aid_plan' then
    update aid_plans set deleted_at = null, status = 'active' where id = p_id;
    update aid_dues set deleted_at = null where plan_id = p_id and deleted_at = d.deleted_at;
  elsif p_entity = 'item' then
    update items set deleted_at = null where id = p_id;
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


-- >>>>>>>>>> supabase/migrations/0022_links_and_proof.sql
-- ============================================================
-- 0022: روابط الرئيسية + تصحيح استحقاق قديم + توثيق التسليم
--
-- ١) أرقام الرئيسية مكانش معاها المعرّفات، فمكنش ينفع تضغط على
--    «مرض مزمن» وتروح للحالات اللي فيها. بقت بترجّع id كمان.
--
-- ٢) لما تأجّل بداية المساعدة لشهر جاي، الاستحقاق اللي اتولّد قبل
--    كده للشهر الحالي كان بيفضل مفتوح ويظهر «متأخر» في الرئيسية.
--    دلوقتي أي استحقاق قبل شهر البداية — ولسه ماتسلّمش ولا جزء —
--    بيتشال مع التعديل.
--
-- ٣) توثيق التسليم: صورة إيصال أو استلام بتتربط بالاستحقاق نفسه،
--    بنفس جدول المستندات وبنفس حماية التخزين.
-- ============================================================

-- ------------------------------------------------------------
-- ١) معرّفات التصنيف والمنطقة في أرقام الرئيسية
-- ------------------------------------------------------------
create or replace function dashboard_stats() returns json
language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'families_total', (select count(*) from families where deleted_at is null),
    'by_status', (select coalesce(json_object_agg(status, n), '{}') from
                   (select status, count(*) n from families where deleted_at is null group by status) s),
    'by_category', (select coalesce(json_agg(json_build_object(
                      'id', c.id, 'name', c.name, 'count', x.n) order by x.n desc), '[]')
                    from (select fc.category_id, count(*) n from family_categories fc
                          join families f on f.id = fc.family_id
                          where f.status = 'approved' and f.deleted_at is null group by 1) x
                    join categories c on c.id = x.category_id),
    'by_area', (select coalesce(json_agg(json_build_object(
                  'id', a.id, 'name', a.name, 'count', x.n) order by x.n desc), '[]')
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
                    and status = 'approved' and next_review_at <= current_date),
    'aid_late', (select count(*) from aid_dues
                 where deleted_at is null and status = 'pending' and due_date < current_date),
    'aid_pending', (select count(*) from aid_dues
                    where deleted_at is null and status = 'pending' and due_date >= current_date),
    'aid_unplanned', (select count(*) from families f
                      where f.deleted_at is null and f.status = 'approved'
                        and not exists (select 1 from aid_plans p
                                        where p.family_id = f.id and p.deleted_at is null
                                          and p.status = 'active' and p.frequency = 'monthly'))
  );
$$;

-- ------------------------------------------------------------
-- ٢) تأجيل البداية بيشيل الاستحقاقات اللي قبلها
-- ------------------------------------------------------------
create or replace function save_aid_plan(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_due_day smallint default 1,
  p_fund uuid default null,
  p_note text default null,
  p_id uuid default null,
  p_start date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; fam families; starts date; cleared int;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تخصيص المساعدات للمدير أو أمين الصندوق';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if fam.status <> 'approved' then
    raise exception 'الحالة لازم تكون معتمدة الأول عشان تتخصّصلها مساعدة';
  end if;
  if coalesce(p_amount, 0) < 0 then raise exception 'المبلغ مايصحّش يكون بالسالب'; end if;
  if coalesce(p_due_day, 1) not between 1 and 31 then raise exception 'يوم الاستحقاق من ١ لـ ٣١'; end if;

  starts := date_trunc('month', coalesce(p_start, current_date))::date;

  if p_id is null then
    if exists (select 1 from aid_plans
                where family_id = p_family and deleted_at is null
                  and status = 'active' and frequency = 'monthly') then
      raise exception 'الأسرة دي عندها خطة مساعدة شغالة — عدّلها أو أوقفها الأول';
    end if;
    insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note, start_date)
    values (p_family, p_type, coalesce(p_amount, 0), 'monthly', coalesce(p_due_day, 1),
            p_fund, nullif(btrim(p_note), ''), starts)
    returning id into pid;
  else
    update aid_plans
       set aid_type = p_type, amount = coalesce(p_amount, 0),
           due_day = coalesce(p_due_day, 1), fund_id = p_fund,
           note = nullif(btrim(p_note), ''),
           start_date = case when p_start is null then start_date else starts end,
           updated_at = now()
     where id = p_id and deleted_at is null
    returning id into pid;
    if pid is null then raise exception 'الخطة مش موجودة'; end if;

    -- الاستحقاقات اللي بقت قبل بداية الخطة ومحصلش فيها أي تسليم
    -- مالهاش لازمة — وإلا هتفضل تظهر «متأخرة» في الرئيسية للأبد
    update aid_dues
       set deleted_at = now()
     where plan_id = pid and deleted_at is null
       and paid_amount = 0 and status <> 'delivered'
       and to_date(period || '-01', 'YYYY-MM-DD') < starts;
    get diagnostics cleared = row_count;

    -- والمبلغ أو اليوم لو اتغيّروا، الاستحقاق اللي لسه ماتحركش يتظبط عليهم
    update aid_dues d
       set amount = coalesce(p_amount, 0),
           due_date = (date_trunc('month', d.due_date)
                       + ((least(coalesce(p_due_day, 1),
                                 extract(day from (date_trunc('month', d.due_date)
                                                   + interval '1 month - 1 day'))::int)) - 1) * interval '1 day')::date
     where d.plan_id = pid and d.deleted_at is null
       and d.paid_amount = 0 and d.status = 'pending';
  end if;
  return pid;
end $$;

-- ------------------------------------------------------------
-- ٣) توثيق التسليم: صورة متربطة بالاستحقاق
-- ------------------------------------------------------------
create or replace function attach_aid_proof(p_due uuid, p_path text, p_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare did uuid;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'توثيق التسليم للمدير أو أمين الصندوق أو الموزّع';
  end if;
  if coalesce(btrim(p_path), '') = '' then raise exception 'الملف مترفعش'; end if;
  if not exists (select 1 from aid_dues where id = p_due and deleted_at is null) then
    raise exception 'الاستحقاق مش موجود';
  end if;

  insert into documents (owner_type, owner_id, kind, storage_path, file_name, is_sensitive)
  values ('aid_due', p_due, 'delivery_proof', btrim(p_path), nullif(btrim(p_name), ''), false)
  returning id into did;
  return did;
end $$;

-- الموزّع بيوثّق التسليم، فلازم يقدر يفتح اللي رفعه
drop policy if exists docs_read on storage.objects;
create policy docs_read on storage.objects for select to authenticated using (
  bucket_id = 'documents' and exists (
    select 1 from documents d
     where d.storage_path = storage.objects.name and d.deleted_at is null
       and ((d.owner_type = 'family' and can_see_family(d.owner_id)
             and (not d.is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
         or (d.owner_type <> 'family'
             and has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[])))
  ));

drop policy if exists docs_upload on storage.objects;
create policy docs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and has_any_role(array['admin','committee','supervisor','researcher','treasurer','distributor']::app_role[]));

drop policy if exists doc_read on documents;
create policy doc_read on documents for select to authenticated using (
  deleted_at is null and (
    (owner_type = 'family' and can_see_family(owner_id)
     and (not is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
    or (owner_type <> 'family'
        and has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[]))));

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;


-- >>>>>>>>>> supabase/migrations/0023_doc_size.sql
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


-- >>>>>>>>>> supabase/migrations/0024_purge.sql
-- ============================================================
-- 0024: الحذف النهائي من سلة المحذوفات
--
-- الحذف في المنصة ناعم عن قصد: السطر بيفضل عشان السجل والمراجعة.
-- بس ساعات بيبقى فيه سطر اتسجّل غلط ومحدش عايزه يفضل للأبد
-- (تجربة، أو بيانات اتكتبت خطأ)، فالمدير بقى يقدر يمسحه نهائي
-- من سلة المحذوفات.
--
-- الشروط اللي بتحمي السجل:
--  • المدير بس.
--  • السطر لازم يكون متحذوف (موجود في سلة المحذوفات).
--  • أي سطر عليه حركة فلوس — تبرع أو صرف — مابيتمسحش نهائي أبدًا.
--  • الأعضاء مابيتمسحوش نهائي: اسمهم مربوط بتصويت اللجنة وسجل
--    التدقيق، ومسحه بيكسر السجل.
--  • والمسح نفسه بيتسجّل في سلة المحذوفات (مين وإمتى).
-- ============================================================

alter table deletions add column if not exists purged_at timestamptz;
alter table deletions add column if not exists purged_by uuid references profiles(id);

-- ------------------------------------------------------------
-- forbid_delete بتمنع الحذف النهائي لجداول الفلوس. بتفضل زي ما هي
-- لكل الناس، وبتسمح جوه purge_record بس (الفلاج محلي للمعاملة
-- ومابيعيشش بعدها).
-- ------------------------------------------------------------
create or replace function forbid_delete() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('athar.purge', true), '') = 'on' then return old; end if;
  raise exception 'الحذف النهائي غير مسموح لهذا السجل — استخدم الإلغاء مع ذكر السبب';
end $$;

-- ------------------------------------------------------------
-- المسح النهائي
-- ------------------------------------------------------------
create or replace function purge_record(p_entity text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d deletions;
begin
  if not has_role('admin') then raise exception 'المسح النهائي للمدير بس'; end if;

  select * into d from deletions
   where entity = p_entity and row_id = p_id and restored_at is null and purged_at is null
   order by deleted_at desc limit 1;
  if d.id is null then raise exception 'السجل ده مش في المحذوفات'; end if;

  if p_entity = 'member' then
    raise exception 'الأعضاء مابيتمسحوش نهائي — اسمهم مربوط بالتصويت وسجل التدقيق';
  end if;

  perform set_config('athar.purge', 'on', true);

  if p_entity = 'family' then
    if exists (select 1 from disbursements where family_id = p_id) then
      raise exception 'فيه مساعدات اتصرفت للحالة دي — مينفعش تتمسح';
    end if;
    update tasks set family_id = null where family_id = p_id;
    update stock_moves set family_id = null where family_id = p_id;
    delete from approvals where request_id in
      (select id from approval_requests where entity_type = 'family' and entity_id = p_id);
    delete from approval_requests where entity_type = 'family' and entity_id = p_id;
    delete from aid_dues where family_id = p_id;
    delete from aid_plans where family_id = p_id;
    delete from assessments where family_id = p_id;
    delete from documents where owner_type = 'family' and owner_id = p_id;
    delete from family_categories where family_id = p_id;
    delete from family_members where family_id = p_id;
    delete from families where id = p_id;

  elsif p_entity = 'donor' then
    if exists (select 1 from donations where donor_id = p_id) then
      raise exception 'فيه تبرعات مسجّلة من المتبرع ده — مينفعش يتمسح';
    end if;
    delete from pledge_dues where pledge_id in (select id from pledges where donor_id = p_id);
    delete from pledges where donor_id = p_id;
    update stock_moves set donor_id = null where donor_id = p_id;
    delete from donors where id = p_id;

  elsif p_entity = 'aid_plan' then
    if exists (select 1 from aid_dues where plan_id = p_id and paid_amount > 0) then
      raise exception 'فيه مساعدات اتسلّمت على الخطة دي — مينفعش تتمسح';
    end if;
    delete from aid_dues where plan_id = p_id;
    delete from aid_plans where id = p_id;

  elsif p_entity = 'item' then
    if exists (select 1 from stock_moves where item_id = p_id) then
      raise exception 'فيه حركة مخزن على الصنف ده — مينفعش يتمسح';
    end if;
    delete from items where id = p_id;

  elsif p_entity = 'task' then
    delete from tasks where id = p_id;
  elsif p_entity = 'assessment' then
    delete from assessments where id = p_id;
  elsif p_entity = 'volunteer' then
    delete from volunteers where id = p_id;
  elsif p_entity = 'document' then
    delete from documents where id = p_id;
  elsif p_entity = 'category' then
    delete from family_categories where category_id = p_id;
    delete from categories where id = p_id;
  elsif p_entity = 'area' then
    if exists (select 1 from families where area_id = p_id) then
      raise exception 'فيه حالات مربوطة بالمنطقة دي — مينفعش تتمسح';
    end if;
    update profiles set area_id = null where area_id = p_id;
    update areas set parent_id = null where parent_id = p_id;
    delete from areas where id = p_id;
  else
    raise exception 'النوع ده مابيتمسحش نهائي: %', p_entity;
  end if;

  perform set_config('athar.purge', 'off', true);

  update deletions set purged_at = now(), purged_by = auth.uid() where id = d.id;
end $$;

-- سلة المحذوفات: اللي اتمسح نهائي مايظهرش
create or replace function deleted_records()
returns table (entity text, row_id uuid, label text, note text,
               deleted_at timestamptz, deleted_by_name text)
language sql stable security definer set search_path = public as $$
  select d.entity, d.row_id, d.label, d.note, d.deleted_at, p.full_name
    from deletions d left join profiles p on p.id = d.deleted_by
   where d.restored_at is null and d.purged_at is null
     and has_any_role(array['admin','auditor']::app_role[])
   order by d.deleted_at desc
   limit 200;
$$;

create or replace function restore_record(p_entity text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d deletions;
begin
  if not has_role('admin') then raise exception 'الاسترجاع للمدير بس'; end if;

  select * into d from deletions
   where entity = p_entity and row_id = p_id and restored_at is null and purged_at is null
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
  elsif p_entity = 'aid_plan' then
    update aid_plans set deleted_at = null, status = 'active' where id = p_id;
    update aid_dues set deleted_at = null where plan_id = p_id and deleted_at = d.deleted_at;
  elsif p_entity = 'item' then
    update items set deleted_at = null where id = p_id;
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


-- >>>>>>>>>> supabase/migrations/0025_money_complete.sql
-- ============================================================
-- 0025: قفل التبرعات والموارد والمخزن
--
-- اللي كان غلط (اتشاف من شاشة المتبرعين في الإنتاج):
--  • استحقاق الشهر مكانش بيتولّد غير بزرار أو بعد حفظ المتبرع، فالمتبرع
--    المنتظم القديم كان يفضل «لسه ما اتولّدش»، وأي تحصيل يتسجّل له
--    يروح «لمرة واحدة» ومايتحسبش في المحصّل.
--  • التعهد اللي اتوقف أو اتكرر كان بيسيب استحقاقه شغال، فالمستحق
--    والمتأخر بيطلعوا بأرقام ناس مش موجودين.
--  • تعديل مبلغ التعهد مابيعدّلش استحقاق الشهر.
--  • مفيش اختيار يبدأ التعهد من الشهر ده ولا اللي بعده.
--  • الملاحظات على المتبرع مابتتحفظش.
--  • حدود الشهر كانت بتوقيت جرينتش — تبرع الساعة ١ بالليل أول الشهر
--    كان بيتحسب على الشهر اللي فات.
--  • المخزن: الصرف مابيقولش راح لمين غير لو أسرة، ومفيش سجل حركة عام.
--  • الفلوس اللي بتيجي من برّه المتبرعين، والمصروفات العامة، مالهمش مكان.
--
-- القاعدة: كل حاجة بتتحسب من الصفوف نفسها، ومفيش رقم بيتكتب باليد.
-- ============================================================

-- ------------------------------------------------------------
-- التوقيت: الجمعية في مصر، فالشهر واليوم بتوقيت القاهرة
-- ------------------------------------------------------------
create or replace function athar_today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Cairo')::date $$;

create or replace function athar_period(p_ts timestamptz) returns text
language sql stable as $$ select to_char(p_ts at time zone 'Africa/Cairo', 'YYYY-MM') $$;

create or replace function period_first(p_period text) returns date
language sql immutable as $$ select to_date(p_period || '-01', 'YYYY-MM-DD') $$;

-- يوم الاستحقاق في شهر معيّن — والشهر القصير بياخد آخر يوم فيه
create or replace function due_date_for(p_period text, p_day int) returns date
language sql immutable as $$
  select period_first(p_period)
         + (least(greatest(coalesce(p_day, 1), 1),
                  extract(day from (period_first(p_period) + interval '1 month - 1 day'))::int) - 1)
$$;

-- ------------------------------------------------------------
-- أعمدة ناقصة
-- ------------------------------------------------------------
alter table donors add column if not exists notes text;

-- تبرع من حد مش متسجّل (فاعل خير، جهة) + ملاحظة على التحصيل
alter table donations add column if not exists source_name text;
alter table donations add column if not exists note text;
alter table donations drop constraint if exists donation_has_party;
alter table donations add constraint donation_has_party
  check (donor_id is not null or nullif(btrim(source_name), '') is not null);

-- المصروفات العامة (مش مساعدة لأسرة): الغرض وملاحظة
alter table disbursements add column if not exists purpose text;
alter table disbursements add column if not exists note text;

-- الاستحقاق اللي اتلغى لأن التعهد اتوقف أو بدايته اتأخرت.
-- مابيتمسحش (السجلات المالية مابتتمسحش)، بيتعلّم ملغي ويختفي من الحساب.
alter table pledge_dues add column if not exists voided_at timestamptz;

-- المخزن: الصرف لجهة أو شخص مش أسرة مسجّلة، ويوم الحركة الفعلي
alter table stock_moves add column if not exists recipient_name text;
alter table stock_moves add column if not exists moved_on date;
update stock_moves set moved_on = (created_at at time zone 'Africa/Cairo')::date where moved_on is null;
alter table stock_moves alter column moved_on set default athar_today();
alter table stock_moves alter column moved_on set not null;

create index if not exists pledge_dues_period_idx on pledge_dues (period) where voided_at is null;
create index if not exists donations_received_idx on donations (received_at);
create index if not exists stock_moves_family_idx on stock_moves (family_id) where family_id is not null;

-- ------------------------------------------------------------
-- توليد الاستحقاقات: دالة داخلية واحدة يستخدمها الكل
-- بتولّد كل شهر من بداية التعهد لحد p_upto، ولو الاستحقاق موجود
-- وملغي (التعهد رجع اتفعّل) بترجّعه — طالما مفيش عليه فلوس.
-- ------------------------------------------------------------
create or replace function _ensure_pledge_dues(p_upto text, p_pledge uuid default null, p_from text default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; pl pledges; m date; last_m date; per text;
begin
  for pl in select * from pledges
             where status = 'active' and deleted_at is null and frequency = 'monthly'
               and (p_pledge is null or id = p_pledge) loop
    m := greatest(date_trunc('month', pl.start_date)::date,
                  coalesce(period_first(p_from), date_trunc('month', pl.start_date)::date));
    last_m := period_first(p_upto);
    if pl.end_date is not null then last_m := least(last_m, date_trunc('month', pl.end_date)::date); end if;
    while m <= last_m loop
      per := to_char(m, 'YYYY-MM');
      insert into pledge_dues (pledge_id, period, due_date, expected_amount)
      values (pl.id, per, due_date_for(per, pl.due_day), pl.amount)
      on conflict (pledge_id, period) do update
         set voided_at = null, status = 'pending',
             expected_amount = excluded.expected_amount, due_date = excluded.due_date
       where pledge_dues.voided_at is not null and pledge_dues.paid_amount = 0;
      get diagnostics k = row_count;
      n := n + k;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function _ensure_pledge_dues(text, uuid, text) from public, anon, authenticated;

-- الشاشة بتناديها قبل ما تعرض المتبرعين: الشهر الحالي وما قبله بيتولّدوا لوحدهم
create or replace function ensure_pledge_dues()
returns int language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then return 0; end if;
  return _ensure_pledge_dues(athar_period(now()));
end $$;

-- الزرار القديم: شهر واحد لكل التعهدات النشطة (لسه شغال للتوافق)
create or replace function generate_month_dues(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; pl pledges;
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'توليد استحقاقات الشهر لمسؤول المتبرعين أو الخزينة';
  end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;
  for pl in select * from pledges
             where status = 'active' and deleted_at is null and frequency = 'monthly'
               and date_trunc('month', start_date)::date <= period_first(p_period)
               and (end_date is null or end_date >= period_first(p_period)) loop
    k := _ensure_pledge_dues(p_period, pl.id, p_period);
    n := n + k;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------
-- أي تغيير في التعهد بيظبط استحقاقاته — من الدالة أو من أي مكان
--  • وقف أو حذف: استحقاقات الشهر ده وما بعده اللي مافيهاش فلوس بتتلغي
--  • البداية اتأخرت: اللي قبلها ومافيهوش فلوس بيتلغي
--  • المبلغ أو اليوم اتغيّر: الشهر ده وما بعده بياخدوا الجديد
--    (الشهور اللي فاتت بتفضل زي ما اتسجّلت — ده تاريخ)
-- ------------------------------------------------------------
create or replace function pledge_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text := athar_period(now());
begin
  if new.status <> 'active' or new.deleted_at is not null then
    update pledge_dues set voided_at = now()
     where pledge_id = new.id and voided_at is null and paid_amount = 0
       and status in ('pending', 'late') and period >= cur;
    return new;
  end if;

  if new.start_date is distinct from old.start_date then
    update pledge_dues set voided_at = now()
     where pledge_id = new.id and voided_at is null and paid_amount = 0
       and status in ('pending', 'late') and period < to_char(new.start_date, 'YYYY-MM');
  end if;

  if new.amount is distinct from old.amount or new.due_day is distinct from old.due_day
     or new.start_date is distinct from old.start_date or old.status <> 'active'
     or old.deleted_at is not null then
    update pledge_dues pd
       set expected_amount = new.amount,
           due_date = due_date_for(pd.period, new.due_day),
           status = case when pd.status = 'waived' then 'waived'::due_status
                         when pd.paid_amount >= new.amount then 'paid'::due_status
                         when pd.paid_amount > 0 then 'partial'::due_status
                         else 'pending'::due_status end
     where pd.pledge_id = new.id and pd.voided_at is null and pd.period >= cur;
  end if;
  return new;
end $$;

drop trigger if exists pledge_sync on pledges;
create trigger pledge_sync after update on pledges
  for each row execute function pledge_sync();

-- ------------------------------------------------------------
-- تصليح البيانات الموجودة
-- ------------------------------------------------------------
-- ١) متبرع عنده أكتر من تعهد نشط: الأحدث بيفضل والباقي بيتوقف
update pledges p set status = 'stopped', end_date = coalesce(p.end_date, athar_today())
 where p.status = 'active' and p.deleted_at is null
   and exists (select 1 from pledges x
                where x.donor_id = p.donor_id and x.status = 'active' and x.deleted_at is null
                  and (x.created_at > p.created_at or (x.created_at = p.created_at and x.id > p.id)));

-- ومن هنا ورايح مايبقاش فيه غير تعهد نشط واحد للمتبرع
create unique index if not exists pledges_one_active on pledges (donor_id)
  where status = 'active' and deleted_at is null;

-- ٢) بداية التعهد بقت «شهر» — أول يوم فيه.
-- التعهد الشغال: بدايته = أقدم شهر اتولّد له فعلًا، ولو مالوش ولا شهر
-- يبقى الشهر الحالي (أو بدايته لو في المستقبل). كده التوليد التلقائي
-- مايخترعش متأخرات عن شهور محدش كان بيتابعها قبل كده.
update pledges p set start_date = coalesce(
    (select period_first(min(pd.period)) from pledge_dues pd
      where pd.pledge_id = p.id and pd.voided_at is null),
    greatest(date_trunc('month', p.start_date)::date, period_first(athar_period(now()))))
 where p.status = 'active' and p.deleted_at is null
   and p.start_date is distinct from coalesce(
    (select period_first(min(pd.period)) from pledge_dues pd
      where pd.pledge_id = p.id and pd.voided_at is null),
    greatest(date_trunc('month', p.start_date)::date, period_first(athar_period(now()))));
update pledges set start_date = date_trunc('month', start_date)::date
 where start_date <> date_trunc('month', start_date)::date;

-- ٣) استحقاقات تعهدات متوقفة أو محذوفة من الشهر ده وما بعده، ومافيهاش فلوس
update pledge_dues pd set voided_at = now()
  from pledges p
 where p.id = pd.pledge_id and pd.voided_at is null and pd.paid_amount = 0
   and pd.status in ('pending', 'late') and pd.period >= athar_period(now())
   and (p.status <> 'active' or p.deleted_at is not null);

-- ٤) استحقاقات الشهر ده وما بعده بتاخد مبلغ التعهد الحالي
update pledge_dues pd
   set expected_amount = p.amount,
       due_date = due_date_for(pd.period, p.due_day),
       status = case when pd.status = 'waived' then 'waived'::due_status
                     when pd.paid_amount >= p.amount then 'paid'::due_status
                     when pd.paid_amount > 0 then 'partial'::due_status
                     else 'pending'::due_status end
  from pledges p
 where p.id = pd.pledge_id and p.status = 'active' and p.deleted_at is null
   and pd.voided_at is null and pd.period >= athar_period(now())
   and (pd.expected_amount <> p.amount or pd.due_date <> due_date_for(pd.period, p.due_day));

-- ٥) الشهر الحالي يتولّد لكل التعهدات النشطة
select _ensure_pledge_dues(athar_period(now()));

-- ------------------------------------------------------------
-- حفظ المتبرع وتعهده في عملية واحدة
-- p_start: الشهر اللي التعهد بيبدأ منه (الحالي لو فاضي)
-- ------------------------------------------------------------
create or replace function save_donor(
  p_name text,
  p_phone text default null,
  p_notes text default null,
  p_monthly numeric default 0,
  p_due_day int default 1,
  p_money_type money_type default 'sadaqa',
  p_start text default null,
  p_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare did uuid; nm text; pl pledges; st date; fund uuid; pid uuid;
begin
  if not has_any_role(array['admin','donor_officer']::app_role[]) then
    raise exception 'إدارة المتبرعين لمسؤول المتبرعين أو المدير';
  end if;
  nm := btrim(coalesce(p_name, ''));
  if char_length(nm) < 2 then raise exception 'اكتب اسم المتبرع'; end if;

  if p_id is null then
    insert into donors (name, phone, notes, created_by)
    values (nm, nullif(btrim(p_phone), ''), nullif(btrim(p_notes), ''), auth.uid())
    returning id into did;
  else
    update donors set name = nm, phone = nullif(btrim(p_phone), ''), notes = nullif(btrim(p_notes), ''),
                      updated_at = now()
     where id = p_id and deleted_at is null
    returning id into did;
    if did is null then raise exception 'المتبرع مش موجود'; end if;
  end if;

  select * into pl from pledges where donor_id = did and status = 'active' and deleted_at is null;

  if coalesce(p_monthly, 0) > 0 then
    if coalesce(p_due_day, 0) not between 1 and 31 then raise exception 'يوم الاستحقاق من ١ لـ ٣١'; end if;
    if p_start is not null and p_start !~ '^\d{4}-\d{2}$' then raise exception 'شهر البداية مش مظبوط'; end if;
    st := period_first(coalesce(p_start, athar_period(now())));

    -- مينفعش تأخّر البداية بعد شهر اتحصّل عنه فلوس
    if pl.id is not null and exists (
         select 1 from pledge_dues where pledge_id = pl.id and voided_at is null
            and paid_amount > 0 and period < to_char(st, 'YYYY-MM')) then
      raise exception 'فيه تحصيل متسجّل عن شهر قبل %، فالبداية مينفعش تتأخر عنه', to_char(st, 'YYYY-MM');
    end if;

    fund := coalesce(
      (select id from funds where kind::text = p_money_type::text and deleted_at is null order by created_at limit 1),
      (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));

    if pl.id is null then
      insert into pledges (donor_id, amount, frequency, due_day, money_type, fund_id, start_date, created_by)
      values (did, p_monthly, 'monthly', p_due_day, p_money_type, fund, st, auth.uid())
      returning id into pid;
    else
      update pledges set amount = p_monthly, due_day = p_due_day, money_type = p_money_type,
                         fund_id = fund, start_date = st, end_date = null, updated_at = now()
       where id = pl.id;
      pid := pl.id;
    end if;
    perform _ensure_pledge_dues(athar_period(now()), pid);

  elsif pl.id is not null then
    update pledges set status = 'stopped', end_date = athar_today(), updated_at = now() where id = pl.id;
  end if;

  return did;
end $$;

-- ------------------------------------------------------------
-- تسجيل تحصيل
--  • p_period: الدفعة دي عن أنهي شهر (متأخر، الحالي، أو مقدّم لشهر جاي)
--  • p_due: نفس الفكرة بالاستحقاق نفسه (النسخة القديمة)
--  • من غير شهر = تبرع زيادة / لمرة واحدة
--  • أكتر من الباقي على الشهر؟ الباقي بيتقفل والزيادة بتتحسب تبرع زيادة
--  • من غير متبرع مسجّل؟ لازم اسم (p_source)
-- ------------------------------------------------------------
drop function if exists record_donation(uuid, numeric, pay_method, uuid, timestamptz, uuid);

create or replace function record_donation(
  p_donor uuid,
  p_amount numeric,
  p_method pay_method,
  p_due uuid default null,
  p_received_at timestamptz default now(),
  p_fund uuid default null,
  p_period text default null,
  p_source text default null,
  p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare d pledge_dues; pl pledges; fund uuid; don uuid; rest numeric; alloc numeric; at timestamptz;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تسجيل التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  at := coalesce(p_received_at, now());
  if (at at time zone 'Africa/Cairo')::date > athar_today() then
    raise exception 'تاريخ التحصيل مايصحّش يكون بعد النهارده';
  end if;

  if p_donor is null then
    if coalesce(btrim(p_source), '') = '' then raise exception 'اكتب مين اتبرع — متبرع مسجّل أو اسم'; end if;
    if p_due is not null or p_period is not null then
      raise exception 'الاستحقاق الشهري للمتبرعين المسجّلين بس';
    end if;
  elsif not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;

  if p_due is not null then
    select * into d from pledge_dues where id = p_due;
    if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
    select * into pl from pledges where id = d.pledge_id;
    if pl.donor_id <> p_donor then raise exception 'الاستحقاق ده لمتبرع تاني'; end if;
  elsif p_period is not null then
    if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;
    select * into pl from pledges where donor_id = p_donor and status = 'active' and deleted_at is null;
    if pl.id is null then raise exception 'المتبرع ده مالوش تعهد شهري — سجّلها تبرع لمرة واحدة'; end if;
    if p_period < to_char(pl.start_date, 'YYYY-MM') then
      raise exception 'التعهد بيبدأ من % — مينفعش تدفع عن شهر قبله', to_char(pl.start_date, 'YYYY-MM');
    end if;
    -- دفع مقدّم لشهر لسه ماجاش: الاستحقاق بيتعمل دلوقتي
    perform _ensure_pledge_dues(p_period, pl.id, p_period);
    select * into d from pledge_dues where pledge_id = pl.id and period = p_period;
    if d.id is null then raise exception 'مفيش استحقاق للتعهد ده عن شهر %', p_period; end if;
  end if;

  if d.id is not null then
    if d.voided_at is not null then raise exception 'الاستحقاق ده اتلغى مع إيقاف التعهد'; end if;
    if d.status = 'paid' then raise exception 'الاستحقاق ده متحصّل بالكامل'; end if;
    fund := pl.fund_id;
  end if;

  if p_fund is not null and not exists (select 1 from funds where id = p_fund and deleted_at is null) then
    raise exception 'الصندوق مش موجود';
  end if;
  fund := coalesce(fund, p_fund,
    (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));
  if fund is null then raise exception 'مفيش صندوق متسجّل — ضيف صندوق من الإعدادات'; end if;

  insert into donations (donor_id, amount, method, received_at, received_by, fund_id, created_by,
                         source_name, note)
  values (p_donor, p_amount, p_method, at, auth.uid(), fund, auth.uid(),
          case when p_donor is null then btrim(p_source) end, nullif(btrim(p_note), ''))
  returning id into don;

  if d.id is not null then
    rest := greatest(d.expected_amount - d.paid_amount, 0);
    alloc := least(p_amount, rest);
    if alloc > 0 then
      insert into donation_allocations (donation_id, due_id, amount) values (don, d.id, alloc);
      update pledge_dues
         set paid_amount = d.paid_amount + alloc,
             status = case when d.paid_amount + alloc >= d.expected_amount then 'paid'::due_status
                           else 'partial'::due_status end
       where id = d.id;
    end if;
  end if;

  return don;
end $$;

-- ------------------------------------------------------------
-- إلغاء تحصيل: المبلغ بيرجع على الاستحقاق — ولو التعهد اتوقف من
-- ساعتها، الاستحقاق اللي فضي بيتلغي بدل ما يفضل «متأخر» على الفاضي
-- ------------------------------------------------------------
create or replace function cancel_donation(p_donation uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare don donations; a donation_allocations; paid numeric; d pledge_dues; pl pledges;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into don from donations where id = p_donation;
  if don.id is null then raise exception 'التحصيل مش موجود'; end if;
  if don.cancelled_reason is not null then raise exception 'ملغي بالفعل'; end if;

  update donations set cancelled_reason = btrim(p_reason) where id = p_donation;

  for a in select * from donation_allocations where donation_id = p_donation loop
    select * into d from pledge_dues where id = a.due_id;
    select * into pl from pledges where id = d.pledge_id;
    paid := greatest(0, d.paid_amount - a.amount);
    update pledge_dues
       set paid_amount = paid,
           status = case when paid <= 0 then 'pending'::due_status
                         when paid >= d.expected_amount then 'paid'::due_status
                         else 'partial'::due_status end,
           voided_at = case when paid <= 0 and d.period >= athar_period(now())
                              and (pl.status <> 'active' or pl.deleted_at is not null)
                            then now() end
     where id = a.due_id;
  end loop;
end $$;

-- الإعفاء وإلغاؤه
create or replace function waive_due(p_due uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'إعفاء الاستحقاق لمسؤول المتبرعين أو الخزينة';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الإعفاء'; end if;
  if not exists (select 1 from pledge_dues where id = p_due and voided_at is null) then
    raise exception 'الاستحقاق مش موجود';
  end if;
  if exists (select 1 from pledge_dues where id = p_due and paid_amount > 0) then
    raise exception 'الاستحقاق ده متحصّل منه جزء — الغي التحصيل الأول';
  end if;
  update pledge_dues set status = 'waived' where id = p_due;
end $$;

create or replace function unwaive_due(p_due uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'الإعفاء لمسؤول المتبرعين أو الخزينة';
  end if;
  update pledge_dues set status = 'pending' where id = p_due and status = 'waived' and voided_at is null;
  if not found then raise exception 'الشهر ده مش معفى'; end if;
end $$;

-- ------------------------------------------------------------
-- كشف المتبرعين لشهر: المتبرع + تعهده + استحقاق الشهر + اللي دفعه
-- فعلًا الشهر ده + المتأخرات — في استدعاء واحد
-- (security invoker: الصلاحيات من الـ RLS نفسها)
-- ------------------------------------------------------------
create or replace function donors_month(p_period text, p_q text default null)
returns json language sql stable security invoker set search_path = public as $$
  with q as (
    select nullif(btrim(coalesce(p_q, '')), '') s,
           regexp_replace(coalesce(p_q, ''), '\D', '', 'g') digits
  ),
  ds as (
    select d.* from donors d, q
     where d.deleted_at is null
       and (q.s is null
            or ar_norm(d.name) like '%' || ar_norm(q.s) || '%'
            or (char_length(q.digits) >= 3 and coalesce(d.phone, '') like '%' || q.digits || '%'))
  ),
  pl as (
    select p.* from pledges p join ds on ds.id = p.donor_id
     where p.status = 'active' and p.deleted_at is null
  ),
  dues as (
    select pd.*, pl.donor_id from pledge_dues pd join pl on pl.id = pd.pledge_id
     where pd.voided_at is null
  ),
  paid as (
    select x.donor_id, sum(x.amount) total, count(*) n, max(x.received_at) last_at
      from donations x join ds on ds.id = x.donor_id
     where x.cancelled_reason is null and athar_period(x.received_at) = p_period
     group by x.donor_id
  )
  select coalesce(json_agg(r order by r.name), '[]') from (
    select ds.id, ds.name, ds.phone, ds.notes, ds.created_at,
      (select row_to_json(p) from (
         select pl.id, pl.donor_id, pl.amount, pl.due_day, pl.money_type,
                to_char(pl.start_date, 'YYYY-MM') start_period, pl.status
           from pl where pl.donor_id = ds.id) p) pledge,
      (select row_to_json(x) from (
         select dues.id, dues.pledge_id, dues.period, dues.due_date, dues.expected_amount,
                dues.paid_amount, dues.status
           from dues where dues.donor_id = ds.id and dues.period = p_period) x) due,
      (select coalesce(json_agg(o order by o.period), '[]') from (
         select dues.id, dues.pledge_id, dues.period, dues.due_date, dues.expected_amount,
                dues.paid_amount, dues.status
           from dues where dues.donor_id = ds.id and dues.status in ('pending', 'partial')) o) open_dues,
      coalesce((select sum(dues.expected_amount - dues.paid_amount) from dues
                 where dues.donor_id = ds.id and dues.status in ('pending', 'partial')
                   and dues.period < p_period), 0) arrears,
      coalesce(paid.total, 0) month_paid,
      coalesce(paid.n, 0) month_count,
      paid.last_at month_last_at
    from ds left join paid on paid.donor_id = ds.id
  ) r;
$$;

-- ------------------------------------------------------------
-- ملخص الشهر
--  expected/collected: استحقاقات الشهر ده واللي اتدفع عنها (في أي وقت)
--  received: كل اللي دخل فعلًا في الشهر ده (بتاريخ الاستلام)
--    = for_this_month + for_other_months (متأخرات أو مقدّم) + one_off
-- ------------------------------------------------------------
create or replace function month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  with dues as (
    select pd.* from pledge_dues pd join pledges p on p.id = pd.pledge_id
     where pd.voided_at is null and p.deleted_at is null
  ),
  cur as (select * from dues where period = p_period),
  dons as (
    select d.* from donations d
     where d.cancelled_reason is null and athar_period(d.received_at) = p_period
  ),
  alloc as (
    select a.amount, pd.period
      from donation_allocations a
      join dons on dons.id = a.donation_id
      join pledge_dues pd on pd.id = a.due_id
  )
  select json_build_object(
    'period', p_period,
    'expected', coalesce((select sum(expected_amount) from cur where status <> 'waived'), 0),
    'collected', coalesce((select sum(paid_amount) from cur), 0),
    'received', coalesce((select sum(amount) from dons), 0),
    'for_this_month', coalesce((select sum(amount) from alloc where period = p_period), 0),
    'for_other_months', coalesce((select sum(amount) from alloc where period <> p_period), 0),
    'one_off', coalesce((select sum(amount) from dons), 0) - coalesce((select sum(amount) from alloc), 0),
    'arrears', coalesce((select sum(expected_amount - paid_amount) from dues
                          where period < p_period and status in ('pending', 'partial')), 0),
    'donors_total', (select count(*) from donors where deleted_at is null),
    'dues_total', (select count(*) from cur),
    'dues_paid', (select count(*) from cur where status = 'paid'),
    'dues_partial', (select count(*) from cur where status = 'partial'),
    'dues_pending', (select count(*) from cur where status = 'pending'),
    'dues_waived', (select count(*) from cur where status = 'waived'),
    'late', (select count(*) from cur where status in ('pending', 'partial') and due_date < athar_today())
  );
$$;

-- ------------------------------------------------------------
-- سجل التحصيل لشهر + تفاصيل تحصيل واحد (للإيصال)
-- ------------------------------------------------------------
create or replace function donation_rows(p_period text default null, p_id uuid default null)
returns json language sql stable security invoker set search_path = public as $$
  select coalesce(json_agg(r order by r.received_at desc, r.receipt_no desc), '[]') from (
    select d.id, d.donor_id, coalesce(dn.name, d.source_name, '—') donor_name, d.source_name,
           d.amount, d.method, d.received_at, d.receipt_no, d.cancelled_reason, d.note,
           d.received_by, f.name fund_name, f.kind fund_kind,
           (select coalesce(json_agg(json_build_object('period', pd.period, 'amount', a.amount)
                                     order by pd.period), '[]')
              from donation_allocations a join pledge_dues pd on pd.id = a.due_id
             where a.donation_id = d.id) allocations
      from donations d
      left join donors dn on dn.id = d.donor_id
      left join funds f on f.id = d.fund_id
     where (p_id is null or d.id = p_id)
       and (p_period is null or athar_period(d.received_at) = p_period)
       and (p_id is not null or p_period is not null)
  ) r;
$$;

-- ------------------------------------------------------------
-- كشف حساب متبرع: كل شهر عليه (من كل تعهداته) وكل دفعة دفعها
-- ------------------------------------------------------------
create or replace function donor_statement(p_donor uuid)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'dues', (select coalesce(json_agg(x order by x.period desc), '[]') from (
       select pd.id, pd.pledge_id, pd.period, pd.due_date, pd.expected_amount, pd.paid_amount, pd.status,
              p.status = 'active' pledge_active
         from pledge_dues pd join pledges p on p.id = pd.pledge_id
        where p.donor_id = p_donor and p.deleted_at is null and pd.voided_at is null) x),
    'donations', (select coalesce(json_agg(y order by y.received_at desc), '[]') from (
       select d.id, d.amount, d.method, d.received_at, d.receipt_no, d.cancelled_reason, d.note,
              f.name fund_name,
              (select coalesce(json_agg(json_build_object('period', pd.period, 'amount', a.amount)
                                        order by pd.period), '[]')
                 from donation_allocations a join pledge_dues pd on pd.id = a.due_id
                where a.donation_id = d.id) allocations
         from donations d left join funds f on f.id = d.fund_id
        where d.donor_id = p_donor) y)
  );
$$;

-- ------------------------------------------------------------
-- المصروفات العامة (شراء، إيجار، نقل…) — المساعدات للأسر ليها شاشتها
-- ------------------------------------------------------------
create or replace function record_expense(
  p_fund uuid,
  p_amount numeric,
  p_purpose text,
  p_payee text default null,
  p_paid_at timestamptz default now(),
  p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare xid uuid; at timestamptz;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'المصروفات للمدير أو أمين الصندوق';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if coalesce(btrim(p_purpose), '') = '' then raise exception 'اكتب الفلوس اتصرفت في إيه'; end if;
  if p_fund is null or not exists (select 1 from funds where id = p_fund and deleted_at is null) then
    raise exception 'اختار الصندوق اللي هيتصرف منه';
  end if;
  at := coalesce(p_paid_at, now());
  if (at at time zone 'Africa/Cairo')::date > athar_today() then
    raise exception 'تاريخ الصرف مايصحّش يكون بعد النهارده';
  end if;
  insert into disbursements (fund_id, amount, kind, payee_name, purpose, note,
                             requested_by, paid_by, paid_at, created_by)
  values (p_fund, p_amount, 'expense', nullif(btrim(p_payee), ''), btrim(p_purpose), nullif(btrim(p_note), ''),
          auth.uid(), auth.uid(), at, auth.uid())
  returning id into xid;
  return xid;
end $$;

create or replace function cancel_expense(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء المصروف للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  update disbursements set cancelled_reason = btrim(p_reason)
   where id = p_id and kind = 'expense' and cancelled_reason is null;
  if not found then raise exception 'المصروف مش موجود أو ملغي بالفعل'; end if;
end $$;

-- ------------------------------------------------------------
-- حركة الفلوس لشهر: كل اللي دخل وكل اللي خرج، ومنين ولمين
-- ------------------------------------------------------------
create or replace function money_moves(p_period text)
returns json language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not has_any_role(array['admin','treasurer','auditor']::app_role[]) then
    return json_build_object('rows', '[]'::json, 'in_total', 0, 'out_total', 0);
  end if;
  with mv as (
    select d.id, 'in' dir, d.received_at at_ts, d.amount, f.name fund_name,
           coalesce(dn.name, d.source_name, '—') party,
           case when exists (select 1 from donation_allocations a where a.donation_id = d.id)
                then 'تحصيل تعهد' else 'تبرع' end detail,
           d.receipt_no, d.cancelled_reason, 'donation' kind, null::uuid family_id, d.note
      from donations d
      left join donors dn on dn.id = d.donor_id
      left join funds f on f.id = d.fund_id
     where athar_period(d.received_at) = p_period
    union all
    select x.id, 'out', coalesce(x.paid_at, x.created_at), x.amount, f.name,
           coalesce(fa.head_name, x.payee_name, '—'),
           case when x.kind = 'expense' then coalesce(x.purpose, 'مصروف')
                when ad.period is not null then 'مساعدة ' || ad.period
                else 'مساعدة' end,
           null, x.cancelled_reason, x.kind, x.family_id, x.note
      from disbursements x
      left join funds f on f.id = x.fund_id
      left join families fa on fa.id = x.family_id
      left join aid_dues ad on ad.id = x.aid_due_id
     where athar_period(coalesce(x.paid_at, x.created_at)) = p_period
  )
  select json_build_object(
    'rows', coalesce((select json_agg(mv order by at_ts desc) from mv), '[]'),
    'in_total', coalesce((select sum(amount) from mv where dir = 'in' and cancelled_reason is null), 0),
    'out_total', coalesce((select sum(amount) from mv where dir = 'out' and cancelled_reason is null), 0)
  ) into r;
  return r;
end $$;

-- ------------------------------------------------------------
-- ملخص الموارد
--  المنتظم = الجزء اللي اتربط باستحقاق تعهد · والباقي لمرة واحدة/زيادة
-- ------------------------------------------------------------
create or replace function resources_summary()
returns json language sql stable security invoker set search_path = public as $$
  with live as (select * from donations where cancelled_reason is null),
  reg as (select coalesce(sum(a.amount), 0) v from donation_allocations a join live on live.id = a.donation_id),
  outx as (select * from disbursements where cancelled_reason is null)
  select json_build_object(
    'cash_total', (select coalesce(sum(balance), 0) from fund_balances),
    'funds', (select coalesce(json_agg(json_build_object(
                'id', id, 'name', name, 'kind', kind, 'balance', balance) order by name), '[]')
              from fund_balances),
    'donated_total', (select coalesce(sum(amount), 0) from live),
    'spent_total', (select coalesce(sum(amount), 0) from outx),
    'aid_total', (select coalesce(sum(amount), 0) from outx where kind <> 'expense'),
    'expenses_total', (select coalesce(sum(amount), 0) from outx where kind = 'expense'),
    'regular_total', (select v from reg),
    'one_off_total', (select coalesce(sum(amount), 0) from live) - (select v from reg),
    'outside_total', (select coalesce(sum(amount), 0) from live where donor_id is null),
    'regular_donors', (select count(distinct p.donor_id) from pledges p
                       join donors d on d.id = p.donor_id and d.deleted_at is null
                       where p.deleted_at is null and p.status = 'active'),
    'donors_total', (select count(*) from donors where deleted_at is null),
    'items_count', (select count(*) from items where deleted_at is null),
    'stock_value', (select coalesce(sum(x.qty * i.est_value), 0)
                    from items i join (
                      select item_id, sum(case when direction = 'in' then qty else -qty end) qty
                        from stock_moves where deleted_at is null group by item_id) x
                      on x.item_id = i.id
                    where i.deleted_at is null and x.qty > 0),
    'in_this_month', (select count(*) from stock_moves
                      where deleted_at is null and direction = 'in'
                        and to_char(moved_on, 'YYYY-MM') = athar_period(now()))
  );
$$;

-- ------------------------------------------------------------
-- المخزن: الاستلام والصرف بيوم الحركة، والصرف لازم يقول لمين
-- ------------------------------------------------------------
drop function if exists stock_in(uuid, numeric, uuid, text, text, numeric, date);
create or replace function stock_in(
  p_item uuid,
  p_qty numeric,
  p_donor uuid default null,
  p_source text default null,
  p_note text default null,
  p_value numeric default null,
  p_expires date default null,
  p_on date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الاستلام للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;
  if coalesce(p_value, 0) < 0 then raise exception 'القيمة مايصحّش تكون بالسالب'; end if;
  if p_donor is null and coalesce(btrim(p_source), '') = '' then
    raise exception 'اكتب مين تبرع بيها — متبرع مسجّل أو اسم';
  end if;
  if p_donor is not null and not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;
  if p_on is not null and p_on > athar_today() then raise exception 'تاريخ الاستلام مايصحّش يكون بعد النهارده'; end if;

  insert into stock_moves (item_id, qty, direction, donor_id, source_name, note,
                           est_value, expires_on, ref_type, moved_on, created_by)
  values (p_item, p_qty, 'in', p_donor, case when p_donor is null then nullif(btrim(p_source), '') end,
          nullif(btrim(p_note), ''), coalesce(p_value, it.est_value * p_qty), p_expires, 'donation',
          coalesce(p_on, athar_today()), auth.uid())
  returning id into mid;
  return mid;
end $$;

drop function if exists stock_out(uuid, numeric, uuid, text);
create or replace function stock_out(
  p_item uuid,
  p_qty numeric,
  p_family uuid default null,
  p_note text default null,
  p_recipient text default null,
  p_on date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; have numeric; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الصرف من المخزن للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;
  if p_family is null and coalesce(btrim(p_recipient), '') = '' then
    raise exception 'اكتب الصرف راح لمين — أسرة مسجّلة أو اسم الجهة/الشخص';
  end if;
  if p_family is not null and not exists (select 1 from families where id = p_family and deleted_at is null) then
    raise exception 'الحالة مش موجودة';
  end if;
  if p_on is not null and p_on > athar_today() then raise exception 'تاريخ الصرف مايصحّش يكون بعد النهارده'; end if;

  -- القفل على الصنف عشان صرفين في نفس اللحظة مايعدّوش الرصيد
  perform 1 from items where id = p_item for update;
  select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
    from stock_moves where item_id = p_item and deleted_at is null;
  if p_qty > have then
    raise exception 'المتاح في المخزن % % بس', to_char(have, 'FM999999990.##'), it.unit;
  end if;

  insert into stock_moves (item_id, qty, direction, family_id, recipient_name, note, ref_type,
                           est_value, moved_on, created_by)
  values (p_item, p_qty, 'out', p_family,
          case when p_family is null then btrim(p_recipient) end,
          nullif(btrim(p_note), ''), 'aid', round(it.est_value * p_qty, 2),
          coalesce(p_on, athar_today()), auth.uid())
  returning id into mid;
  return mid;
end $$;

-- ------------------------------------------------------------
-- سجل حركة المخزن: صنف واحد، أو أسرة واحدة، أو شهر — بالأسماء
-- الحركات الملغية بتظهر متعلّمة، مش بتختفي
-- ------------------------------------------------------------
create or replace function stock_moves_list(
  p_item uuid default null,
  p_family uuid default null,
  p_period text default null,
  p_limit int default 300
) returns json language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not (has_any_role(array['admin','treasurer','auditor','distributor','supervisor']::app_role[])
          or (p_family is not null and p_item is null and can_see_family(p_family))) then
    return '[]'::json;
  end if;
  select coalesce(json_agg(x order by x.moved_on desc, x.created_at desc), '[]') into r from (
    select m.id, m.item_id, i.name item_name, i.unit, i.category, m.qty, m.direction, m.moved_on,
           m.created_at, pr.full_name created_by_name, m.donor_id, dn.name donor_name, m.source_name,
           m.family_id, f.head_name family_name, f.code family_code, m.recipient_name, m.note,
           m.est_value, m.deleted_at is not null cancelled
      from stock_moves m
      join items i on i.id = m.item_id
      left join profiles pr on pr.id = m.created_by
      left join donors dn on dn.id = m.donor_id
      left join families f on f.id = m.family_id
     where (p_item is null or m.item_id = p_item)
       and (p_family is null or m.family_id = p_family)
       and (p_period is null or to_char(m.moved_on, 'YYYY-MM') = p_period)
     order by m.moved_on desc, m.created_at desc
     limit greatest(1, least(coalesce(p_limit, 300), 1000))
  ) x;
  return r;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function _ensure_pledge_dues(text, uuid, text) from authenticated;
grant execute on function needs_setup() to anon;


-- >>>>>>>>>> supabase/migrations/0026_documents_export.sql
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


-- >>>>>>>>>> supabase/migrations/0027_spouse_children.sql
-- ============================================================
-- 0027: بيانات الزوج/الزوجة + الرقم القومي لكل فرد + البحث فيهم
--  * families.spouse_name / spouse_national_id
--  * family_members.national_id
--  * البحث العادي بيلاقي الأسرة باسم الزوج، أو باسم أي فرد، أو برقمه القومي
--    (search_name بقى يشمل اسم الزوج، و search_kids بيتحدّث تلقائي من trigger الدرجة)
-- ============================================================
alter table families add column if not exists spouse_name text;
alter table families add column if not exists spouse_national_id text;
alter table family_members add column if not exists national_id text;

alter table families drop constraint if exists families_spouse_nid_chk;
alter table families add constraint families_spouse_nid_chk
  check (spouse_national_id is null or spouse_national_id ~ '^[0-9]{14}$');
alter table family_members drop constraint if exists family_members_nid_chk;
alter table family_members add constraint family_members_nid_chk
  check (national_id is null or national_id ~ '^[0-9]{14}$');

-- search_name: اسم رب الأسرة + اسم الزوج (عمود متولّد، فلازم يتعاد تعريفه)
drop index if exists families_search_name_trgm;
alter table families drop column if exists search_name;
alter table families add column search_name text
  generated always as (ar_norm(head_name || ' ' || coalesce(spouse_name, ''))) stored;
create index if not exists families_search_name_trgm on families using gin (search_name gin_trgm_ops);

-- search_kids: أسماء وأرقام قومية أفراد الأسرة (غير المحذوفين)
alter table families add column if not exists search_kids text not null default '';
create index if not exists families_search_kids_trgm on families using gin (search_kids gin_trgm_ops);

-- نفس trigger الدرجة (0004) + تحديث search_kids.
-- تعديل أي فرد بيلمس سطر الأسرة (fm_score)، فالعمود بيتحدّث لوحده.
create or replace function families_score() returns trigger
language plpgsql security definer set search_path = public as $$
declare codes text[]; orphans int;
begin
  select coalesce(array_agg(c.code), '{}') into codes
    from family_categories fc join categories c on c.id = fc.category_id
   where fc.family_id = new.id;
  select count(*) into orphans from family_members
   where family_id = new.id and is_orphan and deleted_at is null;
  new.need_score := compute_need_score(new.monthly_income, new.members_count, new.housing,
                                       new.rent, new.has_provider, codes, orphans);
  new.search_kids := coalesce((
    select string_agg(btrim(ar_norm(m.name) || ' ' || coalesce(m.national_id, '')), ' ')
      from family_members m where m.family_id = new.id and m.deleted_at is null), '');
  return new;
end $$;

-- تعبئة الأسر اللي عندها أفراد من الأول (من غير ما نملا سجل التدقيق بتعديلات وهمية)
alter table families disable trigger families_audit;
update families f set need_score = f.need_score
 where exists (select 1 from family_members m where m.family_id = f.id and m.deleted_at is null);
alter table families enable trigger families_audit;


-- >>>>>>>>>> supabase/migrations/0028_spouse_status_gender_order.sql
-- ============================================================
-- 0028: حالة الزوج/الزوجة + نوع الفرد + ترتيب المولود
--  * families.spouse_status: present (موجود) | deceased (متوفى) | divorced (مطلق) | absent (غائب)
--    — للأرامل والمطلقات اللي عندهم أيتام: اسم الزوج المتوفى/المطلق + حالته
--  * family_members.gender: male | female  (بيتعبّى من صلة القرابة للأفراد الموجودين)
--  * family_members.birth_order: ترتيب الميلاد (1 = المولود الأول)
-- الملف بيضيف أعمدة بس، ومفيهوش حذف بيانات.
-- ============================================================
alter table families add column if not exists spouse_status text;
alter table families drop constraint if exists families_spouse_status_chk;
alter table families add constraint families_spouse_status_chk
  check (spouse_status is null or spouse_status in ('present', 'deceased', 'divorced', 'absent'));

alter table family_members add column if not exists gender text;
alter table family_members drop constraint if exists family_members_gender_chk;
alter table family_members add constraint family_members_gender_chk
  check (gender is null or gender in ('male', 'female'));

alter table family_members add column if not exists birth_order smallint;
alter table family_members drop constraint if exists family_members_birth_order_chk;
alter table family_members add constraint family_members_birth_order_chk
  check (birth_order is null or birth_order between 1 and 30);

-- تعبئة النوع للأفراد الموجودين من صلة القرابة (ابن/أخ/الزوج/الأب/جد = ذكر، ابنة/أخت/الزوجة/الأم/جدة = أنثى)
-- من غير ما نملا سجل التدقيق بتعديلات وهمية
alter table family_members disable trigger family_members_audit;
alter table families disable trigger families_audit;
update family_members set gender = 'male'
 where gender is null and deleted_at is null and relation in ('ابن', 'أخ', 'الزوج', 'الأب', 'جد');
update family_members set gender = 'female'
 where gender is null and deleted_at is null and relation in ('ابنة', 'أخت', 'الزوجة', 'الأم', 'جدة');
alter table families enable trigger families_audit;
alter table family_members enable trigger family_members_audit;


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
