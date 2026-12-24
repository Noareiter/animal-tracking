// The weekend feeding form (the facility's "animal care request" sheet) as a
// PDF, filled from the daily food amounts on the cages page.
//
// The file is made from a template: the lab's blank form, holding the printed
// header and the column titles only. The template and everything about one
// lab (its name, where the room is, who to call) are kept in the database,
// never in the code.
import { addDays, weekday } from './dates';
import { pageHtml } from './formPage';
import { Row } from './ops';

export interface Box { key: string; grams: number[]; word: string; color: string }

/** Which box in the cabinet holds pieces of which weight. */
export const BOXES: Box[] = [
  { key: 'red', grams: [2.5, 2.65], word: 'אדומה', color: 'EE0000' },
  { key: 'green', grams: [2.8], word: 'ירוקה', color: '00B050' },
  { key: 'blue', grams: [3], word: 'כחולה', color: '1F3864' },
];

const round2 = (n: number) => Math.round(n * 100) / 100;
export const boxFor = (grams: number): Box | null => BOXES.find((b) => b.grams.includes(round2(grams))) ?? null;

export interface FeedingRow { cage: string; names: string[]; inCage: number; box: Box }
export interface FeedingPlan {
  rows: FeedingRow[];
  /** animals whose amount matches no box; the form is not made while any exist */
  problems: { name: string; grams: number }[];
  /** cages whose animals get pieces from different boxes: a typing mistake, the form is not made */
  mixed: string[];
}

const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/**
 * One line for each cage. Only animals with a daily amount are named; cage
 * mates on free food still count in "animals in cage". A cage never has two
 * box colours, so one that does is reported instead of written.
 */
export function feedingPlan(housed: Row[]): FeedingPlan {
  const rows: FeedingRow[] = [];
  const problems: FeedingPlan['problems'] = [];
  const mixed: string[] = [];
  const cages = [...new Set(housed.map((a) => String(a.cage_id)))].sort(byNumber);
  for (const cage of cages) {
    const mates = housed.filter((a) => String(a.cage_id) === cage);
    const lines: FeedingRow[] = [];
    for (const box of BOXES) {
      const names = mates.filter((a) => typeof a.food_per_day === 'number' && a.food_per_day > 0 && boxFor(a.food_per_day) === box)
        .map((a) => String(a.name)).sort(byNumber);
      if (names.length) lines.push({ cage, names, inCage: mates.length, box });
    }
    if (lines.length > 1) mixed.push(cage);
    else rows.push(...lines);
    for (const a of mates) {
      if (typeof a.food_per_day === 'number' && a.food_per_day > 0 && !boxFor(a.food_per_day)) problems.push({ name: String(a.name), grams: a.food_per_day });
    }
  }
  problems.sort((a, b) => byNumber(a.name, b.name));
  return { rows, problems, mixed };
}

export type Weekend = 'fri' | 'sat' | 'both';

/** The coming Friday and Saturday. On a Saturday, "both" means next week's pair. */
export function weekendDates(today: string, which: Weekend): string[] {
  const fri = addDays(today, (5 - weekday(today) + 7) % 7);
  const sat = addDays(today, (6 - weekday(today) + 7) % 7);
  if (which === 'fri') return [fri];
  if (which === 'sat') return [sat];
  return [fri, addDays(fri, 1)];
}

/** dd.mm.yy, the way the form is filled by hand. */
export function formDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y.slice(2)}`;
}

/** What the lab types once: kept in the `meta` table under this id. */
export const FORM_DETAILS_ID = 'feeding_form';
export interface FormDetails { lab: string; location: string; room: string; contacts: string }
export const formDetails = (meta: Row[] | undefined): FormDetails => {
  const m = meta?.find((r) => r.id === FORM_DETAILS_ID) ?? {};
  return { lab: m.lab ?? '', location: m.location ?? '', room: m.room ?? '', contacts: m.contacts ?? '' };
};

/** The blank form, kept as base64 text in the `meta` table under this id. */
export const FORM_TEMPLATE_ID = 'feeding_form_template';
export function formTemplate(meta: Row[] | undefined): Uint8Array | null {
  const b64 = meta?.find((r) => r.id === FORM_TEMPLATE_ID)?.docx;
  if (typeof b64 !== 'string' || !b64) return null;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ---- Word XML ----

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lines = (s: string) => s.split('\n').map((l) => l.trim()).filter(Boolean);
const HEBREW = /[\u0590-\u05FF]/;
const FONT = '<w:rFonts w:asciiTheme="minorBidi" w:hAnsiTheme="minorBidi"/>';

function run(text: string, extra = ''): string {
  const rtl = HEBREW.test(text) ? '<w:rtl/>' : '';
  return `<w:r><w:rPr>${FONT}${extra}${rtl}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}
