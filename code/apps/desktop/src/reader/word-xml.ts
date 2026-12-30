import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/**
 * A Word file says some things in ways that only Word follows. Here the same is said in the plain
 * way that every reader of Word files follows, so that the pages come out as Word draws them.
 */

const DRAWN = /^word\/(document|header\d*|footer\d*)\.xml$/;
/** No resume is larger. This also stops a small file that unpacks without end. */
const MOST_FILES = 3_000;
const MOST_BYTES = 80 * 1024 * 1024;
/** Word measures a page in twentieths of a point, and what lies on it in these. */
const EMU = 635;

const attribute = (tag: string, name: string) =>
  Number(new RegExp(`\\b${name}="(-?\\d+)"`).exec(tag)?.[1] ?? 0);

/** The page and its margins, by the last section of the document. */
function pageOf(document: string) {
  const section = document.slice(document.lastIndexOf('<w:sectPr'));
  const size = /<w:pgSz\b[^>]*>/.exec(section)?.[0] ?? '';
  const margin = /<w:pgMar\b[^>]*>/.exec(section)?.[0] ?? '';
  const width = (attribute(size, 'w:w') || 12_240) * EMU;
  const height = (attribute(size, 'w:h') || 15_840) * EMU;
  const across = (attribute(margin, 'w:left') + attribute(margin, 'w:right')) * EMU;
  const down = (attribute(margin, 'w:top') + attribute(margin, 'w:bottom')) * EMU;
  return { page: { width, height }, margin: { width: width - across, height: height - down } };
}
type Area = ReturnType<typeof pageOf>;

/** Word writes a place given in percent a second time in plain numbers, for others. */
const plainPlaces = (xml: string) =>
  xml.replace(
    /<mc:AlternateContent>\s*<mc:Choice Requires="wp14">\s*<wp:position[HV][^>]*>\s*<wp14:pctPos[\s\S]*?<\/mc:Choice>\s*<mc:Fallback>([\s\S]*?)<\/mc:Fallback>\s*<\/mc:AlternateContent>/g,
    '$1',
  );

/** A size in percent of the page or of the room within its margins becomes that size. */
const plainSizes = (xml: string, area: Area) =>
  xml.replace(/<wp:anchor\b[\s\S]*?<\/wp:anchor>/g, (anchor) => {
    const extent = /<wp:extent\b[^>]*>/.exec(anchor)?.[0];
    if (!extent) return anchor;
    const was = { width: attribute(extent, 'cx'), height: attribute(extent, 'cy') };
    const percent = (side: 'H' | 'V', word: 'Width' | 'Height') => {
      const [, from, share] =
        new RegExp(
          `<wp14:sizeRel${side} relativeFrom="(page|margin)">\\s*<wp14:pct${word}>(\\d+)<`,
        ).exec(anchor) ?? [];
      const whole = area[from as keyof Area]?.[word === 'Width' ? 'width' : 'height'] ?? 0;
      return Math.round((whole * Number(share ?? 0)) / 100_000);
    };
    const width = percent('H', 'Width') || was.width;
    const height = percent('V', 'Height') || was.height;
    if (width === was.width && height === was.height) return anchor;
    return anchor
      .replace(extent, `<wp:extent cx="${width}" cy="${height}"/>`)
      .replace(
        `<a:ext cx="${was.width}" cy="${was.height}"/>`,
        `<a:ext cx="${width}" cy="${height}"/>`,
      );
  });

/** What a style says about its letters, with what it has from the styles it is based on. */
function lettersOf(styles: string, id: string, depth = 0): Map<string, string> {
  const style =
    new RegExp(`<w:style\\b[^>]*w:styleId="${id}"[\\s\\S]*?</w:style>`).exec(styles)?.[0] ?? '';
  const base = /<w:basedOn w:val="([\w-]+)"/.exec(style)?.[1];
  const letters = base && depth < 10 ? lettersOf(styles, base, depth + 1) : new Map();
  const own = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(style.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, ''));
  for (const [tag, name] of (own?.[1] ?? '').matchAll(/<(w:\w+)\b[^>]*\/>/g))
    letters.set(name!, tag);
  return letters;
}

/**
 * "Data Engineer | 2019 to 2024" on one line may be two paragraphs in two styles, the first with an
 * end that is not seen. They become one: the first part keeps its own letters, the second its place.
 */
const joinedLines = (xml: string, styles: string) =>
  xml.replace(
    /<w:p\b[^>]*><w:pPr>((?:(?!<\/w:pPr>)[\s\S])*?<w:specVanish\/>[\s\S]*?)<\/w:pPr>((?:(?!<w:p\b)[\s\S])*?)<\/w:p>(<w:p\b[^>]*>(?:<w:pPr>[\s\S]*?<\/w:pPr>)?)/g,
    (_all, look: string, first: string, next: string) => {
      const style = /<w:pStyle w:val="([\w-]+)"/.exec(look)?.[1];
      const letters = style ? lettersOf(styles, style) : new Map<string, string>();
      return (
        next +
        first.replace(/<w:r(?:\s[^>]*)?>(?:<w:rPr>([\s\S]*?)<\/w:rPr>)?/g, (_run, own = '') => {
          const all = new Map(letters);
          for (const [tag, name] of own.matchAll(/<(w:\w+)\b[^>]*\/>/g)) all.set(name, tag);
          return `<w:r><w:rPr>${[...all.values()].join('')}</w:rPr>`;
        })
      );
    },
  );

export function plainWord(bytes: Uint8Array): Uint8Array {
  let files = 0;
  let size = 0;
  const parts = unzipSync(bytes, {
    filter: (file) => {
      files += 1;
      size += file.originalSize;
      if (files > MOST_FILES || size > MOST_BYTES) throw new Error('This Word file is too large.');
      return true;
    },
  });
  const document = parts['word/document.xml'];
  if (!document) throw new Error('This is not a Word file.');
  const area = pageOf(strFromU8(document));
  const styles = strFromU8(parts['word/styles.xml'] ?? new Uint8Array());
  for (const [name, part] of Object.entries(parts))
    if (DRAWN.test(name))
      parts[name] = strToU8(joinedLines(plainSizes(plainPlaces(strFromU8(part)), area), styles));
  // It is read again in a moment: packing it tightly would only cost time.
  return zipSync(parts, { level: 0 });
}
