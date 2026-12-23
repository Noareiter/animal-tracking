import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildAnimal, buildAnimalsOneFile, buildBackup, buildSpineResults, buildSummary, buildSurgeriesViruses, buildWeek, filterAnimals, weightPoints } from './excel';
import { DB } from './ops';

// Made-up animals only.
const db: DB = {
  animals: [
    { id: 'ZZ01', name: 'ZZ01', status: 'active', project: 'p', sex: 'M', dob: '2026-08-01', group: 'GcAMP', task_group: '2-task', cage_id: '7', start_weight: 25, food_per_day: 2.5, restriction_start: '2026-11-02', ready_days: 21, remark: 'הערה בעברית' },
    { id: 'ZZ02', name: 'ZZ02', status: 'rejected', project: 'p', group: 'Glu', rejection_reason: 'no expression', rejection_note: 'x', end_date: '2026-11-20', dob: '2026-08-01' },
    { id: 'ZZ03', name: 'ZZ03', status: 'holding', project: 'q', group: 'GcAMP' },
  ],
  surgeries: [
    { id: 'S1', animal_id: 'ZZ01', date: '2026-10-01', procedure: 'pons inj+window', surgeon: 'a', cre_lot: 'C1', cre_dilution: '1:800', calcium_lot: 'V1', expr_calcium: true },
    { id: 'S2', animal_id: 'ZZ02', date: '2026-10-05', procedure: 'pons inj+window', cre_lot: 'C1', cre_dilution: '1:800', glu_lot: 'G1', expr_glu: false },
  ],
  viruses: [{ id: 'C1', type: 'Cre' }, { id: 'V1', type: 'Calcium' }, { id: 'G1', type: 'Glu' }],
  sessions: [
    { id: 'a', animal_id: 'ZZ01', seq: 1, block: 'main', date: '2026-12-20', phase: 'spines', step: 'baseline spines', session_no: null, done: true, weight: 24, who: 'a' },
    { id: 'b', animal_id: 'ZZ01', seq: 2, block: 'main', date: '2026-12-21', phase: 'lever', step: 'lever train', session_no: 1, done: true, success: 0.5 },
    { id: 'c', animal_id: 'ZZ01', seq: 3, block: 'main', date: '2026-12-22', phase: 'lever', step: 'lever train', session_no: 2, done: false },
    { id: 'd', animal_id: 'ZZ03', seq: 1, block: 'main', date: '2026-12-22', phase: 'lever', step: 'lever train', session_no: 1, done: false },
  ],
  checks: [
    { id: 'k1', session_id: 'a', animal_id: 'ZZ01', name: 'RESPAN', done: false, removed: false },
    { id: 'k2', session_id: 'a', animal_id: 'ZZ01', name: 'Stack registration', done: true, removed: false },
    { id: 'k3', session_id: 'b', animal_id: 'ZZ01', name: 'Behavior analysis', done: false, removed: true },
  ],
  weights: [{ id: 'w1', animal_id: 'ZZ01', date: '2026-12-22', weight: 23, food: 2.5 }],
  regions: [{ id: 'r1', animal_id: 'ZZ01', name: 'big A', sampling_done: true, spinetrack_done: false, sampling_at: '2026-12-21T10:00:00Z' }],
  tasks: [{ id: 't1', task: 'order mice', owner: 'a', due: '2026-12-24', done: false }],
  cages: [{ id: '7' }], protocols: [], lists: [], check_templates: [], changelog: [],
};

/** Write to bytes and read back, the way Excel would open the file. */
async function roundTrip(wb: ExcelJS.Workbook) {
  const out = new ExcelJS.Workbook();
  await out.xlsx.load(await wb.xlsx.writeBuffer() as ArrayBuffer);
  return out;
}
const column = (ws: ExcelJS.Worksheet, header: string) => {
  const heads = (ws.getRow(1).values as unknown[]).map(String);
  const j = heads.indexOf(header);
  const out: unknown[] = [];
  ws.eachRow((row, n) => n > 1 && out.push(row.getCell(j).value));
  return out;
};

