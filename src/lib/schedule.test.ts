import { describe, expect, it } from 'vitest';
import { addWorkDays, fmt, fmtShort, isWorkday, parseDate, weekday, workDaysBetween } from './dates';
import {
  PlanItem, ProtocolStep, appendPlan, applyOverrides, diff, manualEdit, setDateOnly, generatePlan, insertAfter, moveTo, recompute, removeAt,
} from './schedule';

// Made-up animals only: no real data in tests.
const step = (n: number, gap: number, s: string, no: number | null = null, unit: 'work' | 'calendar' = 'work'): ProtocolStep => ({
  protocol: 't', step_no: n, gap, gap_unit: unit, phase: s.split(' ')[0], step: s, session_no: no, cycle: null,
});
const plan = (steps: ProtocolStep[], start: string) => generatePlan(steps, start, 'ZZ01', 'main', (n) => `ZZ01-${n}`);
const dates = (p: PlanItem[]) => p.map((x) => x.date);

describe('work days', () => {
  it('2026-12-20 is a Sunday', () => expect(weekday('2026-12-20')).toBe(0));
  it('Friday and Saturday are not work days', () => {
    expect(isWorkday('2026-12-25')).toBe(false);
    expect(isWorkday('2026-12-26')).toBe(false);
    expect(isWorkday('2026-12-24')).toBe(true);
  });
  it('Thursday + 1 work day = Sunday', () => expect(addWorkDays('2026-12-24', 1)).toBe('2026-12-27'));
  it('Sunday + 5 work days = next Sunday', () => expect(addWorkDays('2026-12-20', 5)).toBe('2026-12-27'));
  it('zero work days keeps the date', () => expect(addWorkDays('2026-12-25', 0)).toBe('2026-12-25'));
  it('counts work days between dates', () => expect(workDaysBetween('2026-12-24', '2026-12-27')).toBe(1));
});

describe('date format', () => {
  it('shows dd-mm-yy', () => {
    expect(fmt('2026-11-02')).toBe('02-11-26');
    expect(fmtShort('2026-11-02')).toBe('02-11');
  });
  it('reads day first, never month first', () => {
    expect(parseDate('02-11-26')).toBe('2026-11-02');
    expect(parseDate('2/11/2026')).toBe('2026-11-02');
    expect(parseDate('22.12.26')).toBe('2026-12-22');
  });
  it('refuses dates that do not exist', () => {
    expect(parseDate('31-02-26')).toBeNull();
    expect(parseDate('12-22-26')).toBeNull(); // month 22: typed month-first by mistake
    expect(parseDate('hello')).toBeNull();
  });
});

describe('plan from protocol', () => {
  it('control: six baselines at gaps 5, 4, 10, 6, 10, 4', () => {
    const p = plan([
      step(1, 0, 'reconstruction'), step(2, 5, 'baseline spines'), step(3, 4, 'baseline spines'),
      step(4, 10, 'baseline spines'), step(5, 6, 'baseline spines'), step(6, 10, 'baseline spines'),
      step(7, 4, 'baseline spines'),
    ], '2026-12-20');
    expect(dates(p)).toEqual(['2026-12-20', '2026-12-27', '2026-12-31', '2027-01-14', '2027-01-24', '2027-02-07', '2027-02-11']);
    expect(p.every((x) => isWorkday(x.date))).toBe(true);
  });
  it('recall counts calendar days and may land on a weekend', () => {
    const p = plan([
      step(1, 0, 'recall droplet train', null, 'calendar'), step(2, 0, 'recall spines', null, 'calendar'),
      step(3, 2, 'recall calcium imaging', null, 'calendar'), step(4, 7, 'recall droplet train', null, 'calendar'),
    ], '2026-12-23');
    expect(dates(p)).toEqual(['2026-12-23', '2026-12-23', '2026-12-25', '2027-01-01']);
    expect(isWorkday(p[2].date)).toBe(false);
  });
});

