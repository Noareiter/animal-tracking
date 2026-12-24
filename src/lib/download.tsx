// Browser side of the exports: turn a workbook into a downloaded file, and
// draw the weight chart as a picture for the animal file.
import type ExcelJS from 'exceljs';
import { renderToStaticMarkup } from 'react-dom/server';
import { CHART_H, CHART_W, WeightChart } from '../components/WeightChart';
import type { ChartMaker } from './excel';
import { FeedingRow, FormDetails, feedingDocx, formFileName } from './feeding';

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

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** The weekend feeding form, made from the lab's blank form. */
export async function saveFeedingForm(template: Uint8Array, rows: FeedingRow[], details: FormDetails, dates: string[]) {
  const bytes = await feedingDocx(template, rows, details, dates);
  save(new Blob([bytes as BlobPart], { type: DOCX }), formFileName(dates));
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
