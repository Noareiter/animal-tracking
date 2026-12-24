// Draws the filled feeding form as HTML pages, read straight from the Word
// XML of the lab's blank form. The browser then turns each page into a
// picture for the PDF, so Hebrew and right-to-left text come out as on screen.
//
// Only what the form uses is understood: tables (with merged cells and cell
// borders), paragraphs (direction, alignment) and runs (bold, size, colour).

const PX = 1 / 15; // twentieths of a point -> CSS pixels
export const PAGE_W = 1056, PAGE_H = 816; // US Letter, landscape, at 96 dpi

const all = (xml: string, tag: string) => xml.match(new RegExp(`<w:${tag}[ >][\\s\\S]*?</w:${tag}>`, 'g')) ?? [];
const first = (xml: string, tag: string) => new RegExp(`<w:${tag}[ >][\\s\\S]*?</w:${tag}>`).exec(xml)?.[0] ?? '';
const attr = (xml: string, tag: string, name = 'val') => new RegExp(`<w:${tag}\\b[^>]*\\bw:${name}="([^"]*)"`).exec(xml)?.[1] ?? null;
const has = (xml: string, tag: string) => new RegExp(`<w:${tag}(/>| [^>]*/>|>)`).test(xml);

function runHtml(r: string): string {
  const text = (r.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('');
  if (!text) return '';
  const pr = first(r, 'rPr');
  const size = attr(pr, 'sz') ?? attr(pr, 'szCs');
  const colour = attr(pr, 'color');
  const css = [
    has(pr, 'b') ? 'font-weight:bold' : '',
    size ? `font-size:${Number(size) / 2}pt` : '',
    colour && colour !== 'auto' ? `color:#${colour}` : '',
  ].filter(Boolean).join(';');
  return css ? `<span style="${css}">${text}</span>` : text;
}

function paraHtml(p: string): string {
  const pPr = first(p, 'pPr');
  const rtl = has(pPr, 'bidi');
  const jc = attr(pPr, 'jc');
  // in a right-to-left paragraph Word's "left" and "right" mean start and end
  const align = jc === 'center' ? 'center' : jc === 'both' ? 'justify'
    : jc === 'right' || jc === 'end' ? (rtl ? 'left' : 'right')
    : jc === 'left' || jc === 'start' ? (rtl ? 'right' : 'left') : rtl ? 'right' : 'left';
  // Neighbouring runs of one direction are kept together and set apart from
  // the paragraph's direction, so "Document No." keeps its full stop at the end
  // inside a right-to-left paragraph.
  const groups: { rtl: boolean; html: string }[] = [];
  for (const r of all(p.replace(pPr, ''), 'r')) {
    const html = runHtml(r);
    if (!html) continue;
    const dir = has(first(r, 'rPr'), 'rtl');
    const last = groups[groups.length - 1];
    if (last && last.rtl === dir) last.html += html;
    else groups.push({ rtl: dir, html });
  }
  const runs = groups.map((g) => `<span dir="${g.rtl ? 'rtl' : 'ltr'}">${g.html}</span>`).join('');
  return `<div dir="${rtl ? 'rtl' : 'ltr'}" style="text-align:${align}">${runs || '&nbsp;'}</div>`;
}

function tableHtml(tbl: string): string {
  const tblPr = first(tbl, 'tblPr');
  const grid = (first(tbl, 'tblGrid').match(/<w:gridCol[^>]*w:w="(\d+)"/g) ?? []).map((g) => Number(/"(\d+)"/.exec(g)![1]));
  const total = grid.reduce((a, b) => a + b, 0) || 1;
  const styled = attr(tblPr, 'tblStyle') !== null; // a styled table has a full grid of lines
  const fixed = attr(tblPr, 'tblW', 'type') === 'dxa' ? Number(attr(tblPr, 'tblW', 'w')) * PX : null;
  const rows = all(tbl, 'tr').map((tr) => {
    const h = attr(first(tr, 'trPr'), 'trHeight');
    let col = 0;
    const cells = all(tr, 'tc').map((tc) => {
      const tcPr = first(tc, 'tcPr');
      const span = Number(attr(tcPr, 'gridSpan') ?? 1);
      const width = grid.slice(col, col + span).reduce((a, b) => a + b, 0) / total * 100;
      col += span;
      const borders = first(tcPr, 'tcBorders');
      const line = (side: string) => (styled && !borders) || (borders && !['nil', 'none', null].includes(attr(borders, side))) || (styled && attr(borders, side) === null)
        ? `border-${side}:1px solid #000` : '';
      const css = [`width:${width.toFixed(3)}%`, line('top'), line('left'), line('bottom'), line('right')].filter(Boolean).join(';');
      return `<td${span > 1 ? ` colspan="${span}"` : ''} style="${css}">${all(tc.replace(tcPr, ''), 'p').map(paraHtml).join('')}</td>`;
    }).join('');
    return `<tr${h ? ` style="height:${Math.round(Number(h) * PX)}px"` : ''}>${cells}</tr>`;
  }).join('');
  const css = [`width:${fixed ? `${Math.round(fixed)}px` : '100%'}`, attr(tblPr, 'jc') === 'center' ? 'margin:0 auto' : ''].filter(Boolean).join(';');
  return `<table dir="${has(tblPr, 'bidiVisual') ? 'rtl' : 'ltr'}" style="${css}">${rows}</table>`;
}

const tables = (xml: string) => (xml.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g) ?? []).map(tableHtml).join('');

/** One page: the printed header, the table, and the contact lines at the bottom. */
export function pageHtml(headerXml: string, documentXml: string, footerXml: string): string {
  return `<div class="form-page" style="width:${PAGE_W}px;height:${PAGE_H}px">`
    + `<div class="form-head">${tables(headerXml)}</div>`
    + `<div class="form-body">${tables(documentXml)}</div>`
    + `<div class="form-foot">${all(footerXml, 'p').map(paraHtml).join('')}</div>`
    + '</div>';
}

/** Looks of the page; kept here so the picture never depends on the site's own styles. */
export const PAGE_CSS = `
.form-page { box-sizing: border-box; position: relative; padding: 38px 48px; background: #fff; color: #000; font: 11pt/1.2 Arial, Helvetica, sans-serif; overflow: hidden; }
.form-page table { border-collapse: collapse; table-layout: fixed; }
.form-page td { vertical-align: top; padding: 0 7px; background: #fff; position: static; font-weight: normal; color: #000; white-space: normal; }
.form-page .form-head td { padding: 1px 12px 3px; }
.form-page .form-body { margin-top: 30px; }
.form-page .form-foot { position: absolute; left: 48px; right: 48px; bottom: 34px; }
`;
