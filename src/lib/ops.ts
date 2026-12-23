// Every change to the data is a list of small operations. The same function
// applies them in the browser (so the screen updates at once) and in the
// local dev server (which writes data/db.json). A Supabase adapter will map
// the same operations to table calls later.

export type Row = Record<string, any>;
export type DB = Record<string, Row[]>;

export type Op =
  | { op: 'insert'; table: string; row: Row }
  | { op: 'update'; table: string; id: string; patch: Row }
  | { op: 'delete'; table: string; id: string };

const UNLOGGED = new Set(['plan_undo', 'changelog']);

let counter = 0;
export function uid(prefix: string): string {
  counter = (counter + 1) % 1296;
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 5)}`;
}

export function applyOps(db: DB, ops: Op[], user: string, at: string): DB {
  const out: DB = { ...db };
  const touched = new Set<string>();
  const table = (name: string) => {
    if (!touched.has(name)) {
      out[name] = [...(out[name] ?? [])];
      touched.add(name);
    }
    return out[name];
  };
  for (const o of ops) {
    const rows = table(o.table);
    let changes: Row | null = null;
    if (o.op === 'insert') {
      const i = rows.findIndex((r) => r.id === o.row.id);
      if (i >= 0) rows[i] = o.row;
      else rows.push(o.row);
      changes = o.row;
    } else if (o.op === 'update') {
      const i = rows.findIndex((r) => r.id === o.id);
      if (i < 0) continue;
      const before: Row = {};
      for (const k of Object.keys(o.patch)) before[k] = rows[i][k] ?? null;
      rows[i] = { ...rows[i], ...o.patch };
      changes = { from: before, to: o.patch };
    } else {
      const i = rows.findIndex((r) => r.id === o.id);
      if (i < 0) continue;
      changes = rows[i];
      rows.splice(i, 1);
    }
    if (!UNLOGGED.has(o.table)) {
      table('changelog').push({
        id: uid('L'), at, user, table: o.table, row_id: o.op === 'insert' ? o.row.id : o.id, op: o.op, changes,
      });
    }
  }
  return out;
}

/** Operations that turn the saved sessions of one animal into `after`. */
export function planOps(before: Row[], after: Row[]): Op[] {
  const ops: Op[] = [];
  const old = new Map(before.map((r) => [r.id, r]));
  const keep = new Set(after.map((r) => r.id));
  for (const r of before) if (!keep.has(r.id)) ops.push({ op: 'delete', table: 'sessions', id: r.id });
  for (const r of after) {
    const o = old.get(r.id);
    if (!o) {
      ops.push({ op: 'insert', table: 'sessions', row: r });
      continue;
    }
    const patch: Row = {};
    for (const k of ['seq', 'date', 'gap', 'gap_unit', 'session_no', 'block', 'cycle', 'step', 'phase']) {
      if (o[k] !== r[k]) patch[k] = r[k];
    }
    if (Object.keys(patch).length) ops.push({ op: 'update', table: 'sessions', id: r.id, patch });
  }
  return ops;
}

export const END_STATUSES = ['dead', 'sacrificed', 'ended', 'completed', 'transferred', 'rejected'];
export const isAlive = (a: Row) => !END_STATUSES.includes(a.status);
/** Holding = alive and housed (kept as a cage mate) but no longer in an experiment. */
export const inExperiment = (a: Row) => isAlive(a) && a.status !== 'holding';

/** Checks a session should get when it is marked done, from the template table. */
export function checkOps(db: DB, session: Row): Op[] {
  const have = new Set((db.checks ?? []).filter((c) => c.session_id === session.id).map((c) => c.name));
  const tpl = (db.check_templates ?? []).find((t) => t.id === session.step);
  return (tpl?.checks ?? []).filter((name: string) => !have.has(name)).map((name: string) => ({
    op: 'insert' as const,
    table: 'checks',
    row: {
      id: uid('C'), session_id: session.id, animal_id: session.animal_id, name,
      done: false, done_by: null, done_at: null, removed: false, removed_by: null,
    },
  }));
}

/**
 * An analysis is "open" only when its session really happened: the session is
 * marked done and is not dated in the future. Checks hanging on a planned
 * session never count, whatever else is true of them.
 */
export function openChecks(db: DB, today: string): Row[] {
  const happened = new Set((db.sessions ?? []).filter((s) => s.done && s.date <= today).map((s) => s.id));
  return (db.checks ?? []).filter((c) => !c.done && !c.removed && happened.has(c.session_id));
}

/**
 * A session that is marked "not done" again loses the checks nobody has
 * touched. Checks already ticked or deliberately removed stay as a record.
 */
export function uncheckOps(db: DB, session: Row): Op[] {
  return (db.checks ?? [])
    .filter((c) => c.session_id === session.id && !c.done && !c.removed)
    .map((c) => ({ op: 'delete' as const, table: 'checks', id: c.id }));
}

export function groupFromLots(s: Row): string | null {
  if (s.glu_lot && s.calcium_lot) return 'Glu+GcAMP';
  if (s.glu_lot) return 'Glu';
  if (s.calcium_lot) return 'GcAMP';
  return null;
}