const para = (runs: string) => `<w:p><w:pPr><w:bidi/><w:jc w:val="center"/><w:rPr>${FONT}</w:rPr></w:pPr>${runs}</w:p>`;
// column widths of the template table, in fiftieths of a percent
const WIDTHS = [468, 468, 334, 601, 468, 468, 468, 468, 468, 789];
const cell = (i: number, paras: string[]) => `<w:tc><w:tcPr><w:tcW w:w="${WIDTHS[i]}" w:type="pct"/></w:tcPr>${paras.length ? paras.join('') : para('')}</w:tc>`;
const text = (s: string) => para(run(s));

export function rowXml(r: FeedingRow, d: FormDetails, dates: string[]): string {
  const colour = `<w:color w:val="${r.box.color}"/>`;
  const big = '<w:sz w:val="28"/><w:szCs w:val="28"/>';
  return '<w:tr><w:trPr><w:trHeight w:val="970"/></w:trPr>' + [
    [...lines(d.lab).map(text), ...dates.map((x) => text(formDate(x)))],
    lines(d.location).map(text),
    lines(d.room).map(text),
    [text(r.names.join(' '))],
    [text('1')],
    [text(String(r.inCage))],
    [text('אוכל')],
    [text('פעם ביום')],
    [text(r.names.length > 1 ? 'חתיכה אחת ביום לכל חיה' : 'חתיכה אחת ביום')],
    [para(run('קופסא ', colour) + run(r.box.word, `<w:b/><w:bCs/>${colour}${big}`) + run(' בארון', colour))],
  ].map((paras, i) => cell(i, paras)).join('') + '</w:tr>';
}

/** Put the lines into the template's table, after its two title rows. */
export function fillDocument(templateXml: string, rows: FeedingRow[], d: FormDetails, dates: string[]): string {
  const at = templateXml.indexOf('</w:tbl>');
  if (at < 0) throw new Error('The form template has no table.');
  return templateXml.slice(0, at) + rows.map((r) => rowXml(r, d, dates)).join('') + templateXml.slice(at);
}

/** Who to call, one line each, at the bottom of the page. */
export function fillFooter(templateXml: string, d: FormDetails): string {
  const open = templateXml.indexOf('>', templateXml.indexOf('<w:ftr')) + 1;
  const ps = lines(d.contacts).map((l) => `<w:p><w:pPr><w:pStyle w:val="Footer"/><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`);
  return templateXml.slice(0, open) + (ps.join('') || '<w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr></w:p>') + '</w:ftr>';
}

/** How many lines fit on one page under the header and the title rows. */
export const LINES_PER_PAGE = 6;

/** The parts of the blank form the page is drawn from. */
export async function templateParts(template: ArrayBuffer | Uint8Array): Promise<{ header: string; document: string; footer: string }> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(template);
  const doc = zip.file('word/document.xml'), foot = zip.file('word/footer1.xml'), head = zip.file('word/header1.xml');
  if (!doc || !foot) throw new Error('The form template is not the expected file.');
  return { header: head ? await head.async('string') : '', document: await doc.async('string'), footer: await foot.async('string') };
}

/** The filled form, one HTML page for every LINES_PER_PAGE lines. */
export async function formPages(template: ArrayBuffer | Uint8Array, rows: FeedingRow[], d: FormDetails, dates: string[]): Promise<string[]> {
  const parts = await templateParts(template);
  const footer = fillFooter(parts.footer, d);
  const pages: string[] = [];
  for (let i = 0; i < rows.length; i += LINES_PER_PAGE) {
    pages.push(pageHtml(parts.header, fillDocument(parts.document, rows.slice(i, i + LINES_PER_PAGE), d, dates), footer));
  }
  return pages;
}

export const formFileName = (dates: string[]) => `האכלה ${dates.map(formDate).join(' + ')}.pdf`;
