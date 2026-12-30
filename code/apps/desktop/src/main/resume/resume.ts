import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { ImportedResume } from '@aced/core';

/**
 * Reads the resume the user picked (PDF, Word or plain text) into plain text. Most people have
 * their resume as a PDF or a Word file and nothing else. Everything is read on this computer.
 */

/** The file as it was read: its words for the answers, and all of it for its page to be drawn. */
export interface ReadResume extends Omit<ImportedResume, 'id'> {
  kind: 'pdf' | 'docx' | 'text';
  bytes: Buffer;
}

/** File endings that can be read, for the file chooser. */
export const RESUME_EXTENSIONS = ['pdf', 'docx', 'txt', 'md'];
const MAX_RESUME_CHARS = 8000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_BYTES = 40000;
const MAX_PAGES = 20;
const PASTE = 'Open it, copy the text and paste it here instead.';

/**
 * One file out of a zip archive, or null when it is not there. A Word file is a zip with the text
 * in word/document.xml; reading that one entry needs no library.
 */
export function zipEntry(zip: Buffer, name: string): Buffer | null {
  // The list of files is at the end. Its end record is found by its signature, searching back.
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count && at + 46 <= zip.length; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) return null;
    const method = zip.readUInt16LE(at + 10);
    const packedSize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) return null;
      const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const packed = zip.subarray(from, from + packedSize);
      if (method === 0) return Buffer.from(packed);
      // A document many times larger than any resume is not one; this also stops a zip bomb.
      if (method === 8) return inflateRawSync(packed, { maxOutputLength: MAX_FILE_BYTES * 4 });
      return null;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** A character reference out of range would throw; it is dropped instead. */
const safeChar = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');
const plain = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_m, code: string) => safeChar(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code: string) => safeChar(parseInt(code, 16)))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_m, name: string) => ENTITIES[name] ?? '');

/** What Word has written twice: a text box once more for old versions, and moved text where it was. */
const TWICE = /(<\/?(?:mc:Fallback|w:moveFrom)\b[^>]*>)/;
function once(xml: string) {
  let inside = 0;
  return xml
    .split(TWICE)
    .filter((piece) => {
      if (!TWICE.test(piece)) return inside === 0;
      if (!piece.endsWith('/>')) inside += piece.startsWith('</') ? -1 : 1;
      return false;
    })
    .join('');
}
/** The words themselves, and what stands between them. All else in the file is about its looks. */
const WORDS =
  /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|noBreakHyphen)\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g;

/** The words of a Word document's XML: paragraphs become lines, tabs and line breaks are kept. */
export function wordXmlText(xml: string): string {
  let text = '';
  for (const [, words, mark] of once(xml).matchAll(WORDS))
    text += words !== undefined ? plain(words) : mark === 'tab' ? '\t' : mark ? '-' : '\n';
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Many people have their name and number in the head of the first page, apart from the rest. */
function wordHead(bytes: Buffer, document: string): string {
  const section = /<w:sectPr\b[\s\S]*?<\/w:sectPr>/.exec(document)?.[0] ?? '';
  const kind = /<w:titlePg\b(?![^>]*"(?:0|false)")/.test(section) ? 'first' : 'default';
  const reference = [...section.matchAll(/<w:headerReference\b[^>]*>/g)]
    .map(([tag]) => tag)
    .find((tag) => tag.includes(`w:type="${kind}"`));
  const id = /r:id="([^"]+)"/.exec(reference ?? '')?.[1];
  if (!id) return '';
  const links = zipEntry(bytes, 'word/_rels/document.xml.rels')?.toString('utf8') ?? '';
  const link = [...links.matchAll(/<Relationship\b[^>]*>/g)]
    .map(([tag]) => tag)
    .find((tag) => tag.includes(`Id="${id}"`));
  const file = /Target="([^"/]+)"/.exec(link ?? '')?.[1];
  return wordXmlText((file && zipEntry(bytes, `word/${file}`)?.toString('utf8')) || '');
}

function wordText(bytes: Buffer): string {
  let text: string;
  try {
    const document = zipEntry(bytes, 'word/document.xml')!.toString('utf8');
    text = wordXmlText(document);
    const head = wordHead(bytes, document)
      .split('\n')
      .filter((line) => line.trim() && !text.includes(line.trim()));
    text = [...head, text].join('\n').trim();
  } catch {
    throw new Error(`That Word file could not be read. ${PASTE}`);
  }
  if (!text) throw new Error(`That Word file has no text in it. ${PASTE}`);
  return text;
}

