import { make } from '../shared/dom';

/** Sections a resume is made of, by the names people give them. */
const HEADING =
  /^(professional |career |personal )?(summary|profile|about( me)?|objective)$|^(work |professional |relevant )?experience$|^employment( history)?$|^education$|^(technical |key |core )?skills$|^(personal |selected )?projects$|^certifications?$|^achievements$|^awards( and honou?rs)?$|^languages$|^interests$|^publications$|^volunteer(ing)?( experience)?$|^courses$|^training$/i;
const BULLET = /^\s*(?:[•●▪◦‣*–-]|o(?=\s))\s*/;
/** A page that waits: lines of these widths, in percent, and 0 for the gap before a section. */
const WAITING = [46, 72, 0, 100, 94, 88, 97, 60, 0, 100, 91, 96, 74, 0, 98, 86, 52];

const isHeading = (line: string) =>
  line.length <= 40 &&
  (HEADING.test(line.replace(/:$/, '')) || (/[A-Z]{3}/.test(line) && line === line.toUpperCase()));
/** "SKILLS" and "work experience" as "Skills" and "Work experience". */
const calm = (line: string) => {
  const text = line.replace(/:$/, '');
  return text === text.toUpperCase() ? text.charAt(0) + text.slice(1).toLowerCase() : text;
};

/** Sets a resume as the page it is: the name large, its sections apart, its points as points. */
export function setPage(page: HTMLElement, text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  page.toggleAttribute('data-empty', !lines.length);
  const parts: HTMLElement[] = [];
  if (!lines.length)
    for (const width of WAITING) {
      const line = make('i', width ? 'ghost' : 'ghost-gap');
      line.style.setProperty('--w', `${width}%`);
      parts.push(line);
    }
  let list: HTMLUListElement | null = null;
  lines.forEach((line, index) => {
    const words = line.split(/\s+/).length;
    if (index === 0 && words <= 5 && line.length <= 44 && !/[.:@]$|@/.test(line))
      return void parts.push(make('h3', '', line));
    if (BULLET.test(line)) {
      if (!list) parts.push((list = make('ul')));
      list.append(make('li', '', line.replace(BULLET, '')));
      return;
    }
    list = null;
    parts.push(isHeading(line) ? make('h4', '', calm(line)) : make('p', '', line));
  });
  parts.forEach((part, index) => part.style.setProperty('--i', String(index)));
  page.replaceChildren(...parts);
}

/** The page comes in line by line: a resume has just been read. */
export function bringIn(page: HTMLElement) {
  page.classList.remove('is-new');
  void page.offsetWidth;
  page.classList.add('is-new');
}
