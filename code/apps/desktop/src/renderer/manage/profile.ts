import { parseWords } from '@aced/core';
import type { AcedApi, PublicState } from '@aced/core';
import { button, byId, make, plural } from '../shared/dom';
import { createSheet } from '../resume/resume-sheet';
import type { Viewer } from '../resume/resume-viewer';

/** Names and terms are counted once the list nears its end. */
const MOST_WORDS = 50;
/** So many of the names found in the resume and the job are told; of the others, how many. */
const SHOWN_NAMES = 2;
const SAVED_MS = 2_400;
type Field = HTMLInputElement | HTMLTextAreaElement;

/** The Your interview page: the job, the names to spell right, and the resume as the paper it is. */
export function createProfile(deps: {
  api: AcedApi;
  state: () => PublicState;
  refresh: () => Promise<void>;
  showError: (error: unknown) => void;
  viewer: Viewer;
}) {
  const { api, state, refresh, showError, viewer } = deps;
  const resume = byId<HTMLTextAreaElement>('resume');
  const role = byId<HTMLInputElement>('role');
  const company = byId<HTMLInputElement>('company');
  const advert = byId<HTMLTextAreaElement>('advert');
  /** The names and terms, one to a line: what is saved. The chips show them. */
  const words = byId<HTMLTextAreaElement>('words');
  const add = byId<HTMLInputElement>('words-add');
  const card = byId('mg-resume-card');
  /** How many changes are not saved yet: a refresh keeps them in place. */
  let edited = 0;
  let timer = 0;
  const sheet = createSheet(byId('mg-page'), {
    api,
    viewer,
    choose: () => button('import').click(),
    changed: () => renderResume(),
  });

  const guarded = (work: () => Promise<unknown>) => () => void work().catch(showError);

  /** The bar at the foot: changes to save, or a moment's word that they are kept. */
  function bar(next: 'unsaved' | 'saved' | '') {
    window.clearTimeout(timer);
    const node = byId('profile-bar');
    node.hidden = !next;
    if (!next) return;
    node.dataset.state = next;
    byId('profile-saved').textContent =
      next === 'saved' ? 'Saved on this computer' : 'Changes not saved yet';
    if (next === 'saved') timer = window.setTimeout(() => bar(''), SAVED_MS);
  }
  function changed() {
    edited += 1;
    bar('unsaved');
  }
  /** What a field still needs, or nothing. */
  function lacks(field: Field) {
    if (field.checkValidity()) return '';
    if (field !== resume) return `Fill in the ${field.id} first`;
    return resume.value.trim() ? 'This is too short for a resume' : 'Add your resume first';
  }
  /** Marks what is missing and goes to the first of it; the bar says what it is. */
  function complete() {
    const missing = [role, company, resume].filter((field) => {
      const wrong = !!lacks(field);
      field.setAttribute('aria-invalid', String(wrong));
      return wrong;
    });
    const [first] = missing;
    if (!first) return true;
    if (missing.includes(resume)) showText();
    first.focus();
    byId('profile-saved').textContent = lacks(first);
    return false;
  }
  function renderResume() {
    const text = resume.value.trim();
    const count = text ? text.split(/\s+/).length : 0;
    card.dataset.state = count ? 'filled' : 'empty';
    sheet.show(text);
    byId('mg-resume-name').textContent = count ? sheet.name() : 'No resume yet';
    byId('mg-resume-meta').textContent = count ? plural(count, 'word') : 'PDF, Word or TXT';
    const edit = button('mg-resume-edit');
    edit.textContent = !resume.hidden ? 'Show page' : count ? 'Edit text' : 'Paste it';
    edit.setAttribute('aria-expanded', String(!resume.hidden));
    button('import').textContent = count ? 'Replace' : 'Choose file';
    const note = byId('mg-page-note');
    note.textContent =
      sheet.note() || (count && !sheet.file() ? 'Choose your file to see it as it is.' : '');
    note.hidden = !note.textContent;
  }
  /** The resume as text, to be read and changed from its beginning. */
  function showText() {
    if (!resume.hidden) return;
    resume.hidden = false;
    renderResume();
    resume.setSelectionRange(0, 0);
    resume.scrollTop = 0;
  }
  function note(text: string, tone: '' | 'warn' = '') {
    byId('words-hint').textContent = text;
    byId('words-hint').dataset.tone = tone;
  }
  function renderChips() {
    const list = parseWords(words.value);
    for (const chip of byId('words-box').querySelectorAll('.mg-chip')) chip.remove();
    add.before(
      ...list.map((word, index) => {
        const chip = make('span', 'mg-chip');
        const remove = make('button');
        remove.type = 'button';
        remove.setAttribute('aria-label', `Remove ${word}`);
        remove.append(byId<HTMLTemplateElement>('mg-x').content.cloneNode(true));
        remove.addEventListener('click', () => {
          setWords(list.filter((_, at) => at !== index));
          add.focus();
        });
        chip.append(make('span', '', word), remove);
        return chip;
      }),
    );
    add.placeholder = list.length ? 'Add' : 'Add a name or term';
    note(list.length >= MOST_WORDS - 10 ? `${list.length} of ${MOST_WORDS}` : alreadyKnown());
  }
  /** The names that nobody needs to type, because they stand in the resume or the job. */
  function alreadyKnown() {
    const { learned } = state().words;
    if (learned.length === 0) return '';
    const shown = learned.slice(0, learned.length === SHOWN_NAMES + 1 ? undefined : SHOWN_NAMES);
    const more = learned.length - shown.length;
    const last = more ? `${more} more` : shown.length > 1 ? shown.pop() : '';
    return `From your resume and job: ${shown.join(', ')}${last && ` and ${last}`}.`;
  }
  function setWords(list: string[]) {
    words.value = list.join('\n');
    renderChips();
    changed();
  }
  /** Adds what was typed or pasted. When nothing new fits, the text stays, to be fixed. */
  function addWords(text: string) {
    if (text.trim()) {
      const after = parseWords(`${words.value}\n${text}`);
      if (after.length === parseWords(words.value).length)
        return note('Not added: it is already there, too short, or the list is full.', 'warn');
      setWords(after);
    }
    add.value = '';
  }
  function render() {
    const { profile, resumeFile, words: saved } = state();
    byId('next-role').textContent = profile?.role || 'Your next interview';
    byId('next-company').textContent = profile?.company || 'Add the role and company';
    if (edited) return;
    resume.value = profile?.resume ?? '';
    sheet.from(resumeFile);
    role.value = profile?.role ?? '';
    company.value = profile?.company ?? '';
    advert.value = profile?.advert ?? '';
    words.value = saved.text;
    for (const field of [role, company, resume]) field.removeAttribute('aria-invalid');
    renderResume();
    renderChips();
  }

  const form = byId('profile-form');
  form.addEventListener('input', (event) => {
    // A name being typed is not a change until it becomes a chip.
    if (event.target === add) return;
    changed();
    const field = event.target as Field;
    if (!lacks(field)) field.removeAttribute('aria-invalid');
    if (field === resume) renderResume();
  });
  add.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ',' || event.key === ';') {
      event.preventDefault();
      addWords(add.value);
    } else if (event.key === 'Backspace' && !add.value) {
      const list = parseWords(words.value);
      if (list.length) setWords(list.slice(0, -1));
    }
  });
  // A pasted list becomes chips at once; a single name waits for Enter.
  add.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text') ?? '';
    if (!/[\n\r,;]/.test(text)) return;
    event.preventDefault();
    addWords(add.value + text);
  });
  add.addEventListener('blur', () => addWords(add.value));
  byId('words-box').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) add.focus();
  });
  button('mg-resume-edit').addEventListener('click', () => {
    if (resume.hidden) {
      showText();
      return resume.focus();
    }
    resume.hidden = true;
    renderResume();
  });
  button('import').addEventListener(
    'click',
    guarded(async () => {
      const chosen = await api.importResume();
      if (!chosen) return;
      sheet.from(chosen);
      resume.value = chosen.text;
      resume.hidden = true;
      changed();
      renderResume();
    }),
  );
  button('profile-discard').addEventListener(
    'click',
    guarded(async () => {
      edited = 0;
      add.value = '';
      resume.hidden = true;
      bar('');
      await refresh();
    }),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    addWords(add.value);
    if (!complete()) return;
    // All of it as it is now. What is typed while this is being saved waits for the next Save.
    const saving = edited;
    const interview = {
      resume: resume.value,
      role: role.value,
      company: company.value,
      advert: advert.value,
    };
    const list = words.value;
    const file = sheet.file();
    guarded(async () => {
      await api.saveProfile(interview, file);
      await api.setWords(list);
      if (edited === saving) {
        edited = 0;
        resume.hidden = true;
      }
      await refresh();
      if (!edited) bar('saved');
    })();
  });
  return { render };
}
