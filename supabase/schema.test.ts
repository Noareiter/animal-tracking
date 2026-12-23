// Runs schema.sql on a real Postgres (in-process) with Supabase's auth pieces
// stubbed, and checks the access rules. Made-up data only.
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

const schema = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf-8');
let pg: PGlite;

const as = async (email: string | null) => {
  await pg.exec('reset role');
  await pg.exec(`select set_config('request.jwt.claims', '${email ? JSON.stringify({ email }) : ''}', false)`);
  await pg.exec(`set role ${email ? 'authenticated' : 'anon'}`);
};
const ops = (list: unknown[]) => pg.query('select public.apply_ops($1::jsonb) as n', [JSON.stringify(list)]);

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    grant usage on schema auth to anon, authenticated;
    grant usage on schema public to anon, authenticated;`);
  await pg.exec(schema);
  await pg.exec(schema); // running it twice must be harmless
  await pg.exec(`insert into public.members (email, name) values ('Member@Lab.test', 'mem')`);
});

describe('schema.sql', () => {
  it('a member can insert, patch and delete, and every change is logged under their name', async () => {
    await as('member@lab.test');
    await ops([{ op: 'insert', table: 'animals', row: { id: 'ZZ01', status: 'active', remark: 'הערה' } }]);
    await ops([{ op: 'update', table: 'animals', id: 'ZZ01', patch: { status: 'holding' } }]);
    let r = await pg.query<{ data: any; updated_by: string }>(`select data, updated_by from public.records where tbl = 'animals'`);
    expect(r.rows).toEqual([{ data: { id: 'ZZ01', status: 'holding', remark: 'הערה' }, updated_by: 'mem' }]);
    await ops([{ op: 'delete', table: 'animals', id: 'ZZ01' }]);
    r = await pg.query(`select data, updated_by from public.records`);
    expect(r.rows.length).toBe(0);
    const log = await pg.query<{ by_user: string; op: string; changes: any }>('select by_user, op, changes from public.changelog order by n');
    expect(log.rows.map((x) => [x.by_user, x.op])).toEqual([['mem', 'insert'], ['mem', 'update'], ['mem', 'delete']]);
    expect(log.rows[1].changes).toEqual({ from: { status: 'active' }, to: { status: 'holding' } });
  });

  it('a batch is all or nothing', async () => {
    await as('member@lab.test');
    await expect(ops([
      { op: 'insert', table: 'sessions', row: { id: 's1' } },
      { op: 'explode', table: 'sessions', id: 's1' },
    ])).rejects.toThrow(/unknown operation/);
    const r = await pg.query(`select 1 from public.records where tbl = 'sessions'`);
    expect(r.rows.length).toBe(0);
  });

  it('plan_undo snapshots are stored but not logged', async () => {
    await as('member@lab.test');
    const before = (await pg.query('select count(*)::int as c from public.changelog')).rows[0] as { c: number };
    await ops([{ op: 'insert', table: 'plan_undo', row: { id: 'ZZ01', sessions: [] } }]);
    const after = (await pg.query('select count(*)::int as c from public.changelog')).rows[0] as { c: number };
    expect(after.c).toBe(before.c);
  });

  it('a signed-in stranger reads nothing and cannot write', async () => {
    await as('member@lab.test');
    await ops([{ op: 'insert', table: 'animals', row: { id: 'ZZ02' } }]);
    await as('stranger@elsewhere.test');
    expect((await pg.query('select * from public.records')).rows.length).toBe(0);
    expect((await pg.query('select * from public.changelog')).rows.length).toBe(0);
    expect((await pg.query('select * from public.members')).rows.length).toBe(0);
    await expect(ops([{ op: 'delete', table: 'animals', id: 'ZZ02' }])).rejects.toThrow(/not allowed/);
  });

  it('nobody can write to the tables directly, not even a member', async () => {
    await as('member@lab.test');
    await expect(pg.exec(`insert into public.records (tbl, id, data) values ('animals', 'x', '{}')`)).rejects.toThrow(/permission denied/);
    await expect(pg.exec(`update public.records set data = '{}'`)).rejects.toThrow(/permission denied/);
    await expect(pg.exec(`delete from public.changelog`)).rejects.toThrow(/permission denied/);
    await expect(pg.exec(`insert into public.members (email) values ('stranger@elsewhere.test')`)).rejects.toThrow(/permission denied/);
  });

  it('the backup token reads everything, writes nothing, and a wrong token gets nothing', async () => {
    await pg.exec('reset role');
    await pg.exec(`insert into public.backup_tokens (hash) values (encode(sha256(convert_to('good-token', 'UTF8')), 'hex'))`);
    await as(null);
    const r = await pg.query<{ d: any }>(`select public.backup_dump('good-token') as d`);
    expect(r.rows[0].d.records.some((x: any) => x.tbl === 'animals')).toBe(true);
    expect(r.rows[0].d.changelog.length).toBeGreaterThan(0);
    expect(r.rows[0].d.changelog[0]).toHaveProperty('user');
    await expect(pg.query(`select public.backup_dump('bad-token')`)).rejects.toThrow(/not allowed/);
    await expect(pg.query(`select * from public.backup_tokens`)).rejects.toThrow(/permission denied/);
    await as('member@lab.test');
    await expect(pg.query(`select * from public.backup_tokens`)).rejects.toThrow(/permission denied/);
  });

  it('someone who is not signed in gets nothing at all', async () => {
    await as(null);
    await expect(pg.query('select * from public.records')).rejects.toThrow(/permission denied/);
    await expect(ops([{ op: 'insert', table: 'animals', row: { id: 'x' } }])).rejects.toThrow(/permission denied/);
    await as('member@lab.test');
    expect((await pg.query(`select 1 from public.records where tbl = 'animals'`)).rows.length).toBe(1);
  });
});
