import { describe, expect, it } from 'vitest';
import { DB } from './ops';
import { slotKeys, spineResults } from './results';

// Made-up animals only.
const s = (id: string, animal: string, seq: number, step: string, extra = {}) => ({ id, animal_id: animal, seq, step, phase: step.includes('spines') ? 'spines' : 'lever', block: 'main', done: true, ...extra });
const db: DB = {
  animals: [
    { id: 'ZZ01', name: 'ZZ01', task_group: '2-task' },
    { id: 'ZZ02', name: 'ZZ02', task_group: 'control' },
    { id: 'ZZ03', name: 'ZZ03', task_group: '2-task' },
  ],
  sessions: [
    s('a1', 'ZZ01', 1, 'baseline spines'), s('a2', 'ZZ01', 2, 'lever train'), s('a3', 'ZZ01', 3, 'mid-lever spines'),
    s('a4', 'ZZ01', 4, 'end-lever spines'), s('a5', 'ZZ01', 9, 'recall spines (2 h after training)', { block: 'recall', phase: 'recall', cycle: 2 }),
    s('b1', 'ZZ02', 1, 'baseline spines'), s('b2', 'ZZ02', 2, 'baseline spines'), s('b3', 'ZZ02', 3, 'baseline spines', { done: false }),
    s('c1', 'ZZ03', 1, 'baseline spines'), s('c2', 'ZZ03', 2, 'end-lever spines'),
  ],
  regions: [
    { id: 'r1', animal_id: 'ZZ01', name: 'first', end_reason: 'region died', timepoints: [{ session_id: 'a1', calcium: false }, { session_id: 'a3', calcium: true }, { session_id: 'gone', calcium: false }] },
    { id: 'r2', animal_id: 'ZZ02', name: 'A', timepoints: [{ session_id: 'b2', calcium: false }] },
    { id: 'r3', animal_id: 'ZZ03', name: 'B', timepoints: [{ session_id: 'c2', calcium: true }] },
  ],
};

describe('spine tracking results', () => {
  it('numbers repeated steps and uses the cycle for recall', () => {
    const of = (animal: string) => slotKeys(db.sessions.filter((x) => x.animal_id === animal)); // keys are per animal
    expect(of('ZZ02').get('b2')).toEqual({ step: 'baseline spines', n: 2 });
    expect(of('ZZ01').get('a5')).toEqual({ step: 'recall spines (2 h after training)', n: 2 });
    expect(of('ZZ01').has('a2')).toBe(false); // not a spine session
  });
  it('gives one table per task group with that group’s columns, in plan order', () => {
    const [two, control] = spineResults(db);
    expect([two.group, control.group]).toEqual(['2-task', 'control']);
    expect(control.columns.map((c) => c.label)).toEqual(['baseline 1', 'baseline 2', 'baseline 3']);
    expect(two.columns.map((c) => c.label)).toEqual(['baseline', 'mid-lever', 'end-lever', 'recall']);
  });
  it('marks comparison and calcium cells, and counts time points whose session is gone', () => {
    const two = spineResults(db).find((t) => t.group === '2-task')!;
    const [first, second] = two.rows;
    expect(first.cells).toEqual({ 'baseline spines#1': 'in', 'mid-lever spines#1': 'calcium' });
    expect(first.missing).toBe(1);
    expect(second.cells).toEqual({ 'end-lever spines#1': 'calcium' });
    const control = spineResults(db).find((t) => t.group === 'control')!;
    expect(control.rows[0].cells).toEqual({ 'baseline spines#2': 'in' });
  });
});
