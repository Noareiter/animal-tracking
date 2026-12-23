// The plan of one animal is a chain: every session sits `gap` days after the
// one before it (work days, or calendar days for recall). Dates of sessions
// that are not done yet are derived from the chain; done sessions never move.
// Everything here is pure: functions take a plan and return a new one.

import { Unit, advance, gapBetween } from './dates';

export interface PlanItem {
  id: string;
  animal_id: string;
  seq: number;
  block: string;
  date: string;
  gap: number;
  gap_unit: Unit;
  phase: string | null;
  step: string | null;
  session_no: number | null;
  cycle: number | null;
  done: boolean;
  [extra: string]: unknown;
}

export interface ProtocolStep {
  protocol: string;
  step_no: number;
  gap: number;
  gap_unit: Unit;
  phase: string | null;
  step: string | null;
  session_no: number | null;
  cycle: number | null;
}

export interface Change {
  id: string;
  step: string | null;
  from: string | null;
  to: string | null;
  kind: 'moved' | 'added' | 'removed' | 'renumbered';
}

const clone = (plan: PlanItem[]) => plan.map((p) => ({ ...p }));

function reseq(plan: PlanItem[]): PlanItem[] {
  plan.forEach((p, i) => (p.seq = i + 1));
  return plan;
}

/** Recompute the dates of every not-done session from index `start` on. */
export function recompute(plan: PlanItem[], start: number): PlanItem[] {
  const out = clone(plan);
  for (let i = Math.max(start, 1); i < out.length; i++) {
    if (out[i].done) continue;
    out[i].date = advance(out[i - 1].date, out[i].gap, out[i].gap_unit);
  }
  return out;
}

function family(step: string | null): string | null {
  if (!step) return null;
  const s = step.toLowerCase();
  if (s.includes('spines')) return null;
  if (s.includes('lever')) return 'lever';
  if (s.includes('droplet')) return 'droplet';
  return null;
}

/**
 * Shift the session numbers of the run that follows index `from` by `delta`.
 * The run is the numbered sessions of the same family, and it ends where the
 * numbering restarts (a number that is not higher than the one before it).
 */
function shiftNumbers(plan: PlanItem[], from: number, fam: string, delta: number, last: number): void {
  let prev = last;
  for (let i = from; i < plan.length; i++) {
    const p = plan[i];
    if (p.session_no == null || family(p.step) !== fam) continue;
    if (p.session_no <= prev) break;
    prev = p.session_no;
    p.session_no += delta;
  }
}

export interface NewSession {
  id: string;
  step: string;
  phase: string | null;
  numbered?: boolean;
}

/** Insert a session one day after index `idx`; everything later moves. */
export function insertAfter(plan: PlanItem[], idx: number, s: NewSession): PlanItem[] {
  const out = clone(plan);
  const prev = out[idx];
  const fam = family(s.step);
  let no: number | null = null;
  if (s.numbered !== false && fam) {
    let base = 0;
    for (let i = idx; i >= 0; i--) {
      if (out[i].session_no != null && family(out[i].step) === fam) {
        base = out[i].session_no as number;
        break;
      }
      if (out[i].session_no != null) break; // another family's run: start at 1
    }
    no = base + 1;
    shiftNumbers(out, idx + 1, fam, 1, base);
  }
  const item: PlanItem = {
    id: s.id,
    animal_id: prev.animal_id,
    seq: 0,
    block: prev.block,
    date: prev.date,
    gap: 1,
    gap_unit: prev.gap_unit,
    phase: s.phase,
    step: s.step,
    session_no: no,
    cycle: prev.cycle,
    done: false,
  };
  out.splice(idx + 1, 0, item);
  return reseq(recompute(out, idx + 1));
}

/** Remove a session; the rest of the plan closes the gap. */
export function removeAt(plan: PlanItem[], idx: number): PlanItem[] {
  const out = clone(plan);
  const [gone] = out.splice(idx, 1);
  const fam = family(gone.step);
  if (gone.session_no != null && fam) shiftNumbers(out, idx, fam, -1, gone.session_no);
  return reseq(recompute(out, idx));
}

/** Move one session to a date; everything after it keeps its distance. */
export function moveTo(plan: PlanItem[], idx: number, date: string): PlanItem[] {
  const out = clone(plan);
  out[idx].date = date;
  if (idx > 0) out[idx].gap = gapBetween(out[idx - 1].date, date, out[idx].gap_unit);
  return recompute(out, idx + 1);
}

