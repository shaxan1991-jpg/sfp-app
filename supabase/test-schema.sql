create schema sfp_test;
revoke all on schema sfp_test from public, anon, authenticated;
create table sfp_test.employees (id uuid primary key default gen_random_uuid(), display_name text not null, active boolean not null default true);
create table sfp_test.kpi_daily (employee_id uuid not null references sfp_test.employees(id), work_date date not null, source text not null check(source in ('daily','official')), ecc integer not null default 0 check(ecc>=0), meet integer not null default 0 check(meet>=0), ea integer not null default 0 check(ea>=0), hours numeric(5,2) not null default 0 check(hours between 0 and 24), primary key(employee_id,work_date,source));
alter table sfp_test.employees enable row level security;
alter table sfp_test.kpi_daily enable row level security;
revoke all on all tables in schema sfp_test from public, anon, authenticated;