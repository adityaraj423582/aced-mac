import type { AcedApi, ImportedResume, ResumeFile, ResumePage } from '@aced/core';
import { byId } from '../shared/dom';
import { pagePicture, whenPixelsChange } from './page-picture';
import { bringIn, setPage } from './resume-page';
import type { Viewer } from './resume-viewer';
import { sameResume, sameWords } from './same-resume';

/** What lies there: nothing yet, a file being opened, its own page, or just the words, set as one. */
type Shows = 'nothing' | 'opening' | 'page' | 'words';
/** A file chosen just now, or one kept, of which only the name is known until it is opened. */
type Known = Pick<ImportedResume, 'id' | 'name'> & Partial<ResumeFile>;

/** The sheet that waits, and the one for words: as long as a page of A4. */
const PLAIN = { width: 1, height: Math.SQRT2 };
/** Some resumes are one page without an end. Of a page longer than this, the beginning is seen. */
const LONGEST = 1.66;

/**
 * A resume as the paper it is: the first page of its own file, just as it is, for as long as its words
 * are that file's. Words that came without a file are set as a page. It opens in a size to be read.
 */
export function createSheet(
  host: HTMLElement,
  deps: {
    api: AcedApi;
    viewer: Viewer;
    /** The empty sheet was pressed: a file is to be chosen. */
    choose: () => void;
    /** What it shows has changed on its own: the page is there. */
    changed: () => void;
  },
) {
  const { api, viewer, choose, changed } = deps;
  host.append(byId<HTMLTemplateElement>('sheet-parts').content.cloneNode(true));
  const sheet = host.querySelector<HTMLElement>('.resume-paper')!;
  const paper = host.querySelector<HTMLElement>('.sheet-page')!;
  const open = host.querySelector<HTMLButtonElement>('.sheet-open')!;
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  let file: Known | null = null;
  /** The id of the one whose page was asked for. */
  let asked = '';
  let text = '';
  /** Only what is on the screen is drawn. */
  let visible = false;
  /** The picture that lies there or is on its way. Of two on their way, the later one counts. */
  let laid: { page: ResumePage; width: number; sharp: number } | null = null;

  /** Whether the words are still the file's. Those saved with a file are, until it is open. */
  const belongs = () =>
    !!file && !!text.trim() && (file.text === undefined || sameResume(file.text, text));
  function shows(): Shows {
    if (!text.trim()) return 'nothing';
    if (!belongs()) return 'words';
    if (file!.page === undefined) return 'opening';
    return file!.page ? 'page' : 'words';
  }
  const name = () => (belongs() ? file!.name : 'Your resume');

  async function fetchPage({ id }: Known) {
    if (asked === id) return;
    asked = id;
    const found = await api.resumeFile(id).catch(() => null);
    if (file?.id !== id) return;
    file = { ...file, ...found, page: found?.page ?? null };
    render(true);
    changed();
  }

  /** The largest the page may lie there, in whole points of the screen. */
  function sizeOf(page: Pick<ResumePage, 'width' | 'height'>) {
    const long = Math.min(page.height / page.width, LONGEST);
    const most = parseFloat(getComputedStyle(host).maxHeight) || Infinity;
    const points = (length: number) => Math.round(length * devicePixelRatio) / devicePixelRatio;
    const width = points(Math.min(host.clientWidth, most / long));
    return { width, height: points(width * long) };
  }
  function lay(size: { width: number; height: number }, runsOn = false) {
    sheet.style.width = `${size.width}px`;
    sheet.style.height = `${size.height}px`;
    paper.toggleAttribute('data-runs-on', runsOn);
  }
  async function layPage(page: ResumePage, arrives: boolean) {
    const size = sizeOf(page);
    const mine = { page, width: size.width, sharp: devicePixelRatio };
    if (laid?.page === page && laid.width === mine.width && laid.sharp === mine.sharp) return;
    laid = mine;
    let picture: HTMLCanvasElement;
    try {
      picture = await pagePicture(page, size.width, size.height);
    } catch {
      // A picture that cannot be opened is no picture. The words are there.
      if (file?.page === page) file.page = null;
      return render();
    }
    if (mine !== laid) return;
    lay(size, page.height / page.width > LONGEST);
    if (still.matches || !arrives) return paper.replaceChildren(picture);
    picture.className = 'is-arriving';
    // Once it lies there, what it came over goes. The next one may be on its way already.
    picture.addEventListener(
      'animationend',
      () => {
        while (picture.previousSibling) picture.previousSibling.remove();
        picture.className = '';
      },
      { once: true },
    );
    paper.append(picture);
  }
  function layWords(now: Shows, arrives: boolean) {
    laid = null;
    lay(sizeOf(PLAIN), now === 'words');
    setPage(paper, now === 'words' ? text : '');
    if (arrives && now === 'words') bringIn(paper);
  }

  function render(arrives = false) {
    const now = shows();
    host.dataset.shows = now;
    open.disabled = now === 'opening';
    open.setAttribute(
      'aria-label',
      now === 'nothing' ? 'Choose your resume' : 'Open your resume in a size to be read',
    );
    // Behind its own text, for one, it has no size to be drawn in.
    if (!visible || !host.clientWidth) return;
    if (now === 'opening') void fetchPage(file!);
    if (now === 'page') void layPage(file!.page!, arrives);
    else layWords(now, arrives);
  }

  open.addEventListener('click', () => {
    if (host.dataset.shows === 'nothing') return choose();
    void viewer.open({
      name: name(),
      page: host.dataset.shows === 'page' ? file!.page! : null,
      text,
      from: paper.getBoundingClientRect(),
    });
  });
  new IntersectionObserver((entries) => {
    const seen = entries.at(-1)!.isIntersecting;
    if (seen === visible) return;
    visible = seen;
    if (visible) render();
  }).observe(host);
  whenPixelsChange(() => visible && render());

  return {
    /** The file its words come from: one chosen just now, the one kept with the interview, or none. */
    from(next: Known | null) {
      if (next?.id === file?.id) return;
      file = next && { ...next };
      asked = '';
    },
    /** Its words, as they are now. */
    show(words: string) {
      text = words;
      render();
    },
    /** The file's name, for as long as the words are that file's. */
    name,
    /** The id of the file to keep with these words, or none. */
    file: () => (belongs() ? file!.id : null),
    /** What there is to say of it, where the paper alone does not. */
    note() {
      // One that was kept is there at once, and of it no more than the name is known until then.
      if (!belongs() || file!.text === undefined) return '';
      if (file!.page === undefined) return 'Opening your resume…';
      if (!sameWords(file!.text, text)) return 'ACED reads the text you edited.';
      if (file!.cut) return 'A long one: ACED reads its first 8,000 characters.';
      const pictures = file!.pictures ?? 0;
      if (pictures)
        return pictures > 1
          ? `${pictures} pages are pictures, which ACED cannot read. Add their text with Edit text.`
          : 'One page is a picture, which ACED cannot read. Add its text with Edit text.';
      const pages = file!.pages ?? 0;
      return pages > 2
        ? `ACED reads all ${pages} pages.`
        : pages > 1
          ? 'ACED reads both pages.'
          : '';
    },
  };
}