/** Rebuild every gap from the dates as they stand. No date changes; later moves then keep these distances. */
export function regap(plan: PlanItem[]): PlanItem[] {
  const out = clone(plan);
  out.forEach((p, i) => (p.gap = i === 0 ? 0 : gapBetween(out[i - 1].date, p.date, p.gap_unit)));
  return out;
}

/** Change the date of one session and nothing else: no other session moves. */
export function setDateOnly(plan: PlanItem[], idx: number, date: string): PlanItem[] {
  const out = clone(plan);
  out[idx].date = date;
  return regap(out);
}

export interface ManualEdit {
  date?: string;
  step?: string | null;
  phase?: string | null;
  session_no?: number | null;
}

/**
 * Hand correction with no calculation at all: every edited value is taken
 * exactly as typed (done sessions included), nothing else moves. The plan is
 * then put in date order so that the list reads top to bottom.
 */
export function manualEdit(plan: PlanItem[], edits: Record<string, ManualEdit>): PlanItem[] {
  const out = clone(plan).map((p) => ({ ...p, ...(edits[p.id] ?? {}) }) as PlanItem);
  const order = out.map((p, i) => ({ p, i })).sort((a, b) => a.p.date.localeCompare(b.p.date) || a.i - b.i).map((x) => x.p);
  return regap(reseq(order));
}

/** Apply hand-edited dates from the preview, earliest session first. */
export function applyOverrides(plan: PlanItem[], overrides: Record<string, string>): PlanItem[] {
  let out = plan;
  for (let i = 0; i < out.length; i++) {
    const d = overrides[out[i].id];
    if (d && d !== out[i].date && !out[i].done) out = moveTo(out, i, d);
  }
  return out;
}

/** What a change does, for the preview shown before it is saved. */
export function diff(before: PlanItem[], after: PlanItem[]): Change[] {
  const a = new Map(before.map((p) => [p.id, p]));
  const b = new Map(after.map((p) => [p.id, p]));
  const out: Change[] = [];
  for (const p of after) {
    const old = a.get(p.id);
    if (!old) out.push({ id: p.id, step: label(p), from: null, to: p.date, kind: 'added' });
    else if (old.date !== p.date) out.push({ id: p.id, step: label(p), from: old.date, to: p.date, kind: 'moved' });
    else if (old.session_no !== p.session_no) out.push({ id: p.id, step: label(p), from: old.date, to: p.date, kind: 'renumbered' });
  }
  for (const p of before) if (!b.has(p.id)) out.push({ id: p.id, step: label(p), from: p.date, to: null, kind: 'removed' });
  return out;
}

export function label(p: Pick<PlanItem, 'step' | 'session_no' | 'cycle' | 'block'>): string {
  let s = p.step ?? '?';
  if (p.session_no != null) s += ` ${p.session_no}`;
  if (p.block === 'recall' && p.cycle != null) s += ` (cycle ${p.cycle})`;
  return s;
}

/** Build a plan from a protocol template, starting on `start`. */
export function generatePlan(
  steps: ProtocolStep[],
  start: string,
  animalId: string,
  block: string,
  newId: (n: number) => string,
): PlanItem[] {
  const sorted = [...steps].sort((x, y) => x.step_no - y.step_no);
  const out: PlanItem[] = [];
  sorted.forEach((s, i) => {
    out.push({
      id: newId(i + 1),
      animal_id: animalId,
      seq: i + 1,
      block,
      date: i === 0 ? start : advance(out[i - 1].date, s.gap, s.gap_unit),
      gap: i === 0 ? 0 : s.gap,
      gap_unit: s.gap_unit,
      phase: s.phase,
      step: s.step,
      session_no: s.session_no,
      cycle: s.cycle,
      done: false,
    });
  });
  return out;
}

/** Append a continuation (e.g. recall) to the end of an existing plan. */
export function appendPlan(plan: PlanItem[], extra: PlanItem[]): PlanItem[] {
  const tail = clone(extra);
  // keep the distance between the old plan and the new block, so that later
  // edits to the old plan drag the new block along instead of collapsing it
  if (plan.length && tail.length) tail[0].gap = gapBetween(plan[plan.length - 1].date, tail[0].date, tail[0].gap_unit);
  return reseq([...clone(plan), ...tail]);
}
