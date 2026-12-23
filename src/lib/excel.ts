// Builders for the Excel exports. Each takes the data and returns a workbook;
// nothing here touches the screen, so the same code is tested in Node.
// Files hold values only (no formulas) and are correct as of the export moment.

import type ExcelJS from 'exceljs';
import { DAY_NAMES, addDays, daysBetween, isWorkday, weekday } from './dates';
import { DB, Row, isAlive, openChecks } from './ops';
import { spineResults } from './results';
import { label } from './schedule';

type XL = typeof ExcelJS;
type Sheet = ExcelJS.Worksheet;

export interface Col {
  header: string;
  get: (r: Row) => unknown;
  width?: number;
  kind?: 'date' | 'pct' | 'text' | 'calc';
}

const DATE_FMT = 'dd-mm-yy';
const HEAD_FILL = 'FFE9ECEF';
const CALC_FILL = 'FFFFF1D6';
const PHASE_FILL: Record<string, string> = {
  spines: 'FFE7F0FF', lever: 'FFFFF1D6', droplet: 'FFDFF5EA', tuft: 'FFF1E6FB', recall: 'FFFFE4E1', reconstruction: 'FFE9ECEF',
};

const toDate = (iso: unknown) => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? new Date(iso.slice(0, 10) + 'T00:00:00Z') : null);
const yn = (v: unknown) => (v == null ? null : v ? 'yes' : 'no');
const byId = (a: Row, b: Row) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true });

function styleHead(cell: ExcelJS.Cell, calc = false) {
  cell.font = { bold: true };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: calc ? CALC_FILL : HEAD_FILL } };
  cell.border = { bottom: { style: 'thin', color: { argb: 'FF9AA3AE' } } };
  cell.alignment = { vertical: 'middle', wrapText: true };
}

/** Write a table at `top` (1-based row). Returns the row after the last one written. */
export function addTable(ws: Sheet, cols: Col[], rows: Row[], top = 1, opts: { filter?: boolean; freeze?: boolean } = {}): number {
  const widths = cols.map((c) => c.width ?? Math.max(c.header.length + 2, 8));
  cols.forEach((c, j) => {
    const cell = ws.getCell(top, j + 1);
    cell.value = c.header;
    styleHead(cell, c.kind === 'calc');
  });
  rows.forEach((r, i) => {
    cols.forEach((c, j) => {
      let v = c.get(r);
      if (v == null || v === '') return;
      const cell = ws.getCell(top + 1 + i, j + 1);
      if (c.kind === 'date') {
        const d = toDate(v);
        if (d) {
          cell.value = d;
          cell.numFmt = DATE_FMT;
          widths[j] = Math.max(widths[j], 10);
          return;
        }
      }
      if (typeof v === 'boolean') v = v ? 'yes' : 'no';
      if (typeof v === 'object') v = JSON.stringify(v);
      cell.value = v as ExcelJS.CellValue;
      if (c.kind === 'pct') cell.numFmt = '0%';
      if (typeof v === 'string') {
        if (v.length > 40 || c.kind === 'text') cell.alignment = { wrapText: true, vertical: 'top' };
        if (c.width == null) widths[j] = Math.max(widths[j], Math.min(v.length + 2, 45));
      }
    });
  });
  cols.forEach((_, j) => {
    const col = ws.getColumn(j + 1);
    col.width = Math.max(col.width ?? 0, widths[j]);
  });
  if (opts.freeze !== false && top === 1) ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 1 }];
  if (opts.filter !== false && rows.length && top === 1) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + rows.length, column: cols.length } };
  return top + 1 + rows.length;
}

// ---------------------------------------------------------------- derived values

export interface WeightPoint { date: string; weight: number; labels: string[]; phase: string | null }

