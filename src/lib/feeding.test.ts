import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { boxFor, feedingPlan, formPages, fillFooter, formDate, formDetails, formFileName, formTemplate, rowXml, weekendDates } from './feeding';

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
    expect(formFileName(['2026-12-25', '2026-12-26'])).toBe('האכלה 25.12.26 + 26.12.26.pdf');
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

  it('draws the filled form as pages, six lines on each', async () => {
    // a stand-in for the lab's blank form: a header, two title rows and an empty footer
    const blank = new JSZip();
    blank.file('word/header1.xml', '<w:hdr><w:tbl><w:tblPr><w:tblW w:w="13884" w:type="dxa"/><w:jc w:val="center"/></w:tblPr><w:tblGrid><w:gridCol w:w="6000"/><w:gridCol w:w="4000"/><w:gridCol w:w="3884"/></w:tblGrid>'
      + '<w:tr><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/><w:tcBorders><w:top w:val="single"/><w:left w:val="single"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:bidi/><w:jc w:val="right"/><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">Institute </w:t></w:r></w:p></w:tc>'
      + '<w:tc><w:tcPr><w:tcW w:w="7884" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Form 7</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/></w:hdr>');
    blank.file('word/document.xml', '<w:document><w:body><w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:bidiVisual/><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="3000"/></w:tblGrid>'
      + '<w:tr ><w:tc><w:tcPr><w:tcW w:w="468" w:type="pct"/></w:tcPr><w:p><w:r><w:t>title</w:t></w:r></w:p></w:tc></w:tr><w:tr ><w:tc><w:tcPr><w:tcW w:w="468" w:type="pct"/></w:tcPr><w:p><w:r><w:t>SAP cage number</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/></w:body></w:document>');
    blank.file('word/footer1.xml', '<?xml version="1.0"?><w:ftr xmlns:w="x"><w:p/></w:ftr>');
    const stored = await blank.generateAsync({ type: 'base64' });
    expect(formTemplate([])).toBeNull();
    const template = formTemplate([{ id: 'feeding_form_template', docx: stored }])!;

    const seven = feedingPlan(['1', '2', '3', '4', '5', '6', '7'].map((c) => a(`GP1${c}`, c, c === '2' ? 3 : 2.65))).rows;
    const pages = await formPages(template, seven, details, ['2026-12-26']);
    expect(pages).toHaveLength(2);
    const [one, two] = pages;
    // every page repeats the header, the title rows and the contacts
    for (const p of pages) {
      expect(p).toContain('Form 7');
      expect(p).toContain('SAP cage number');
      expect(p).toContain('First 000');
      expect(p).toContain('Second 111');
    }
    expect(one.match(/<tr/g)).toHaveLength(1 + 2 + 6);
    expect(two.match(/<tr/g)).toHaveLength(1 + 2 + 1);
    expect(one).toContain('GP11');
    expect(one).not.toContain('GP17');
    expect(two).toContain('GP17');
    // header: bold 14pt, merged cell, only the borders the form draws, "right" in a right-to-left paragraph is the left side
    expect(one).toContain('<span style="font-weight:bold;font-size:14pt">Institute </span>');
    expect(one).toContain('<div dir="rtl" style="text-align:left"><span dir="ltr"><span style="font-weight:bold;font-size:14pt">Institute </span></span></div>');
    expect(one).toContain('<span dir="rtl">חתיכה אחת ביום</span>');
    expect(one).toContain('colspan="2"');
    expect(one).toMatch(/<td style="width:43\.\d+%;border-top:1px solid #000;border-left:1px solid #000"><div dir="rtl" style="text-align:left">/);
    expect(one).toContain('<table dir="ltr" style="width:926px;margin:0 auto">');
    // body: right-to-left table with a full grid, the coloured box word, escaped text
    expect(one).toContain('<table dir="rtl" style="width:100%">');
    expect(one).toContain('<span style="font-weight:bold;font-size:14pt;color:#1F3864">כחולה</span>');
    expect(one).toContain('Lab &lt;A&amp;B&gt;');
    expect(one).toContain('<tr style="height:65px">');
    expect(fillFooter('<w:ftr xmlns:w="x"><w:p/></w:ftr>', { ...details, contacts: '' })).not.toMatch(/<w:t[ >]/);
  });
});