const lever = () => plan([
  step(1, 0, 'baseline spines'), step(2, 1, 'lever train', 1), step(3, 1, 'lever train', 2),
  step(4, 1, 'end-lever spines'), step(5, 1, 'droplet train', 1), step(6, 1, 'droplet train', 2),
  step(7, 1, 'lever train', 1),
], '2026-12-20');

describe('editing a plan', () => {
  it('adding a lever session pushes the spines check and everything after by one day', () => {
    const before = lever();
    const after = insertAfter(before, 2, { id: 'new', step: 'lever train', phase: 'lever' });
    expect(after[3]).toMatchObject({ id: 'new', date: '2026-12-23', session_no: 3 });
    expect(after[4]).toMatchObject({ step: 'end-lever spines', date: '2026-12-24' });
    expect(after[5].date).toBe('2026-12-27'); // skips Friday and Saturday
    expect(after.map((x) => x.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it('adding in the middle renumbers the run but not the later run that restarts at 1', () => {
    const after = insertAfter(lever(), 1, { id: 'new', step: 'lever train', phase: 'lever' });
    expect(after.filter((x) => x.step === 'lever train').map((x) => x.session_no)).toEqual([1, 2, 3, 1]);
    expect(after.filter((x) => x.step === 'droplet train').map((x) => x.session_no)).toEqual([1, 2]);
  });
  it('done sessions never move', () => {
    const before = lever();
    before[0].done = true; before[1].done = true; before[2].done = true;
    before[2].date = '2026-12-23'; // really happened a day late
    const after = recompute(before, 0);
    expect(dates(after).slice(0, 3)).toEqual(['2026-12-20', '2026-12-21', '2026-12-23']);
    expect(after[3].date).toBe('2026-12-24');
  });
  it('moving a session drags the rest along', () => {
    const before = lever();
    const after = moveTo(before, 3, '2026-12-27');
    expect(after[3].date).toBe('2026-12-27');
    expect(dates(after).slice(4)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30']);
    expect(dates(after).slice(0, 3)).toEqual(dates(before).slice(0, 3));
  });
  it('a session may be put on a Friday by hand; the next one goes to Sunday', () => {
    const after = moveTo(lever(), 3, '2026-12-25');
    expect(after[3].date).toBe('2026-12-25');
    expect(after[4].date).toBe('2026-12-27');
  });
  it('removing a session pulls the rest back and renumbers', () => {
    const before = lever();
    const after = removeAt(before, 1);
    expect(after.length).toBe(6);
    expect(after[1]).toMatchObject({ step: 'lever train', session_no: 1, date: '2026-12-21' });
    expect(after[2]).toMatchObject({ step: 'end-lever spines', date: '2026-12-22' });
  });
  it('a recall block added later keeps its distance when the main plan changes', () => {
    const recall = generatePlan([
      step(1, 0, 'recall droplet train', null, 'calendar'), step(2, 2, 'recall calcium imaging', null, 'calendar'),
    ], '2027-01-06', 'ZZ01', 'recall', (n) => `ZZ01-r${n}`);
    const both = appendPlan(lever(), recall); // main ends 2026-12-28
    expect(both[7]).toMatchObject({ date: '2027-01-06', gap: 9 });
    const after = insertAfter(both, 2, { id: 'new', step: 'lever train', phase: 'lever' });
    expect(after[7].date).toBe('2026-12-29'); // last main session, one work day later
    expect(after[8].date).toBe('2027-01-07'); // recall start still 9 days after it
    expect(after[9].date).toBe('2027-01-09');
  });
  it('one session can be moved alone: nothing else changes date', () => {
    const before = lever();
    const after = setDateOnly(before, 3, '2026-12-24');
    expect(after[3].date).toBe('2026-12-24');
    expect(dates(after).filter((_, i) => i !== 3)).toEqual(dates(before).filter((_, i) => i !== 3));
    // a later ordinary move still drags the rest from where things now stand
    const later = moveTo(after, 3, '2026-12-27');
    expect(later[4].date).toBe('2026-12-27');
  });
  it('hand correction takes dates exactly as typed, also for done sessions and weekends', () => {
    const before = lever();
    before[0].done = true; before[1].done = true;
    const after = manualEdit(before, {
      [before[1].id]: { date: '2026-12-25' },               // a done session, moved onto a Friday
      [before[5].id]: { date: '2027-01-15', session_no: 9 }, // typed far ahead
    });
    const byId = (id: string) => after.find((x) => x.id === id)!;
    expect(byId(before[1].id).date).toBe('2026-12-25');
    expect(byId(before[5].id)).toMatchObject({ date: '2027-01-15', session_no: 9 });
    for (const i of [0, 2, 3, 4, 6]) expect(byId(before[i].id).date).toBe(before[i].date); // untouched rows keep their dates
    expect(dates(after)).toEqual([...dates(after)].sort());                                  // listed in date order
    expect(after.map((x) => x.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  it('preview lists exactly what changes, and manual dates are respected', () => {
    const before = lever();
    const after = insertAfter(before, 2, { id: 'new', step: 'lever train', phase: 'lever' });
    const d = diff(before, after);
    expect(d.filter((c) => c.kind === 'added').length).toBe(1);
    expect(d.filter((c) => c.kind === 'moved').length).toBe(4);
    const manual = applyOverrides(after, { [after[4].id]: '2026-12-28' });
    expect(manual[4].date).toBe('2026-12-28');
    expect(manual[5].date).toBe('2026-12-29');
  });
});

import { checkOps, uncheckOps } from './ops';
describe('analysis checks follow the done mark', () => {
  const db = {
    check_templates: [{ id: 'baseline spines', checks: ['Stack registration', 'RESPAN', 'Review RESPAN'] }],
    checks: [
      { id: 'c1', session_id: 's1', name: 'Stack registration', done: true, removed: false },
      { id: 'c2', session_id: 's1', name: 'RESPAN', done: false, removed: false },
    ],
  };
  const s1 = { id: 's1', animal_id: 'ZZ01', step: 'baseline spines' };
  it('marking done adds only the checks that are missing', () => {
    expect(checkOps(db, s1).map((o: any) => o.row.name)).toEqual(['Review RESPAN']);
    expect(checkOps(db, { id: 's2', animal_id: 'ZZ01', step: 'baseline spines' }).length).toBe(3);
    expect(checkOps(db, { id: 's3', animal_id: 'ZZ01', step: 'weight only' }).length).toBe(0);
  });
  it('unmarking removes untouched checks and keeps ticked ones', () => {
    expect(uncheckOps(db, s1)).toEqual([{ op: 'delete', table: 'checks', id: 'c2' }]);
  });
});

import { openChecks } from './ops';
describe('open analyses', () => {
  const db = {
    sessions: [
      { id: 'past-done', date: '2026-12-20', done: true },
      { id: 'past-not-done', date: '2026-12-21', done: false },
      { id: 'future', date: '2026-12-31', done: false },
      { id: 'future-marked', date: '2026-12-31', done: true },
    ],
    checks: [
      { id: 'a', session_id: 'past-done', done: false, removed: false },
      { id: 'b', session_id: 'past-done', done: true, removed: false },
      { id: 'c', session_id: 'past-done', done: false, removed: true },
      { id: 'd', session_id: 'past-not-done', done: false, removed: false },
      { id: 'e', session_id: 'future', done: false, removed: false },
      { id: 'f', session_id: 'future-marked', done: false, removed: false },
      { id: 'g', session_id: 'deleted-session', done: false, removed: false },
    ],
  };
  it('counts only untouched checks of sessions that are marked done and not in the future', () => {
    expect(openChecks(db, '2026-12-23').map((c) => c.id)).toEqual(['a']);
    expect(openChecks(db, '2026-12-31').map((c) => c.id)).toEqual(['a', 'f']);
  });
});