describe('excel exports', () => {
  it('weight points carry what was done that day', () => {
    expect(weightPoints(db, 'ZZ01')).toEqual([
      { date: '2026-12-20', weight: 24, labels: ['baseline spines'], phase: 'spines' },
      { date: '2026-12-22', weight: 23, labels: [], phase: null },
    ]);
  });

  it('animal file: four sheets, planned and done rows, real dates, open checks only', async () => {
    const wb = await roundTrip(await buildAnimal(ExcelJS, db, db.animals[0], '2026-12-22'));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Timeline', 'Open analyses', 'Weight']);
    const t = wb.getWorksheet('Timeline')!;
    expect(column(t, 'Status')).toEqual(['done', 'done', 'planned']);
    const d = t.getRow(2).getCell(2);
    expect(d.value).toEqual(new Date('2026-12-20T00:00:00Z'));
    expect(d.numFmt).toBe('dd-mm-yy');
    expect(column(wb.getWorksheet('Open analyses')!, 'Analysis to do')).toEqual(['RESPAN', 'SpineTrack over time']);
    expect(column(wb.getWorksheet('Weight')!, 'Weight (g)')).toEqual([24, 23]);
  });

  it('several animals in one file: a sheet each', async () => {
    const wb = await roundTrip(await buildAnimalsOneFile(ExcelJS, db, [db.animals[0], db.animals[2]], '2026-12-22'));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['ZZ01', 'ZZ03']);
  });

  it('summary: one row per animal, filters, Hebrew kept, counts add up', async () => {
    const wb = await roundTrip(buildSummary(ExcelJS, db, filterAnimals(db, {}), '2026-12-22'));
    const a = wb.getWorksheet('Animals')!;
    expect(column(a, 'ID')).toEqual(['ZZ01', 'ZZ02', 'ZZ03']);
    expect(column(a, 'Remark')[0]).toBe('הערה בעברית');
    expect(column(a, 'Open analyses')[0]).toBe(1);
    expect(column(wb.getWorksheet('Counts')!, 'Total')).toEqual([1, 1, 1, 3]);
    expect(filterAnimals(db, { alive: true }).map((x) => x.id)).toEqual(['ZZ01', 'ZZ03']);
    expect(filterAnimals(db, { project: 'q' }).map((x) => x.id)).toEqual(['ZZ03']);
  });

  it('viruses: Cre gets no expression counts, other lots do', async () => {
    const wb = await roundTrip(buildSurgeriesViruses(ExcelJS, db));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Viruses', 'Surgeries', 'Dilutions', 'Rejections']);
    const v = wb.getWorksheet('Viruses')!;
    expect(column(v, 'Lot ID')).toEqual(['C1', 'G1', 'V1']);
    expect(column(v, 'Animals used')).toEqual([2, 1, 1]);
    expect(column(v, 'Not expressed')).toEqual([null, 1, 0]);
    expect(column(wb.getWorksheet('Dilutions')!, 'Dilution').slice(0, 2)).toEqual(['1:800', '1:800']);
    expect(wb.getWorksheet('Rejections')!.getRow(2).getCell(1).value).toBe('no expression');
  });

  it('week: living animals in an experiment only, done marked', async () => {
    const wb = await roundTrip(buildWeek(ExcelJS, db, '2026-12-20'));
    const ws = wb.getWorksheet('Week')!;
    expect(ws.getRow(1).getCell(2).value).toBe('Sunday 20-12');
    expect(ws.getRow(2).getCell(1).value).toBe('ZZ01');
    expect(ws.getRow(2).getCell(2).value).toBe('✓ baseline spines (a)');
    expect(ws.getRow(2).getCell(4).value).toBe('lever train 2');
    expect(ws.getRow(3).getCell(1).value).not.toBe('ZZ03'); // holding: off the board
  });

  it('spine tracking results: x for the comparison, yellow where calcium exists too', async () => {
    const withRegion = { ...db, regions: [{ id: 'r9', animal_id: 'ZZ01', name: 'big A', end_reason: 'region died', spinetrack_done: false, timepoints: [{ session_id: 'a', calcium: true }] }] };
    const ws = (await roundTrip(buildSpineResults(ExcelJS, withRegion))).getWorksheet('Spine tracking')!;
    expect(ws.getRow(3).getCell(1).value).toBe('2-task');
    expect((ws.getRow(4).values as unknown[]).slice(1)).toEqual(['Animal', 'Region', 'Ended', 'baseline', 'SpineTrack', 'Note']);
    expect((ws.getRow(5).values as unknown[]).slice(1, 6)).toEqual(['ZZ01', 'big A', 'region died', 'x', 'to do']);
    expect((ws.getRow(5).getCell(4).fill as any).fgColor.argb).toBe('FFFFF2A8');
  });

  it('backup: every table is a sheet', async () => {
    const wb = await roundTrip(buildBackup(ExcelJS, db));
    expect(wb.worksheets.length).toBe(13);
    expect(wb.getWorksheet('Animals')!.rowCount).toBe(4);
  });
});
