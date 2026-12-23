// Spine-tracking results: which region of which animal goes into the
// comparison at which time point, and where calcium exists too.
// A region is entered by hand once its sampling is over; its time points are
// chosen from the animal's spine-imaging sessions that were marked done.

import { DB, Row } from './ops';

export interface TimePoint { session_id: string; calcium: boolean }

export const END_REASONS = ['was in all tasks', 'region died', 'other'];

export const isSpines = (s: Row) => s.phase === 'spines' || /spines/i.test(s.step ?? '');

const byPlan = (a: Row, b: Row) => a.seq - b.seq;

/**
 * Column key of a spine session: its step plus which occurrence of that step
 * it is in the animal's plan (control animals have six baselines; recall has
 * one per cycle). Planned sessions count too, so keys do not shift later.
 */
export function slotKeys(sessions: Row[]): Map<string, { step: string; n: number }> {
  const out = new Map<string, { step: string; n: number }>();
  const seen = new Map<string, number>();
  for (const s of [...sessions].filter(isSpines).sort(byPlan)) {
    const step = s.step as string;
    const n = s.block === 'recall' && s.cycle != null ? (s.cycle as number) : (seen.get(step) ?? 0) + 1;
    seen.set(step, n);
    out.set(s.id, { step, n });
  }
  return out;
}

const short = (step: string) => step.replace(/\s*\(.*\)$/, '').replace(/\s+spines$/i, '').replace(/^recall$/i, 'recall');

export interface ResultRow {
  region: Row;
  animal: Row;
  /** column key -> 'in' (in the comparison) or 'calcium' (in the comparison, calcium too) */
  cells: Record<string, 'in' | 'calcium'>;
  /** chosen time points whose session no longer exists */
  missing: number;
}
export interface ResultTable { group: string; columns: { key: string; label: string }[]; rows: ResultRow[] }

/** One table per task group, each with the time-point columns that occur in that group. */
export function spineResults(db: DB): ResultTable[] {
  const sessionsOf = new Map<string, Row[]>();
  for (const s of db.sessions) (sessionsOf.get(s.animal_id) ?? sessionsOf.set(s.animal_id, []).get(s.animal_id)!).push(s);
  const tables = new Map<string, { cols: { step: string; n: number; pos: number }[]; rows: ResultRow[] }>();

  for (const region of db.regions ?? []) {
    const animal = db.animals.find((a) => a.id === region.animal_id);
    if (!animal) continue;
    const group = animal.task_group || 'no task group';
    const t = tables.get(group) ?? tables.set(group, { cols: [], rows: [] }).get(group)!;
    const slots = slotKeys(sessionsOf.get(animal.id) ?? []);
    // every spine slot of this animal is a column, so empty cells show what was not used
    [...slots.values()].forEach((slot, pos) => {
      if (!t.cols.some((c) => c.step === slot.step && c.n === slot.n)) t.cols.push({ ...slot, pos });
    });
    const cells: ResultRow['cells'] = {};
    let missing = 0;
    for (const tp of (region.timepoints ?? []) as TimePoint[]) {
      const slot = slots.get(tp.session_id);
      if (!slot) missing++;
      else cells[`${slot.step}#${slot.n}`] = tp.calcium ? 'calcium' : 'in';
    }
    t.rows.push({ region, animal, cells, missing });
  }

  return [...tables.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([group, t]) => {
      const cols = [...t.cols].sort((a, b) => a.pos - b.pos || a.n - b.n);
      return {
        group,
        columns: cols.map((c) => ({
          key: `${c.step}#${c.n}`,
          label: short(c.step) + (cols.filter((x) => x.step === c.step).length > 1 ? ` ${c.n}` : ''),
        })),
        rows: t.rows.sort((a, b) => String(a.animal.id).localeCompare(String(b.animal.id), undefined, { numeric: true }) || String(a.region.name).localeCompare(String(b.region.name))),
      };
    });
}
