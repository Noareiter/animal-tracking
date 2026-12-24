import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { boxFor, feedingDocx, feedingPlan, fillFooter, formDate, formDetails, formFileName, formTemplate, rowXml, weekendDates } from './feeding';

const a = (name: string, cage: string, food?: number | null) => ({ id: name, name, cage_id: cage, food_per_day: food });
const details = { lab: 'Lab <A&B>', location: 'NSPF\nFloor 10', room: '15', contacts: 'First 000\nSecond 111' };

describe('feeding form', () => {
  it('knows the box of each piece weight', () => {
    expect(boxFor(2.65)?.key).toBe('red');
    expect(boxFor(2.5)?.key).toBe('red');
    expect(boxFor(2.8)?.key).toBe('green');
    expect(boxFor(3)?.key).toBe('blue');
    expect(boxFor(2.7)).toBeNull();
  });

  it('makes one line per cage, naming only animals with an amount', () => {
    const p = feedingPlan([
      a('GP17', '10', 2.65),
      a('GP20', '2', 2.65), a('GP21', '2', 2.65),
      a('GP22', '3', 2.65), a('GP23', '3', 2.5),
      a('GP24', '4', 2.8), a('GP25', '4', null),
      a('GP26', '5'), a('GP27', '5', 0),
    ]);
    expect(p.problems).toEqual([]);
    expect(p.mixed).toEqual([]);
    expect(p.rows.map((r) => [r.cage, r.names.join(' '), r.inCage, r.box.key])).toEqual([
      ['2', 'GP20 GP21', 2, 'red'],
      ['3', 'GP22 GP23', 2, 'red'],
      ['4', 'GP24', 2, 'green'],
      ['10', 'GP17', 1, 'red'],
    ]);
  });

  it('reports a cage with two box colours instead of writing it', () => {
    const p = feedingPlan([a('GP20', '2', 2.65), a('GP21', '2', 3), a('GP17', '3', 2.65)]);
    expect(p.mixed).toEqual(['2']);
    expect(p.rows.map((r) => r.names)).toEqual([['GP17']]);
  });

  it('reports an amount that has no box instead of guessing', () => {
    const p = feedingPlan([a('GP30', '1', 2.7), a('GP31', '1', 3)]);
    expect(p.problems).toEqual([{ name: 'GP30', grams: 2.7 }]);
    expect(p.rows.map((r) => r.names)).toEqual([['GP31']]);
  });

  it('picks the coming Friday and Saturday', () => {
    expect(weekendDates('2026-12-24', 'fri')).toEqual(['2026-12-25']); // Thursday
    expect(weekendDates('2026-12-24', 'sat')).toEqual(['2026-12-26']);
    expect(weekendDates('2026-12-24', 'both')).toEqual(['2026-12-25', '2026-12-26']);
    expect(weekendDates('2026-12-25', 'both')).toEqual(['2026-12-25', '2026-12-26']); // Friday
    expect(weekendDates('2026-12-26', 'sat')).toEqual(['2026-12-26']); // Saturday
    expect(weekendDates('2026-12-26', 'fri')).toEqual(['2027-01-01']);
    expect(weekendDates('2026-12-26', 'both')).toEqual(['2027-01-01', '2027-01-02']);
    expect(formDate('2027-01-02')).toBe('02.01.27');
    expect(formFileName(['2026-12-25', '2026-12-26'])).toBe('האכלה 25.12.26 + 26.12.26.docx');
  });

  it('writes a line with the lab details, dates, names and coloured box', () => {
    const [one, two] = feedingPlan([a('GP17', '1', 2.65), a('GP20', '2', 3), a('GP21', '2', 3)]).rows;
    const x = rowXml(one, details, ['2026-12-25', '2026-12-26']);
    expect(x).toContain('Lab &lt;A&amp;B&gt;');
    expect(x).toContain('>25.12.26<');
    expect(x).toContain('>26.12.26<');
    expect(x).toContain('>Floor 10<');
    expect(x).toContain('>GP17<');
    expect(x).toContain('>חתיכה אחת ביום<');
    expect(x).toContain('אדומה');
    expect(x).toContain('w:val="EE0000"');
    expect(x.match(/<w:tc>/g)).toHaveLength(10);
    const y = rowXml(two, details, ['2026-12-26']);
    expect(y).toContain('>GP20 GP21<');
    expect(y).toContain('>חתיכה אחת ביום לכל חיה<');
    expect(y).toContain('כחולה');
  });

  it('reads the lab details, empty when none were typed', () => {
    expect(formDetails([])).toEqual({ lab: '', location: '', room: '', contacts: '' });
    expect(formDetails([{ id: 'feeding_form', lab: 'X', room: '15' }])).toEqual({ lab: 'X', location: '', room: '15', contacts: '' });
  });

  it('fills a template into a Word file that still has its title rows', async () => {
    // a stand-in for the lab's blank form: two title rows and an empty footer
    const blank = new JSZip();
    blank.file('word/document.xml', '<w:document><w:body><w:tbl><w:tr ><w:tc><w:p><w:r><w:t>title</w:t></w:r></w:p></w:tc></w:tr><w:tr ><w:tc><w:p><w:r><w:t>SAP cage number</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/></w:body></w:document>');
    blank.file('word/footer1.xml', '<?xml version="1.0"?><w:ftr xmlns:w="x"><w:p/></w:ftr>');
    const stored = await blank.generateAsync({ type: 'base64' });
    expect(formTemplate([])).toBeNull();
    const template = formTemplate([{ id: 'feeding_form_template', docx: stored }])!;
    const plan = feedingPlan([a('GP17', '1', 2.65), a('GP19', '2', 3)]);
    const zip = await JSZip.loadAsync(await feedingDocx(template, plan.rows, details, ['2026-12-26']));
    const doc = await zip.file('word/document.xml')!.async('string');
    expect(doc.match(/<w:tr[ >]/g)).toHaveLength(4);
    expect(doc).toContain('SAP cage number');
    expect(doc.indexOf('GP17')).toBeLessThan(doc.indexOf('GP19'));
    expect(doc.indexOf('GP19')).toBeLessThan(doc.indexOf('</w:tbl>'));
    const foot = await zip.file('word/footer1.xml')!.async('string');
    expect(foot).toContain('First 000');
    expect(foot).toContain('Second 111');
    expect(foot.endsWith('</w:ftr>')).toBe(true);
    expect(fillFooter('<w:ftr xmlns:w="x"><w:p/></w:ftr>', { ...details, contacts: '' })).not.toMatch(/<w:t[ >]/);
  });
});
