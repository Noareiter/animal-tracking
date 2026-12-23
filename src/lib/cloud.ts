// The shared database (Supabase). Rows of every app table are stored as JSON
// documents in one table, `records`; all writes go through the apply_ops
// function so that a batch is atomic and the change log is written by the
// database itself.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from '../config';
import { DB, Op, Row } from './ops';

export const TABLES = [
  'animals', 'sessions', 'checks', 'weights', 'regions', 'surgeries', 'viruses', 'protocols', 'cages', 'tasks',
  'lists', 'check_templates', 'plan_undo', 'meta',
];

// A sign-in link that failed (expired, already used) comes back with the
// reason in the address; keep it before the library clears the address.
const hash = typeof location !== 'undefined' ? location.hash : '';
export const linkError = /error_description=([^&]+)/.exec(hash)?.[1]?.replace(/\+/g, ' ') ?? null;

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const PAGE = 1000;

/** Group raw records into the shape the app works with. */
export function toDb(records: { tbl: string; data: Row }[]): DB {
  const db: DB = { changelog: [] };
  for (const t of TABLES) db[t] = [];
  for (const r of records) (db[r.tbl] ??= []).push(r.data);
  db.sessions.sort((a, b) => String(a.animal_id).localeCompare(String(b.animal_id)) || a.seq - b.seq);
  return db;
}

/** Everything, read page by page: the API never returns more than one page at a time. */
export async function loadCloud(): Promise<DB> {
  const all: { tbl: string; data: Row }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('records').select('tbl,data').order('tbl').order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    all.push(...(data as { tbl: string; data: Row }[]));
    if (data.length < PAGE) break;
  }
  return toDb(all);
}

export async function sendOps(ops: Op[]): Promise<void> {
  const { error } = await supabase.rpc('apply_ops', { ops });
  if (error) throw new Error(error.message);
}

/** The change log is large and rarely needed, so it is fetched on request only. */
export async function loadChangelog(): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('changelog').select('*').order('n').range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...data.map((r: Row) => ({ id: `L${r.n}`, at: r.at, user: r.by_user, table: r.tbl, row_id: r.row_id, op: r.op, changes: r.changes })));
    if (data.length < PAGE) break;
  }
  return out;
}

/** Name on the members list for the signed-in address, or null when the address is not listed. */
export async function memberName(email: string): Promise<string | null> {
  const { data, error } = await supabase.from('members').select('email,name').ilike('email', email);
  if (error) throw new Error(error.message);
  if (!data.length) return null;
  return data[0].name || data[0].email;
}

/** Call `onChange` whenever anyone changes a record. Returns a function that stops listening. */
export function watch(onChange: () => void): () => void {
  const ch = supabase.channel('records').on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, onChange).subscribe();
  return () => {
    supabase.removeChannel(ch);
  };
}

/** One-time upload of the data on this computer, in batches. */
export async function uploadAll(local: DB, progress: (done: number, total: number) => void): Promise<number> {
  const ops: Op[] = [];
  for (const t of TABLES) {
    if (t === 'plan_undo') continue; // undo snapshots are only meaningful on the computer that made them
    for (const row of local[t] ?? []) ops.push({ op: 'insert', table: t, row });
  }
  for (let i = 0; i < ops.length; i += 200) {
    await sendOps(ops.slice(i, i + 200));
    progress(Math.min(i + 200, ops.length), ops.length);
  }
  return ops.length;
}
