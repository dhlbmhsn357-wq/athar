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
