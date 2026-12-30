import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { importResume, together, wordXmlText, zipEntry } from './resume';

/** A zip archive with the given files, as Word writes one: deflated, sizes in the headers. */
function zip(files: Record<string, string>) {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = Buffer.from(name);
    const raw = Buffer.from(text);
    const packed = deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const WORD_XML =
  '<?xml version="1.0"?><w:document><w:body>' +
  '<w:p><w:r><w:t>Amina Yusuf</w:t></w:r></w:p>' +
  '<w:p><w:r><w:t xml:space="preserve">Customer service agent at </w:t></w:r><w:r><w:t>Jumia &amp; Co</w:t></w:r></w:p>' +
  '<w:p><w:r><w:t>2019</w:t><w:tab/><w:t>Lagos</w:t><w:br/><w:t>Handled 60 calls a day</w:t></w:r></w:p>' +
  '</w:body></w:document>';

/** A PDF of one page that is drawn in these steps. */
function pdf(steps: string) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R ' +
      '/Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${steps.length} >>\nstream\n${steps}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let file = '%PDF-1.4\n';
  const places = objects.map((object, at) => {
    const place = String(file.length).padStart(10, '0');
    file += `${at + 1} 0 obj\n${object}\nendobj\n`;
    return `${place} 00000 n \n`;
  });
  const table = file.length;
  file += `xref\n0 6\n0000000000 65535 f \n${places.join('')}`;
  return `${file}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;
}

describe('importing a resume file', () => {
  const file = async (name: string, bytes: string | Buffer) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'aced-resume-'));
    const target = path.join(directory, name);
    await writeFile(target, bytes);
    return target;
  };

  test('a PDF gives its lines, and headings with wide gaps between the letters stay words', async () => {
    const letters = [...'WORK HISTORY'].map((letter) => `(${letter}) Tj 14 0 Td`).join(' ');
    const steps = [
      'BT /F1 20 Tf 72 760 Td (Amina Yusuf) Tj ET',
      'BT /F1 12 Tf 3 Tc 72 730 Td (SKILLS AND TOOLS) Tj 0 Tc ET',
      'BT /F1 12 Tf 72 710 Td (Excel, SAP and I am on call) Tj ET',
      `BT /F1 12 Tf 72 680 Td ${letters} ET`,
      'BT /F1 12 Tf 72 660 Td (Jumia, 2019 to 2024) Tj ET',
    ];
    expect((await importResume(await file('cv.pdf', pdf(steps.join('\n'))))).text).toBe(
      'Amina Yusuf\nSKILLS AND TOOLS\nExcel, SAP and I am on call\nWORK HISTORY\nJumia, 2019 to 2024',
    );
  });

  test('letters that stand apart are put together by what the page has written', () => {
    for (const [read, written, meant] of [
      ['W O R K S W E L L W I T H', 'I am WORKS WELL WITH people', 'WORKS WELL WITH'],
      ['C O N TA C T', 'at home CONTACT', 'CONTACT'],
      ['2 0 1 9 – 2 0 2 1', 'Lagos 2019 – 2021', '2019 – 2021'],
      ['C + + ( A N D ) C #', 'in C++ (AND) C#', 'C++ (AND) C#'],
      // Short words, and letters that are meant to stand alone.
      ['I am in it as a cook', 'I am in it as a cook', 'I am in it as a cook'],
      // The file leaves its spaces out: nothing tells where words end, but for a heading.
      ['S K I L L S', 'SKILLSCookingandservingguests', 'SKILLS'],
      ['I am in it as a cook', 'Iaminitasacookandservedallguests', 'I am in it as a cook'],
    ] as const)
      expect(together(read, written)).toBe(meant);
  });

  test('a Word file gives its paragraphs as lines', async () => {
    const docx = zip({ '[Content_Types].xml': '<Types/>', 'word/document.xml': WORD_XML });
    expect(await importResume(await file('cv.docx', docx))).toEqual({
      name: 'cv.docx',
      text: 'Amina Yusuf\nCustomer service agent at Jumia & Co\n2019\tLagos\nHandled 60 calls a day',
      cut: false,
      kind: 'docx',
      bytes: docx,
    });
  });

  test('a name and number in the head of the first page come first, and nothing comes twice', async () => {
    const line = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const docx = zip({
      'word/document.xml':
        line('Amina Yusuf') +
        '<w:sectPr><w:headerReference w:type="default" r:id="rId7"/><w:pgSz w:w="11906"/></w:sectPr>',
      'word/_rels/document.xml.rels':
        '<Relationship Id="rId70" Target="footer1.xml"/><Relationship Id="rId7" Target="header1.xml"/>',
      'word/header1.xml': line('Amina Yusuf') + line('+234 800 000 0000'),
      'word/footer1.xml': line('Page 1'),
    });
    expect((await importResume(await file('cv.docx', docx))).text).toBe(
      '+234 800 000 0000\nAmina Yusuf',
    );
  });

  test('a text file is taken as it is', async () => {
    expect(await importResume(await file('cv.txt', '  Amina Yusuf\nLagos\n'))).toMatchObject({
      name: 'cv.txt',
      text: 'Amina Yusuf\nLagos',
      kind: 'text',
    });
  });

  test('of a long resume ACED takes as much as it can read, up to the end of a line', async () => {
    const line = 'Handled sixty calls a day and wrote down how.';
    const long = await importResume(await file('long.txt', Array(300).fill(line).join('\n')));
    expect(long.cut).toBe(true);
    expect(long.text.length).toBeLessThanOrEqual(8000);
    expect(long.text.length).toBeGreaterThan(7900);
    expect(long.text.endsWith(line)).toBe(true);
    // Without a single line or word to end at, it ends where it has to.
    expect((await importResume(await file('one.txt', 'x'.repeat(8001)))).text).toHaveLength(8000);
    // A heading and then all of it in one line: that line is not thrown away with its end.
    const single = await importResume(
      await file('line.txt', `Asha Verma\n${'Built it. '.repeat(900)}`),
    );
    expect(single.text.length).toBeGreaterThan(7900);
    expect(single.text.endsWith('it.') || single.text.endsWith('Built')).toBe(true);
  });

  test('what cannot be read says so in words the user can act on', async () => {
    await expect(importResume(await file('cv.doc', 'x'))).rejects.toThrow('.docx or PDF');
    await expect(importResume(await file('photo.png', 'x'))).rejects.toThrow('Word (.docx)');
    await expect(importResume(await file('broken.docx', 'not a zip'))).rejects.toThrow(
      'Word file could not be read',
    );
    await expect(importResume(await file('empty.txt', '  \n'))).rejects.toThrow('empty');
    await expect(importResume(path.join(os.tmpdir(), 'aced-missing.pdf'))).rejects.toThrow(
      'could not be opened',
    );
  });

  test('a zip without the entry, or one cut short, gives nothing instead of throwing', () => {
    const archive = zip({ 'other.xml': '<a/>' });
    expect(zipEntry(archive, 'word/document.xml')).toBeNull();
    expect(zipEntry(archive.subarray(0, 20), 'other.xml')).toBeNull();
    expect(zipEntry(archive, 'other.xml')?.toString()).toBe('<a/>');
    expect(wordXmlText('<w:p><w:r><w:t>caf&#233; &#x41;&#99999999;</w:t></w:r></w:p>')).toBe(
      'café A',
    );
  });

  test('of a Word file only its words are read, and those written twice once', () => {
    const box = '<w:txbxContent><w:p><w:r><w:t>Lagos</w:t></w:r></w:p></w:txbxContent>';
    expect(
      wordXmlText(
        '<w:p><w:r><mc:AlternateContent><mc:Choice><wp:positionH><wp:posOffset>4704580</wp:posOffset></wp:positionH>' +
          `${box}</mc:Choice><mc:Fallback>${box}</mc:Fallback></mc:AlternateContent></w:r></w:p>` +
          '<w:moveFrom w:id="1"><w:r><w:t>Moved</w:t></w:r></w:moveFrom>' +
          '<w:moveTo w:id="2"><w:r><w:t>Moved</w:t></w:r></w:moveTo>' +
          '<w:r><w:instrText>PAGE</w:instrText><w:t>long</w:t><w:noBreakHyphen/><w:t>term</w:t></w:r>',
      ),
    ).toBe('Lagos\n\nMovedlong-term');
  });
});

test('the text of a PDF comes out, and other kinds of files are refused', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aced-pdf-'));
  const text = 'Built scheduling software and tested it carefully.';
  const stream = `BT /F1 12 Tf 30 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const file = path.join(dir, 'resume.pdf');
  await writeFile(file, pdf);
  expect(await importResume(file)).toMatchObject({ name: 'resume.pdf', text, cut: false });
  await expect(importResume(path.join(dir, 'resume.odt'))).rejects.toThrow('Word (.docx)');
});
