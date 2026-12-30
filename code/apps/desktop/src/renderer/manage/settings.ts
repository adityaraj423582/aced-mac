import type { AcedApi, AnswerLength, Language, PublicState } from '@aced/core';
import { button, byId } from '../shared/dom';

/** The Settings page: how answers are written, the notes kept, and help. */
export function createSettings(deps: {
  api: AcedApi;
  state: () => PublicState;
  refresh: () => Promise<void>;
  showError: (error: unknown) => void;
}) {
  const { api, state, refresh, showError } = deps;
  const inputs = (name: string) => [
    ...document.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`),
  ];
  const on = (id: string, work: () => unknown) =>
    button(id).addEventListener('click', () => void (async () => work())().catch(showError));
  const picked = (name: string, save: (value: string) => Promise<void>) => {
    for (const input of inputs(name))
      input.addEventListener('change', () => void save(input.value).then(refresh).catch(showError));
  };
  const show = (name: string, value: string) => {
    for (const input of inputs(name)) input.checked = input.value === value;
  };

  picked('length', (value) => api.setAnswerLength(value as AnswerLength));
  picked('language', (value) => api.setLanguage(value as Language));
  on('export', async () => {
    if (await api.exportNotes()) byId('notes-status').textContent = 'The notes are exported.';
  });
  on('diagnostics', async () => {
    if (await api.exportDiagnostics()) byId('help-status').textContent = 'The file is saved.';
  });
  on('delete-notes', () => {
    byId('delete-confirm').hidden = false;
  });
  on('delete-cancel', () => {
    byId('delete-confirm').hidden = true;
  });
  on('delete-confirm-yes', async () => {
    await api.deleteNotes();
    byId('delete-confirm').hidden = true;
    byId('notes-status').textContent = 'Every note is deleted.';
    await refresh();
  });

  return {
    render() {
      const { answerLength, encryptionAvailable, language, mode, version } = state();
      show('length', answerLength);
      show('language', language);
      // The Keys page says it when its keys are not the ones that answer.
      byId('keys-mode').hidden = mode !== 'managed';
      byId('version').textContent = `ACED ${version}`;
      byId('encryption').textContent = encryptionAvailable
        ? 'Your keys, resume and job details are encrypted on this computer. Meeting notes are plain text files.'
        : 'Encryption is not available. Unlock your account before saving keys.';
    },
  };
}
