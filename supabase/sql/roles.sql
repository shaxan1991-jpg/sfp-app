-- Test project only. Requires test-schema.sql. Access from the service RPC only.
alter table sfp_test.employees
  add column code text unique not null check(code ~ '^T[0-9]{2,4}$'),
  add column team text not null check(team in ('IQOS','B&B'));

create table sfp_test.members (
  subject text primary key check(subject ~ '^(lab:[a-f0-9]{64}|tg:[0-9]+:[0-9]+)$'),
  kind text not null check(kind in ('ADMIN','OBSERVER','HOSTESS')),
  employee_id uuid references sfp_test.employees,
  active boolean not null default true,
  expires timestamptz,
  check ((kind='HOSTESS') = (employee_id is not null))
);
create index on sfp_test.members (employee_id);
create table sfp_test.rates (
  grade text primary key, rates jsonb not null
);
create table sfp_test.plans (
  employee_id uuid not null references sfp_test.employees,
  ym date not null check(extract(day from ym)=1),
  grade text not null references sfp_test.rates,
  ecc int not null check(ecc between 1 and 100000),
  meet int not null check(meet between 1 and 100000),
  ea int not null check(ea between 1 and 100000),
  h numeric(6,2) not null check(h>0 and h<=744),
  gt numeric(5,2) check(gt between 0 and 100),
  tg numeric(5,2) check(tg between 0 and 100),
  calls numeric(5,2) check(calls between 0 and 100),
  yap int check(yap between 0 and 1000),
  primary key(employee_id,ym)
);
create index on sfp_test.plans(grade);
-- Official rows are cumulative month-to-date snapshots.
alter table sfp_test.kpi_daily drop constraint kpi_daily_hours_check,
 add constraint sfp_hours check(hours between 0 and case when source='daily' then 24 else 24*extract(day from work_date) end),
 add column origin text not null default 'manual' check(origin in ('manual','telegram','official','fixture')),
 add column saved_at timestamptz not null default clock_timestamp();
create index on sfp_test.kpi_daily(work_date);
create table sfp_test.audit (
 seq bigint generated always as identity primary key, changed_at timestamptz default clock_timestamp() not null,
 employee_id uuid not null references sfp_test.employees, day date not null,
 kind text not null, origin text not null, old_values jsonb, new_values jsonb not null
);
create index on sfp_test.audit(employee_id,day,seq);
create table sfp_test.quiz (
 id uuid primary key default gen_random_uuid(), title text not null,
 opened timestamptz not null default now(), deadline timestamptz not null, closed timestamptz,
 pass_mark int not null check(pass_mark between 1 and 100), questions jsonb not null,
 check(jsonb_typeof(questions)='array' and jsonb_array_length(questions) between 1 and 40)
);
create table sfp_test.attempt (
 quiz_id uuid references sfp_test.quiz, employee_id uuid references sfp_test.employees,
 answers jsonb not null default '{}', submitted timestamptz, primary key(quiz_id,employee_id)
);
create index on sfp_test.attempt(employee_id);
create table sfp_test.coaching (
 id uuid primary key default gen_random_uuid(), employee_id uuid not null references sfp_test.employees,
 day date not null, topic text not null check(length(topic) between 1 and 120),
 note text not null check(length(note) between 1 and 1500), due date not null check(due>=day),
 acknowledged timestamptz, self_reported timestamptz
);
create index on sfp_test.coaching(employee_id,day);
create table sfp_test.revision (id boolean primary key default true check(id), rev bigint not null default 1);
insert into sfp_test.revision default values;
do $$
declare t text;
begin
 foreach t in array array['employees','kpi_daily','plans','audit','members','rates','quiz','attempt','coaching','revision'] loop
   execute format('alter table sfp_test.%I enable row level security',t);
   execute format('create policy backend_only on sfp_test.%I for all to service_role using (true) with check (true)',t);
 end loop;
end $$;
revoke all on schema sfp_test from public,anon,authenticated;
revoke all on all tables in schema sfp_test from public,anon,authenticated;
grant usage on schema sfp_test to service_role;
grant select on all tables in schema sfp_test to service_role;
grant insert,update on sfp_test.kpi_daily,sfp_test.plans,sfp_test.attempt,sfp_test.quiz,sfp_test.coaching to service_role;
grant update on sfp_test.revision to service_role;
grant insert on sfp_test.audit to service_role;
grant usage on all sequences in schema sfp_test to service_role;