export function weightPoints(db: DB, animalId: string): WeightPoint[] {
  const m = new Map<string, WeightPoint>();
  const sessions = db.sessions.filter((s) => s.animal_id === animalId).sort((a, b) => a.seq - b.seq);
  for (const w of db.weights) if (w.animal_id === animalId) m.set(w.date, { date: w.date, weight: w.weight, labels: [], phase: null });
  for (const s of sessions) if (s.done && s.weight != null) m.set(s.date, { date: s.date, weight: s.weight, labels: [], phase: s.phase });
  for (const s of sessions) {
    const p = s.done ? m.get(s.date) : undefined;
    if (p) {
      p.labels.push(label(s as any));
      p.phase = p.phase ?? s.phase;
    }
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function animalFacts(db: DB, a: Row, today: string) {
  const surgeries = db.surgeries.filter((s) => s.animal_id === a.id).sort((x, y) => (x.date ?? '').localeCompare(y.date ?? ''));
  const surgery = surgeries[surgeries.length - 1] as Row | undefined;
  const pts = weightPoints(db, a.id);
  const last = pts[pts.length - 1];
  const sessions = db.sessions.filter((s) => s.animal_id === a.id);
  const done = sessions.filter((s) => s.done).sort((x, y) => x.date.localeCompare(y.date));
  const lastDone = done[done.length - 1] as Row | undefined;
  return {
    surgery,
    points: pts,
    age_weeks: a.dob ? Math.round((daysBetween(a.dob, a.end_date ?? today) / 7) * 10) / 10 : null,
    ready_date: surgery?.date ? addDays(surgery.date, a.ready_days ?? 21) : null,
    days_since_surgery: surgery?.date ? daysBetween(surgery.date, today) : null,
    last_weight: last?.weight ?? null,
    last_weight_date: last?.date ?? null,
    pct_of_start: last && a.start_weight ? last.weight / a.start_weight : null,
    sessions_done: done.length,
    last_phase: lastDone?.phase ?? a.legacy_last_phase ?? null,
    last_session_date: lastDone?.date ?? a.legacy_last_session_date ?? null,
    open_checks: openChecks(db, today).filter((c) => c.animal_id === a.id).length,
  };
}

// ---------------------------------------------------------------- 1. full backup

const BACKUP_SHEETS: [string, string][] = [
  ['Animals', 'animals'], ['Sessions', 'sessions'], ['Checks', 'checks'], ['Weights', 'weights'], ['Regions', 'regions'],
  ['Surgeries', 'surgeries'], ['Viruses', 'viruses'], ['Protocols', 'protocols'], ['Cages', 'cages'], ['Tasks', 'tasks'],
  ['Lists', 'lists'], ['CheckTemplates', 'check_templates'], ['ChangeLog', 'changelog'],
];
const isDateKey = (k: string) => ['dob', 'date', 'restriction_start', 'recall_start', 'added', 'due'].includes(k) || k.endsWith('_date');

export function buildBackup(X: XL, db: DB): ExcelJS.Workbook {
  const wb = new X.Workbook();
  for (const [sheet, table] of BACKUP_SHEETS) {
    const rows = db[table] ?? [];
    const keys: string[] = [];
    for (const r of rows) for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
    if (!keys.length) keys.push('id');
    addTable(wb.addWorksheet(sheet), keys.map((k) => ({ header: k, get: (r: Row) => r[k], kind: isDateKey(k) ? 'date' as const : undefined })), rows);
  }
  return wb;
}

// ---------------------------------------------------------------- 2. animal page

function summaryPairs(db: DB, a: Row, today: string): [string, unknown, ('date' | 'pct')?][] {
  const f = animalFacts(db, a, today);
  const s = f.surgery;
  return [
    ['Animal', a.name], ['Status', a.status], ['Project', a.project], ['Sex', a.sex], ['DOB', a.dob, 'date'], ['Age (weeks)', f.age_weeks],
    ['Group', a.group], ['Task group', a.task_group], ['Injection site', a.injection_site], ['Cage', a.cage_id],
    ['Surgery date', s?.date, 'date'], ['Ready date', f.ready_date, 'date'], ['Days since surgery', f.days_since_surgery],
    ['Start weight (g)', a.start_weight], ['Last weight (g)', f.last_weight], ['Last weighed', f.last_weight_date, 'date'],
    ['% of start', f.pct_of_start, 'pct'],
    ['10% loss limit (g)', a.start_weight ? Math.round(a.start_weight * 90) / 100 : null],
    ['20% loss limit (g)', a.start_weight ? Math.round(a.start_weight * 80) / 100 : null],
    ['Food (g/day)', a.food_per_day], ['Restriction start', a.restriction_start, 'date'], ['Sessions done', f.sessions_done],
    ['Open analysis checks', f.open_checks], ['Continues to recall', yn(a.continues_recall)],
    ['Rejection reason', a.rejection_reason], ['Rejection note', a.rejection_note], ['End date', a.end_date, 'date'], ['Remark', a.remark],
    ['Procedure', s?.procedure], ['Surgeon', s?.surgeon], ['Cre lot', s?.cre_lot], ['Cre dilution', s?.cre_dilution],
    ['Calcium lot', s?.calcium_lot], ['Calcium expression', yn(s?.expr_calcium)], ['Structural lot', s?.structural_lot],
    ['Structural expression', yn(s?.expr_structural)], ['Glu lot', s?.glu_lot], ['Glu expression', yn(s?.expr_glu)],
    ['Dura removed', yn(s?.dura_removed)], ['Window quality', s?.window_quality], ['Surgery remark', s?.remark],
  ];
}

function writePairs(ws: Sheet, pairs: [string, unknown, ('date' | 'pct')?][], top = 1): number {
  let r = top;
  for (const [k, v, kind] of pairs) {
    if (v == null || v === '') continue;
    ws.getCell(r, 1).value = k;
    ws.getCell(r, 1).font = { bold: true };
    const cell = ws.getCell(r, 2);
    const d = kind === 'date' ? toDate(v) : null;
    cell.value = (d ?? v) as ExcelJS.CellValue;
    cell.alignment = { horizontal: 'left', wrapText: true, vertical: 'top' };
    if (d) cell.numFmt = DATE_FMT;
    if (kind === 'pct') cell.numFmt = '0%';
    r++;
  }
  ws.getColumn(1).width = 22;
  ws.getColumn(2).width = 34;
  return r;
}

function timelineCols(db: DB, a: Row, today: string): Col[] {
  const openNow = openChecks(db, today);
  const open = (s: Row) => openNow.filter((c) => c.session_id === s.id).map((c) => c.name).join(', ');
  return [
    { header: '#', get: (s) => s.seq, width: 5 },
    { header: 'Date', get: (s) => s.date, kind: 'date' },
    { header: 'Day', get: (s) => DAY_NAMES[weekday(s.date)].slice(0, 3), width: 6 },
    { header: 'Status', get: (s) => (s.done ? 'done' : 'planned'), width: 9 },
    { header: 'Phase', get: (s) => s.phase },
    { header: 'Step', get: (s) => s.step, width: 26 },
    { header: 'Session #', get: (s) => s.session_no ?? s.cycle },
    { header: 'Weight (g)', get: (s) => s.weight },
    { header: '% of start', get: (s) => (s.weight != null && a.start_weight ? s.weight / a.start_weight : null), kind: 'pct' },
    { header: 'Food (g)', get: (s) => s.food },
    { header: 'Success %', get: (s) => s.success, kind: 'pct' },
    { header: 'Recorded', get: (s) => yn(s.recorded) },
    { header: 'Who', get: (s) => s.who },
    { header: 'Open analyses', get: open, width: 30 },
    { header: 'Path', get: (s) => s.path, width: 30 },
    { header: 'Comments', get: (s) => s.comments, width: 50, kind: 'text' },
  ];
}

function openAnalysisRows(db: DB, a: Row, today: string): Row[] {
  const openNow = openChecks(db, today);
  const sessions = db.sessions.filter((s) => s.animal_id === a.id).sort((x, y) => x.seq - y.seq);
  const rows: Row[] = [];
  for (const s of sessions) {
    for (const c of openNow) if (c.session_id === s.id) rows.push({ date: s.date, what: label(s as any), check: c.name });
  }
  for (const r of db.regions ?? []) {
    if (r.animal_id === a.id && r.sampling_done && !r.spinetrack_done) rows.push({ date: r.sampling_at?.slice(0, 10), what: `Region: ${r.name}`, check: 'SpineTrack over time' });
  }
  return rows;
}
const OPEN_COLS: Col[] = [
  { header: 'Date', get: (r) => r.date, kind: 'date' },
  { header: 'Session / region', get: (r) => r.what, width: 30 },
  { header: 'Analysis to do', get: (r) => r.check, width: 26 },
];
const WEIGHT_COLS = (a: Row): Col[] => [
  { header: 'Date', get: (p) => p.date, kind: 'date' },
  { header: 'Weight (g)', get: (p) => p.weight },
  { header: '% of start', get: (p) => (a.start_weight ? p.weight / a.start_weight : null), kind: 'pct' },
  { header: 'What was done', get: (p) => p.labels.join(', '), width: 40 },
];

export type ChartMaker = (animal: Row, points: WeightPoint[]) => Promise<{ base64: string; width: number; height: number } | null>;

async function addChart(wb: ExcelJS.Workbook, ws: Sheet, a: Row, pts: WeightPoint[], chart: ChartMaker | undefined, col: number, row: number) {
  const img = chart && pts.length ? await chart(a, pts) : null;
  if (!img) return 0;
  const id = wb.addImage({ base64: img.base64, extension: 'png' });
  ws.addImage(id, { tl: { col, row }, ext: { width: img.width, height: img.height } });
  return Math.ceil(img.height / 20) + 1; // rows the picture covers
}

/** One animal, four sheets: Summary, Timeline, Open analyses, Weight (table + chart). */
export async function buildAnimal(X: XL, db: DB, a: Row, today: string, chart?: ChartMaker): Promise<ExcelJS.Workbook> {
  const wb = new X.Workbook();
  const sessions = db.sessions.filter((s) => s.animal_id === a.id).sort((x, y) => x.seq - y.seq);
  writePairs(wb.addWorksheet('Summary'), summaryPairs(db, a, today));
  addTable(wb.addWorksheet('Timeline'), timelineCols(db, a, today), sessions);
  addTable(wb.addWorksheet('Open analyses'), OPEN_COLS, openAnalysisRows(db, a, today));
  const ws = wb.addWorksheet('Weight');
  const pts = weightPoints(db, a.id);
  addTable(ws, WEIGHT_COLS(a), pts as unknown as Row[]);
  await addChart(wb, ws, a, pts, chart, 5, 0);
  return wb;
}

/** Several animals in one file: one sheet per animal with everything stacked. */
export async function buildAnimalsOneFile(X: XL, db: DB, animals: Row[], today: string, chart?: ChartMaker): Promise<ExcelJS.Workbook> {
  const wb = new X.Workbook();
  for (const a of animals) {
    const ws = wb.addWorksheet(String(a.name).replace(/[\\/?*[\]:]/g, '_').slice(0, 31));
    const sessions = db.sessions.filter((s) => s.animal_id === a.id).sort((x, y) => x.seq - y.seq);
    const pts = weightPoints(db, a.id);
    const afterSummary = writePairs(ws, summaryPairs(db, a, today));
    const chartRows = await addChart(wb, ws, a, pts, chart, 3, 0);
    let r = Math.max(afterSummary, chartRows + 1) + 1;
    const title = (text: string) => {
      ws.getCell(r, 1).value = text;
      ws.getCell(r, 1).font = { bold: true, size: 13 };
      r++;
    };
    title('Timeline');
    r = addTable(ws, timelineCols(db, a, today), sessions, r, { filter: false, freeze: false }) + 1;
    const open = openAnalysisRows(db, a, today);
    if (open.length) {
      title('Open analyses');
      r = addTable(ws, OPEN_COLS, open, r, { filter: false, freeze: false }) + 1;
    }
    ws.getColumn(1).width = 22;
    ws.getColumn(2).width = 14;
  }
  return wb;
}

// ---------------------------------------------------------------- 3. summary table

export interface Filters { project?: string; group?: string; task_group?: string; status?: string; alive?: boolean }

export function filterAnimals(db: DB, f: Filters): Row[] {
  return db.animals
    .filter((a) => (!f.project || a.project === f.project) && (!f.group || a.group === f.group) && (!f.task_group || a.task_group === f.task_group)
      && (!f.status || a.status === f.status) && (!f.alive || isAlive(a)))
    .sort(byId);
}

export function buildSummary(X: XL, db: DB, animals: Row[], today: string): ExcelJS.Workbook {
  const wb = new X.Workbook();
  const facts = new Map(animals.map((a) => [a.id, animalFacts(db, a, today)]));
  const F = (a: Row) => facts.get(a.id)!;
  const cols: Col[] = [
    { header: 'ID', get: (a) => a.name }, { header: 'Project', get: (a) => a.project }, { header: 'Sex', get: (a) => a.sex },
    { header: 'DOB', get: (a) => a.dob, kind: 'date' }, { header: 'Age (weeks)', get: (a) => F(a).age_weeks }, { header: 'Cage', get: (a) => a.cage_id },
    { header: 'Surgery date', get: (a) => F(a).surgery?.date, kind: 'date' }, { header: 'Procedure', get: (a) => F(a).surgery?.procedure },
    { header: 'Surgeon', get: (a) => F(a).surgery?.surgeon }, { header: 'Injection site', get: (a) => a.injection_site },
    { header: 'Cre lot', get: (a) => F(a).surgery?.cre_lot }, { header: 'Cre dilution', get: (a) => F(a).surgery?.cre_dilution },
    { header: 'Calcium lot', get: (a) => F(a).surgery?.calcium_lot }, { header: 'Calcium expr.', get: (a) => yn(F(a).surgery?.expr_calcium) },
    { header: 'Structural lot', get: (a) => F(a).surgery?.structural_lot }, { header: 'Structural expr.', get: (a) => yn(F(a).surgery?.expr_structural) },
    { header: 'Glu lot', get: (a) => F(a).surgery?.glu_lot }, { header: 'Glu expr.', get: (a) => yn(F(a).surgery?.expr_glu) },
    { header: 'Window quality', get: (a) => F(a).surgery?.window_quality },
    { header: 'Group', get: (a) => a.group }, { header: 'Task group', get: (a) => a.task_group }, { header: 'Continues to recall', get: (a) => yn(a.continues_recall) },
    { header: 'Status', get: (a) => a.status }, { header: 'Rejection reason', get: (a) => a.rejection_reason },
    { header: 'Rejection note', get: (a) => a.rejection_note, kind: 'text', width: 30 },
    { header: 'Ready date', get: (a) => F(a).ready_date, kind: 'date' }, { header: 'Days since surgery', get: (a) => F(a).days_since_surgery },
    { header: 'Last phase reached', get: (a) => F(a).last_phase }, { header: 'Last session date', get: (a) => F(a).last_session_date, kind: 'date' },
    { header: 'Sessions done', get: (a) => F(a).sessions_done || null }, { header: 'Open analyses', get: (a) => F(a).open_checks || null },
    { header: 'Start weight (g)', get: (a) => a.start_weight }, { header: 'Last weight (g)', get: (a) => F(a).last_weight },
    { header: '% of start', get: (a) => F(a).pct_of_start, kind: 'pct' }, { header: 'Food (g/day)', get: (a) => a.food_per_day },
    { header: 'Restriction start', get: (a) => a.restriction_start, kind: 'date' }, { header: 'End date', get: (a) => a.end_date, kind: 'date' },
    { header: 'Remark', get: (a) => [a.remark, a.notes].filter(Boolean).join(' '), kind: 'text', width: 45 },
  ];
  addTable(wb.addWorksheet('Animals'), cols, animals);
  const groups = [...new Set(animals.map((a) => a.group ?? 'no group'))].sort();
  const statuses = [...new Set(animals.map((a) => a.status ?? 'unknown'))].sort();
  const count = (s: string, g?: string) => animals.filter((a) => (a.status ?? 'unknown') === s && (g == null || (a.group ?? 'no group') === g)).length;
  const rows: Row[] = statuses.map((s) => ({ s, ...Object.fromEntries(groups.map((g) => [g, count(s, g)])), total: count(s) }));
  rows.push({ s: 'Total', ...Object.fromEntries(groups.map((g) => [g, animals.filter((a) => (a.group ?? 'no group') === g).length])), total: animals.length });
  addTable(wb.addWorksheet('Counts'), [{ header: 'Status', get: (r) => r.s, width: 16 }, ...groups.map((g) => ({ header: g, get: (r: Row) => r[g] })), { header: 'Total', get: (r) => r.total }], rows, 1, { filter: false });
  return wb;
}

// ---------------------------------------------------------------- 4. surgeries + viruses

const SLOT: Record<string, [string, string | null]> = {
  Cre: ['cre_lot', null], Calcium: ['calcium_lot', 'expr_calcium'], Structural: ['structural_lot', 'expr_structural'], Glu: ['glu_lot', 'expr_glu'],
};
const lotUsed = (db: DB, v: Row) => db.surgeries.filter((s) => String(s[SLOT[v.type]?.[0] ?? ''] ?? '').toUpperCase() === v.id);

export function buildSurgeriesViruses(X: XL, db: DB): ExcelJS.Workbook {
  const wb = new X.Workbook();
  const animal = new Map(db.animals.map((a) => [a.id, a]));
  const A = (s: Row) => animal.get(s.animal_id) ?? {};
  const outcome = (s: Row) => (A(s).status === 'rejected' ? 'rejected' : A(s).status === 'post-surgery' ? 'waiting' : A(s).status ?? null);

  const vrows = [...db.viruses].sort(byId).map((v) => {
    const used = lotUsed(db, v);
    const e = SLOT[v.type]?.[1];
    const dates = used.map((s) => s.date).filter(Boolean).sort();
    return {
      ...v, used: used.length,
      yes: e ? used.filter((s) => s[e] === true).length : null,
      no: e ? used.filter((s) => s[e] === false).length : null,
      unknown: e ? used.filter((s) => s[e] == null).length : null,
      first: dates[0], last: dates[dates.length - 1],
    };
  });
  addTable(wb.addWorksheet('Viruses'), [
    { header: 'Lot ID', get: (v) => v.id }, { header: 'Type', get: (v) => v.type }, { header: 'Name', get: (v) => v.name, width: 26 },
    { header: 'Box', get: (v) => v.box }, { header: 'Aliquot / date', get: (v) => v.aliquot }, { header: 'Source', get: (v) => v.source },
    { header: 'Status', get: (v) => v.status }, { header: 'Animals used', get: (v) => v.used, kind: 'calc' },
    { header: 'Expressed', get: (v) => v.yes, kind: 'calc' }, { header: 'Not expressed', get: (v) => v.no, kind: 'calc' },
    { header: 'Unknown', get: (v) => v.unknown, kind: 'calc' }, { header: 'First used', get: (v) => v.first, kind: 'date' },
    { header: 'Last used', get: (v) => v.last, kind: 'date' }, { header: 'Notes', get: (v) => v.notes, kind: 'text', width: 45 },
  ], vrows);

  const surg = [...db.surgeries].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  addTable(wb.addWorksheet('Surgeries'), [
    { header: 'Date', get: (s) => s.date, kind: 'date' }, { header: 'Animal', get: (s) => A(s).name ?? s.animal_id },
    { header: 'DOB', get: (s) => A(s).dob, kind: 'date' },
    { header: 'Age at surgery (weeks)', get: (s) => (A(s).dob && s.date ? Math.round((daysBetween(A(s).dob, s.date) / 7) * 10) / 10 : null) },
    { header: 'Procedure', get: (s) => s.procedure }, { header: 'Surgeon', get: (s) => s.surgeon },
    { header: 'Cre lot', get: (s) => s.cre_lot }, { header: 'Cre dilution', get: (s) => s.cre_dilution },
    { header: 'Calcium lot', get: (s) => s.calcium_lot }, { header: 'Calcium expr.', get: (s) => yn(s.expr_calcium) },
    { header: 'Structural lot', get: (s) => s.structural_lot }, { header: 'Structural expr.', get: (s) => yn(s.expr_structural) },
    { header: 'Glu lot', get: (s) => s.glu_lot }, { header: 'Glu expr.', get: (s) => yn(s.expr_glu) },
    { header: 'Dura removed', get: (s) => yn(s.dura_removed) }, { header: 'Window quality', get: (s) => s.window_quality },
    { header: 'Perfusion', get: (s) => yn(s.perfusion) }, { header: 'Dead', get: (s) => yn(s.dead) },
    { header: 'Outcome', get: outcome }, { header: 'Rejection reason', get: (s) => A(s).rejection_reason },
    { header: 'Rejection note', get: (s) => A(s).rejection_note, kind: 'text', width: 30 },
    { header: 'Remark', get: (s) => s.remark, kind: 'text', width: 60 },
  ], surg);

  // Cre dilutions: record only, Cre is never blamed for missing expression
  const cre = surg.filter((s) => s.cre_lot).sort((a, b) => String(a.cre_lot).localeCompare(String(b.cre_lot)) || String(a.cre_dilution ?? '').localeCompare(String(b.cre_dilution ?? ''), undefined, { numeric: true }));
  const anyExpr = (s: Row) => {
    const v = [s.expr_calcium, s.expr_structural, s.expr_glu].filter((x) => x != null);
    return v.length ? (v.every(Boolean) ? 'yes' : v.some(Boolean) ? 'partly' : 'no') : null;
  };
  const ws = wb.addWorksheet('Dilutions');
  let r = addTable(ws, [
    { header: 'Animal', get: (s) => A(s).name ?? s.animal_id }, { header: 'Surgery date', get: (s) => s.date, kind: 'date' },
    { header: 'Cre lot', get: (s) => s.cre_lot }, { header: 'Dilution', get: (s) => s.cre_dilution },
    { header: 'Injection site', get: (s) => A(s).injection_site }, { header: 'Expression (other viruses)', get: anyExpr },
    { header: 'Remark', get: (s) => s.remark, kind: 'text', width: 60 },
  ], cre);
  const combos = new Map<string, Row>();
  for (const s of cre) {
    const k = `${s.cre_lot}|${s.cre_dilution ?? ''}`;
    const c = combos.get(k) ?? { lot: s.cre_lot, dil: s.cre_dilution, names: [] as string[] };
    c.names.push(A(s).name ?? s.animal_id);
    combos.set(k, c);
  }
  r += 1;
  ws.getCell(r, 1).value = 'Per lot and dilution';
  ws.getCell(r, 1).font = { bold: true, size: 13 };
  addTable(ws, [
    { header: 'Cre lot', get: (c) => c.lot }, { header: 'Dilution', get: (c) => c.dil }, { header: 'Animals', get: (c) => c.names.length },
    { header: 'Which', get: (c) => c.names.join(', '), width: 50 },
  ], [...combos.values()], r + 1, { filter: false, freeze: false });

  // rejections
  const rejected = db.animals.filter((a) => a.status === 'rejected');
  const reasons = [...new Set(rejected.map((a) => a.rejection_reason ?? 'no reason given'))].sort();
  const rs = wb.addWorksheet('Rejections');
  let rr = addTable(rs, [{ header: 'Reason', get: (x) => x.reason, width: 26 }, { header: 'Animals', get: (x) => x.n }, { header: 'Which', get: (x) => x.names, width: 50 }],
    reasons.map((reason) => {
      const list = rejected.filter((a) => (a.rejection_reason ?? 'no reason given') === reason);
      return { reason, n: list.length, names: list.map((a) => a.name).join(', ') };
    }), 1, { filter: false, freeze: false });
  if (!rejected.length) rs.getCell(2, 1).value = 'No rejected animals yet.';
  rr += 2;
  rs.getCell(rr, 1).value = 'Reason by lot (Cre left out)';
  rs.getCell(rr, 1).font = { bold: true, size: 13 };
  const nonCre = db.viruses.filter((v) => v.type !== 'Cre').sort(byId);
  const rejectedIds = new Map(rejected.map((a) => [a.id, a.rejection_reason ?? 'no reason given']));
  addTable(rs, [
    { header: 'Lot', get: (x) => x.id }, { header: 'Type', get: (x) => x.type },
    ...reasons.map((reason) => ({ header: reason, get: (x: Row) => x[reason] || null })),
    { header: 'Rejected total', get: (x) => x.total || null },
  ], nonCre.map((v) => {
    const used = lotUsed(db, v).map((s) => rejectedIds.get(s.animal_id)).filter(Boolean) as string[];
    return { id: v.id, type: v.type, ...Object.fromEntries(reasons.map((x) => [x, used.filter((u) => u === x).length])), total: used.length };
  }), rr + 1, { filter: false, freeze: false });
  return wb;
}

// ---------------------------------------------------------------- 5. weekly schedule

export function buildWeek(X: XL, db: DB, start: string): ExcelJS.Workbook {
  const wb = new X.Workbook();
  const ws = wb.addWorksheet('Week');
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const living = new Set(db.animals.filter((a) => isAlive(a) && a.status !== 'holding').map((a) => a.id));
  const name = (id: string) => db.animals.find((a) => a.id === id)?.name ?? id;
  ws.getCell(1, 1).value = 'Animal';
  styleHead(ws.getCell(1, 1));
  days.forEach((d, i) => {
    const c = ws.getCell(1, i + 2);
    c.value = `${DAY_NAMES[i]} ${d.slice(8, 10)}-${d.slice(5, 7)}`;
    styleHead(c);
    ws.getColumn(i + 2).width = 24;
  });
  ws.getColumn(1).width = 12;
  const inWeek = db.sessions.filter((s) => s.date >= days[0] && s.date <= days[6] && living.has(s.animal_id));
  const ids = [...new Set(inWeek.map((s) => s.animal_id as string))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  let r = 2;
  for (const id of ids) {
    ws.getCell(r, 1).value = name(id);
    ws.getCell(r, 1).font = { bold: true };
    ws.getCell(r, 1).alignment = { vertical: 'top' };
    days.forEach((d, i) => {
      const list = inWeek.filter((s) => s.animal_id === id && s.date === d).sort((a, b) => a.seq - b.seq);
      const cell = ws.getCell(r, i + 2);
      cell.alignment = { wrapText: true, vertical: 'top' };
      if (!list.length) {
        if (!isWorkday(d)) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
        return;
      }
      cell.value = list.map((s) => `${s.done ? '✓ ' : ''}${label(s as any)}${s.who ? ` (${s.who})` : ''}`).join('\n');
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PHASE_FILL[list[0].phase ?? ''] ?? 'FFFFFFFF' } };
      if (!isWorkday(d) && list.some((s) => !s.done)) cell.font = { color: { argb: 'FFC0392B' }, bold: true };
    });
    r++;
  }
  const surg = db.surgeries.filter((s) => s.date >= days[0] && s.date <= days[6]);
  if (surg.length) {
    ws.getCell(r, 1).value = 'Surgeries';
    ws.getCell(r, 1).font = { bold: true };
    days.forEach((d, i) => {
      const list = surg.filter((s) => s.date === d);
      if (!list.length) return;
      const cell = ws.getCell(r, i + 2);
      cell.value = list.map((s) => `${name(s.animal_id)}${s.surgeon ? ` (${s.surgeon})` : ''}`).join('\n');
      cell.alignment = { wrapText: true, vertical: 'top' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE9A8' } };
    });
    r++;
  }
  const tasks = db.tasks.filter((t) => !t.done);
  if (tasks.length) {
    r += 1;
    ws.getCell(r, 1).value = 'Shared tasks';
    ws.getCell(r, 1).font = { bold: true, size: 13 };
    addTable(ws, [
      { header: 'Owner', get: (t) => t.owner }, { header: 'Task', get: (t) => t.task, kind: 'text' },
      { header: 'Due', get: (t) => t.due, kind: 'date' }, { header: 'Notes', get: (t) => t.notes, kind: 'text' },
    ], tasks, r + 1, { filter: false, freeze: false });
    ws.getColumn(1).width = 12;
  }
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 1 }];
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  return wb;
}

