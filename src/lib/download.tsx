// Browser side of the exports: turn a workbook into a downloaded file, and
// draw the weight chart as a picture for the animal file.
import type ExcelJS from 'exceljs';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHART_H, CHART_W, WeightChart } from '../components/WeightChart';
import type { ChartMaker } from './excel';
import { FeedingRow, FormDetails, formFileName, formPages } from './feeding';
import { PAGE_CSS, PAGE_H, PAGE_W } from './formPage';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** The weekend feeding form as a PDF: each page is drawn in the browser and stored as a picture. */
export async function saveFeedingForm(template: Uint8Array, rows: FeedingRow[], details: FormDetails, dates: string[]) {
  const pages = await formPages(template, rows, details, dates);
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-20000px;top:0';
  holder.innerHTML = `<style>${PAGE_CSS}</style>${pages.join('')}`;
  document.body.appendChild(holder);
  try {
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter', compress: true });
    const sheets = [...holder.querySelectorAll<HTMLElement>('.form-page')];
    for (const [i, sheet] of sheets.entries()) {
      const canvas = await html2canvas(sheet, { scale: 2.5, backgroundColor: '#ffffff', width: PAGE_W, height: PAGE_H, logging: false });
      if (i) pdf.addPage('letter', 'landscape');
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, 792, 612, undefined, 'FAST');
    }
    pdf.save(formFileName(dates));
  } finally {
    holder.remove();
  }
}

export async function saveWorkbook(wb: ExcelJS.Workbook, name: string) {
  save(new Blob([await wb.xlsx.writeBuffer()], { type: XLSX }), name);
}

export async function saveZip(files: { name: string; wb: ExcelJS.Workbook }[], zipName: string) {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, await f.wb.xlsx.writeBuffer());
  save(await zip.generateAsync({ type: 'blob' }), zipName);
}

/** The same chart the animal page shows, as a PNG. */
export const chartPng: ChartMaker = async (animal, points) => {
  const html = renderToStaticMarkup(<WeightChart points={points} start={animal.start_weight ?? null} restriction={animal.restriction_start ?? null} />);
  const m = html.match(/<svg[\s\S]*<\/svg>/);
  if (!m) return null;
  const W = CHART_W, H = CHART_H, SCALE = 2;
  const svg = m[0]
    .replace(/^<svg([^>]*?) style="[^"]*"/, '<svg$1')
    .replace('<svg', `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Segoe UI, Arial, sans-serif"`);
  const img = new Image();
  const loaded = new Promise<boolean>((res) => {
    img.onload = () => res(true);
    img.onerror = () => res(false);
  });
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  if (!(await loaded)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { base64: canvas.toDataURL('image/png').split(',')[1], width: W * 0.75, height: H * 0.75 };
};

export const loadExcel = async () => (await import('exceljs')).default;
