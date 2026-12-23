import { describe, expect, it } from 'vitest';
import { TABLES, toDb } from './cloud';

describe('shared database rows', () => {
  it('are grouped by table, every table exists even when empty, sessions come in plan order', () => {
    const db = toDb([
      { tbl: 'sessions', data: { id: 'b', animal_id: 'ZZ01', seq: 2 } },
      { tbl: 'animals', data: { id: 'ZZ01' } },
      { tbl: 'sessions', data: { id: 'a', animal_id: 'ZZ01', seq: 1 } },
    ]);
    for (const t of TABLES) expect(Array.isArray(db[t])).toBe(true);
    expect(db.animals).toEqual([{ id: 'ZZ01' }]);
    expect(db.sessions.map((s) => s.id)).toEqual(['a', 'b']);
    expect(db.changelog).toEqual([]);
  });
});
