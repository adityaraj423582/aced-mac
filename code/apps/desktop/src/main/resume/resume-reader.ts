import { BrowserWindow, session } from 'electron';
import type { Session } from 'electron';
import path from 'node:path';
import type { ResumeLook } from '@aced/core';
import { isInside } from '../window/own-page';
import type { ReadResume } from './resume';
import { lookFrom, UNSEEN } from './resume-store';

/**
 * Has a resume's first page drawn just as its file shows it, by a page of its own (src/reader). That
 * page takes in a file somebody else may have made, so it is kept apart: a sandbox without the app's
 * functions, without a network, and there only for as long as the drawing takes. Nobody sees it. It
 * is never shown, and on Windows it belongs to ACED's own window, so no list of windows has it.
 */

const folder = path.join(__dirname, 'reader');
/** Most resumes take a second or two. */
const GIVE_UP_MS = 25_000;

let apart: Session | undefined;
/** It keeps nothing, and reaches its own files only. */
function readerSession() {
  if (apart) return apart;
  apart = session.fromPartition('resume-reader', { cache: false });
  // A Word file is drawn with the fonts on this computer, as Word draws it.
  apart.setPermissionCheckHandler((_contents, permission) => permission === 'local-fonts');
  apart.setPermissionRequestHandler((_contents, permission, answer) =>
    answer(permission === 'local-fonts'),
  );
  apart.webRequest.onBeforeRequest(({ url }, answer) =>
    answer({ cancel: !/^(blob|data):/.test(url) && !isInside(url, folder) }),
  );
  return apart;
}

/** How the file looks. Without a page when it is plain text or cannot be drawn. */
export function drawResume(
  { kind, bytes }: Pick<ReadResume, 'kind' | 'bytes'>,
  owner: BrowserWindow,
  signal: AbortSignal,
  report: (event: string, data: Record<string, unknown>) => void,
): Promise<ResumeLook> {
  if (kind === 'text' || owner.isDestroyed() || signal.aborted) return Promise.resolve(UNSEEN);
  const started = performance.now();
  const window = new BrowserWindow({
    ...(process.platform === 'win32' ? { parent: owner } : {}),
    title: '',
    show: false,
    width: 1000,
    height: 1400,
    frame: false,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'reader-preload.cjs'),
      session: readerSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      // Out of sight, it would draw next to nothing otherwise.
      backgroundThrottling: false,
    },
  });
  const { webContents } = window;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event) => event.preventDefault());

  return new Promise((resolve) => {
    let finished = false;
    const finish = (look: ResumeLook, problem?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      owner.removeListener('closed', stop);
      if (!window.isDestroyed()) window.destroy();
      if (problem !== 'stopped')
        report('resume-drawn', {
          kind,
          drawn: !!look.page,
          pages: look.pages,
          pictures: look.pictures,
          ms: Math.round(performance.now() - started),
          ...(problem ? { problem } : {}),
        });
      resolve(look);
    };
    const stop = () => finish(UNSEEN, 'stopped');
    const timer = setTimeout(() => finish(UNSEEN, 'took too long'), GIVE_UP_MS);
    signal.addEventListener('abort', stop);
    owner.once('closed', stop);
    window.once('closed', stop);
    webContents.once('render-process-gone', () => finish(UNSEEN, 'gone'));
    webContents.ipc.handle('reader:file', () => ({ kind, bytes }));
    webContents.ipc.handle('reader:print', () =>
      webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }),
    );
    webContents.ipc.once('reader:done', (_event, look: unknown, problem: unknown) =>
      // Only the kind of problem: its words could hold something of the resume.
      finish(lookFrom(look), typeof problem === 'string' ? problem.slice(0, 40) : undefined),
    );
    window.loadFile(path.join(folder, 'reader.html')).catch(() => finish(UNSEEN, 'did not open'));
  });
}
