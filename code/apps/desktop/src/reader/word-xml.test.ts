import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { expect, test } from 'vitest';
import { plainWord } from './word-xml';

const PAGE =
  '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="720" w:bottom="1440" w:left="720"/></w:sectPr>';
const word = (body: string, more: Record<string, string> = {}) =>
  zipSync(
    Object.fromEntries(
      Object.entries({ 'word/document.xml': body + PAGE, ...more }).map(([name, text]) => [
        name,
        strToU8(text),
      ]),
    ),
  );
const part = (bytes: Uint8Array, name = 'word/document.xml') =>
  strFromU8(unzipSync(plainWord(bytes))[name]!).replace(PAGE, '');

test('what Word measures in percent of the page is said in plain numbers', () => {
  const frame = (size: string, rest: string) =>
    `<wp:anchor><wp:extent ${size}/><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm>${rest}</wp:anchor>`;
  const percent =
    '<wp14:sizeRelH relativeFrom="page"><wp14:pctWidth>50000</wp14:pctWidth></wp14:sizeRelH>' +
    '<wp14:sizeRelV relativeFrom="margin"><wp14:pctHeight>100000</wp14:pctHeight></wp14:sizeRelV>';
  // Half of 8.5 inches, and 11 inches without the margins of one inch each.
  expect(part(word(frame('cx="10" cy="20"', percent)))).toBe(
    frame('cx="3886200" cy="8229600"', percent),
  );
  // Nothing in percent, and nothing changes.
  const zero =
    '<wp14:sizeRelH relativeFrom="page"><wp14:pctWidth>0</wp14:pctWidth></wp14:sizeRelH>';
  expect(part(word(frame('cx="10" cy="20"', zero)))).toBe(frame('cx="10" cy="20"', zero));
  expect(
    part(word('', { 'word/header1.xml': frame('cx="10" cy="20"', percent) }), 'word/header1.xml'),
  ).toContain('cx="3886200"');
});

test('of a place in percent the plain one beside it counts', () => {
  const plain =
    '<wp:positionH relativeFrom="page"><wp:posOffset>914400</wp:posOffset></wp:positionH>';
  expect(
    part(
      word(
        '<mc:AlternateContent><mc:Choice Requires="wp14"><wp:positionH relativeFrom="page">' +
          '<wp14:pctPosHOffset>90000</wp14:pctPosHOffset></wp:positionH></mc:Choice>' +
          `<mc:Fallback>${plain}</mc:Fallback></mc:AlternateContent>`,
      ),
    ),
  ).toBe(plain);
  // Other things said in two ways stay as they are.
  const other =
    '<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing/></mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent>';
  expect(part(word(other))).toBe(other);
});

test('two paragraphs that Word shows on one line become one, each half in its own letters', () => {
  const styles =
    '<w:style w:styleId="Heading2"><w:pPr><w:rPr><w:vanish/></w:rPr></w:pPr><w:rPr><w:b/><w:color w:val="111111"/></w:rPr></w:style>' +
    '<w:style w:styleId="Part"><w:basedOn w:val="Heading2"/><w:rPr><w:color w:val="CC0000"/></w:rPr></w:style>';
  const joined = part(
    word(
      '<w:p w:rsidR="1"><w:pPr><w:pStyle w:val="Part"/><w:rPr><w:vanish/><w:specVanish/></w:rPr></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t>Engineer</w:t></w:r></w:p>' +
        '<w:p><w:pPr><w:pStyle w:val="Plain"/></w:pPr><w:r><w:t> | 2019</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>Lagos</w:t></w:r></w:p>',
      { 'word/styles.xml': styles },
    ),
  );
  expect(joined).toBe(
    '<w:p><w:pPr><w:pStyle w:val="Plain"/></w:pPr>' +
      '<w:r><w:rPr><w:b/><w:color w:val="CC0000"/><w:i/></w:rPr><w:t>Engineer</w:t></w:r>' +
      '<w:r><w:t> | 2019</w:t></w:r></w:p><w:p><w:r><w:t>Lagos</w:t></w:r></w:p>',
  );
});

test('what is not a Word file, or unpacks without end, is refused', () => {
  expect(() => plainWord(strToU8('not a zip'))).toThrow();
  expect(() => plainWord(zipSync({ 'other.xml': strToU8('<a/>') }))).toThrow('not a Word file');
  const many = Object.fromEntries(
    Array.from({ length: 3_001 }, (_, at) => [`word/${at}.xml`, new Uint8Array()]),
  );
  expect(() => plainWord(zipSync(many, { level: 0 }))).toThrow('too large');
});
