-- Animal tracking: database setup for Supabase.
-- Paste the whole file into the Supabase SQL Editor and press Run.
-- Safe to run again: it never deletes data.
--
-- How it is built
--   records    every row of every app table (animals, sessions, surgeries, ...)
--              as one JSON document, keyed by (tbl, id).
--   changelog  who changed what and when. Written by the database itself, so
--              the app cannot skip it or write someone else's name.
--   members    the e-mail addresses allowed in. Signing in is not enough:
--              an address that is not listed here sees nothing and changes nothing.
--
-- Nobody writes to `records` directly. Every change goes through apply_ops(),
-- which applies a whole batch in one transaction (a plan edit that moves 30
-- sessions either happens completely or not at all).

create table if not exists public.records (
  tbl        text        not null,
  id         text        not null,
  data       jsonb       not null,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (tbl, id)
);

create table if not exists public.changelog (
  n       bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  by_user text        not null,
  tbl     text        not null,
  row_id  text        not null,
  op      text        not null,
  changes jsonb
);
create index if not exists changelog_row on public.changelog (tbl, row_id);

create table if not exists public.members (
  email    text primary key,
  name     text,
  added_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- who is asking

create or replace function public.current_email() returns text
language sql stable
as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.members m where lower(m.email) = public.current_email()) $$;

create or replace function public.member_name() returns text
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select nullif(m.name, '') from public.members m where lower(m.email) = public.current_email()),
    public.current_email())
$$;

-- ---------------------------------------------------------------- access rules

alter table public.records   enable row level security;
alter table public.changelog enable row level security;
alter table public.members   enable row level security;

drop policy if exists records_read   on public.records;
drop policy if exists changelog_read on public.changelog;
drop policy if exists members_read   on public.members;

-- Members may read. There are deliberately no insert/update/delete policies:
-- writing is only possible through apply_ops() below.
create policy records_read   on public.records   for select to authenticated using (public.is_member());
create policy changelog_read on public.changelog for select to authenticated using (public.is_member());
create policy members_read   on public.members   for select to authenticated using (public.is_member());

revoke all on public.records, public.changelog, public.members from anon;
revoke insert, update, delete on public.records, public.changelog, public.members from authenticated;
grant select on public.records, public.changelog, public.members to authenticated;

-- ---------------------------------------------------------------- the one way to write

-- ops is a JSON array of
--   {"op":"insert","table":"sessions","row":{"id":"...", ...}}
--   {"op":"update","table":"sessions","id":"...","patch":{...}}   (only the listed fields change)
--   {"op":"delete","table":"sessions","id":"..."}
create or replace function public.apply_ops(ops jsonb) returns integer
language plpgsql security definer set search_path = public
as $$
declare
  o      jsonb;
  who    text := public.member_name();
  t      text;
  rid    text;
  old    jsonb;
  before jsonb;
  k      text;
  n      integer := 0;
begin
  if not public.is_member() then
    raise exception 'not allowed: % is not on the members list', public.current_email()
      using errcode = '42501';
  end if;
  if jsonb_typeof(ops) <> 'array' then
    raise exception 'ops must be a JSON array';
  end if;

  for o in select * from jsonb_array_elements(ops) loop
    t := o ->> 'table';
    if t is null or t = '' then raise exception 'operation without a table'; end if;

    if o ->> 'op' = 'insert' then
      rid := o -> 'row' ->> 'id';
      if rid is null then raise exception 'insert into % without an id', t; end if;
      insert into public.records (tbl, id, data, updated_by) values (t, rid, o -> 'row', who)
        on conflict (tbl, id) do update set data = excluded.data, updated_at = now(), updated_by = who;
      if t <> 'plan_undo' then
        insert into public.changelog (by_user, tbl, row_id, op, changes) values (who, t, rid, 'insert', o -> 'row');
      end if;

    elsif o ->> 'op' = 'update' then
      rid := o ->> 'id';
      select data into old from public.records where tbl = t and id = rid for update;
      if not found then continue; end if;
      before := '{}'::jsonb;
      for k in select jsonb_object_keys(o -> 'patch') loop
        before := before || jsonb_build_object(k, old -> k);
      end loop;
      update public.records set data = old || (o -> 'patch'), updated_at = now(), updated_by = who
        where tbl = t and id = rid;
      if t <> 'plan_undo' then
        insert into public.changelog (by_user, tbl, row_id, op, changes)
          values (who, t, rid, 'update', jsonb_build_object('from', before, 'to', o -> 'patch'));
      end if;

    elsif o ->> 'op' = 'delete' then
      rid := o ->> 'id';
      delete from public.records where tbl = t and id = rid returning data into old;
      if not found then continue; end if;
      if t <> 'plan_undo' then
        insert into public.changelog (by_user, tbl, row_id, op, changes) values (who, t, rid, 'delete', old);
      end if;

    else
      raise exception 'unknown operation %', o ->> 'op';
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.apply_ops(jsonb) from public, anon;
grant execute on function public.apply_ops(jsonb) to authenticated;
grant execute on function public.is_member(), public.member_name(), public.current_email() to authenticated;

-- ---------------------------------------------------------------- live updates

-- Lets the app hear about changes made by someone else without a refresh.
do $$
begin
  alter publication supabase_realtime add table public.records;
exception
  when duplicate_object then null;   -- already added
  when undefined_object then null;   -- no realtime on this database
end $$;

-- ---------------------------------------------------------------- read-only backup

-- The daily backup runs unattended, so it cannot sign in by e-mail. It holds a
-- backup token instead. The token can only read (through backup_dump below);
-- it cannot change anything. Only the token's SHA-256 hash is stored here.
create table if not exists public.backup_tokens (
  hash       text primary key,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.backup_tokens enable row level security;   -- no policies: unreachable through the API
revoke all on public.backup_tokens from anon, authenticated;

create or replace function public.backup_dump(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if p_token is null or not exists (
    select 1 from public.backup_tokens where hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'taken_at', now(),
    'records', (select coalesce(jsonb_agg(jsonb_build_object('tbl', r.tbl, 'data', r.data) order by r.tbl, r.id), '[]'::jsonb) from public.records r),
    'changelog', (select coalesce(jsonb_agg(jsonb_build_object('id', 'L' || c.n, 'at', c.at, 'user', c.by_user, 'table', c.tbl,
                    'row_id', c.row_id, 'op', c.op, 'changes', c.changes) order by c.n), '[]'::jsonb) from public.changelog c)
  );
end;
$$;
revoke all on function public.backup_dump(text) from public;
grant execute on function public.backup_dump(text) to anon, authenticated;

-- ---------------------------------------------------------------- after running this
-- Add yourself, then the others, so that someone is allowed in:
--   insert into public.members (email, name) values ('you@example.com', 'your name');