// ---------------------------------------------------------------- 6. spine tracking results

const YELLOW = 'FFFFF2A8';

/** One sheet, a table per task group one under the other. Yellow cell = calcium too. */
export function buildSpineResults(X: XL, db: DB): ExcelJS.Workbook {
  const wb = new X.Workbook();
  const ws = wb.addWorksheet('Spine tracking');
  ws.getColumn(1).width = 12;
  ws.getColumn(2).width = 26;
  ws.getColumn(3).width = 20;
  let r = 1;
  ws.getCell(r, 1).value = 'x = in the comparison. Yellow = calcium too.';
  ws.getCell(r, 1).font = { italic: true };
  r += 2;
  const tables = spineResults(db);
  if (!tables.length) ws.getCell(r, 1).value = 'No regions entered yet.';
  for (const t of tables) {
    ws.getCell(r, 1).value = t.group;
    ws.getCell(r, 1).font = { bold: true, size: 13 };
    r++;
    const heads = ['Animal', 'Region', 'Ended', ...t.columns.map((c) => c.label), 'SpineTrack', 'Note'];
    heads.forEach((h, j) => {
      ws.getCell(r, j + 1).value = h;
      styleHead(ws.getCell(r, j + 1));
      if (j >= 3 && j < 3 + t.columns.length) ws.getColumn(j + 1).width = Math.max(ws.getColumn(j + 1).width ?? 0, h.length + 3, 11);
    });
    r++;
    for (const row of t.rows) {
      ws.getCell(r, 1).value = row.animal.name;
      ws.getCell(r, 2).value = row.region.name;
      ws.getCell(r, 3).value = row.region.end_reason ?? null;
      t.columns.forEach((c, j) => {
        const v = row.cells[c.key];
        if (!v) return;
        const cell = ws.getCell(r, 4 + j);
        cell.value = 'x';
        cell.alignment = { horizontal: 'center' };
        if (v === 'calcium') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: YELLOW } };
      });
      ws.getCell(r, 4 + t.columns.length).value = row.region.spinetrack_done ? 'done' : 'to do';
      ws.getCell(r, 5 + t.columns.length).value = row.region.end_note ?? null;
      r++;
    }
    r++;
  }
  return wb;
}