/** Four or more short pieces in a row: letters that stand wide apart, or just very short words. */
const WIDE = /(?<!\S)(?:\S{1,2} ){3,}\S{1,2}(?!\S)/g;
/**
 * Headings often have wide gaps between their letters. A PDF says where each letter stands, and from
 * that alone they are read as "S K I L L S". They become words again by what the page has written: its
 * letters one after the other, with the spaces that are really there.
 */
export function together(line: string, written: string): string {
  // Some files leave their spaces out. There, only capitals are taken for a heading.
  const spaces = (written.match(/\s+/g)?.length ?? 0) > written.length / 30;
  return line.replace(WIDE, (wide) => {
    if (!spaces) return /^[\p{Lu} ]+$/u.test(wide) ? wide.replaceAll(' ', '') : wide;
    const letters = [...wide.replaceAll(' ', '')].map((letter) =>
      letter.replace(/[\\^$.*+?()[\]{}|/-]/, '\\$&'),
    );
    return new RegExp(letters.join('\\s*'), 'u').exec(written)?.[0].replace(/\s+/g, ' ') ?? wide;
  });
}

async function pdfText(bytes: Buffer): Promise<string> {
  let text: string;
  try {
    const { getDocumentProxy, getResolvedPDFJS } = await import('unpdf');
    const { OPS } = await getResolvedPDFJS();
    const document = await getDocumentProxy(new Uint8Array(bytes), {
      useSystemFonts: false,
      // Only the words are read here. Opening the photo would take long and hold up the app.
      maxImageSize: 0,
    });
    try {
      if (document.numPages > MAX_PAGES)
        throw new Error('PDF exceeds 20 pages. Import just your resume.');
      const pages: string[] = [];
      for (let number = 1; number <= document.numPages; number++) {
        const page = await document.getPage(number);
        const content = await page.getTextContent();
        // The gaps between words are pieces of their own: another one would break words apart.
        const said = content.items
          .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
          .join('');
        if (said.search(WIDE) < 0) pages.push(said);
        else {
          const { fnArray, argsArray } = await page.getOperatorList();
          const written = (argsArray as { unicode?: string }[][][])
            .flatMap((step, at) => (fnArray[at] === OPS.showText ? step[0]! : []))
            .map((letter) => letter.unicode ?? '')
            .join('');
          pages.push(together(said, written));
        }
        if (pages.join('\n').length > MAX_RESUME_CHARS) break;
      }
      text = pages.join('\n').trim();
    } finally {
      await document.loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('PDF exceeds')) throw error;
    throw new Error('PDF could not be read. Use an unlocked text PDF or paste your resume.');
  }
  if (!text)
    throw new Error('No text found. Scanned PDFs need OCR outside Aced; paste the text instead.');
  return text;
}

/** As much of a long resume as ACED can read before an answer, up to the end of a line. */
function start(text: string) {
  if (text.length <= MAX_RESUME_CHARS) return text;
  const most = text.slice(0, MAX_RESUME_CHARS);
  const line = most.lastIndexOf('\n') + 1;
  // One that is a single long line after its heading ends at a word instead.
  const end = line > MAX_RESUME_CHARS / 2 ? line : most.lastIndexOf(' ') + 1;
  return most.slice(0, end || undefined).trim();
}

export async function importResume(file: string): Promise<ReadResume> {
  const kind = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? '';
  if (kind === 'doc')
    throw new Error(
      'Old Word files (.doc) cannot be read. In Word, use Save As and choose .docx or PDF.',
    );
  if (!RESUME_EXTENSIONS.includes(kind)) throw new Error('Choose PDF, Word (.docx), TXT or MD.');
  const binary = kind === 'pdf' || kind === 'docx';
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    throw new Error('That file could not be opened.');
  }
  if (size > (binary ? MAX_FILE_BYTES : MAX_TEXT_BYTES))
    throw new Error(
      binary ? 'That file exceeds 10 MB. Choose just your resume.' : 'Text file exceeds 40 KB.',
    );
  const bytes = await readFile(file);
  let text: string;
  if (kind === 'pdf') text = await pdfText(bytes);
  else if (kind === 'docx') text = wordText(bytes);
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
    } catch {
      throw new Error('Use UTF-8 text or paste your resume.');
    }
    if (!text) throw new Error('That file is empty.');
  }
  return {
    name: path.basename(file),
    text: start(text),
    cut: text.length > MAX_RESUME_CHARS,
    kind: kind === 'pdf' || kind === 'docx' ? kind : 'text',
    bytes,
  };
}
