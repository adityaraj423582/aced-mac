import { app } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { UpdateState } from '@aced/core';

/** The part of electron-updater that is used, so that the rules below can be tested without it. */
export interface Updater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'update-available', handler: (info: { version: string }) => void): unknown;
  on(event: 'update-downloaded', handler: (info: { version: string }) => void): unknown;
  on(event: 'error', handler: (error: Error) => void): unknown;
  checkForUpdates(): Promise<{
    downloadPromise?: Promise<unknown> | null;
    cancellationToken?: { cancel(): void };
  } | null>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

const FIRST_CHECK_MS = 15_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Keeps an installed copy up to date. Nothing is checked, downloaded or installed during an
 * interview: a new version is put in place when the app is next closed, or when the user asks.
 */
export class Updates {
  private ready = false;
  private download: { cancel(): void } | undefined;
  /** An interview came first: a new version is still to be fetched. */
  private waiting = false;
  constructor(
    private updater: Updater,
    private busy: () => boolean,
    report: (state: UpdateState, version?: string) => void,
    diagnostic: (event: string, data: Record<string, unknown>) => void,
  ) {
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.on('update-available', ({ version }) => {
      // Asked before an interview, answered during it: the updater looks at this only now.
      this.waiting = this.busy();
      updater.autoDownload = !this.waiting;
      if (!this.waiting) report('downloading', version);
    });
    updater.on('update-downloaded', ({ version }) => {
      this.ready = true;
      report('ready', version);
    });
    updater.on('error', (error) => {
      // No connection, or no release yet: there is nothing for the user to do about it.
      diagnostic('update-error', { message: error.message.slice(0, 200) });
    });
  }
  start() {
    setTimeout(() => void this.check(), FIRST_CHECK_MS).unref();
    setInterval(() => void this.check(), CHECK_EVERY_MS).unref();
  }
  async check() {
    if (this.busy() || this.ready) return;
    const found = await this.updater.checkForUpdates().catch(() => null);
    // What went wrong with it is told by the event above.
    const loading = found?.downloadPromise?.then(
      () => {},
      () => {},
    );
    if (!loading) return;
    this.download = found?.cancellationToken;
    void loading.then(() => (this.download = undefined));
    if (this.busy()) this.pause();
  }
  /** An interview begins: it does not share its connection with a download. */
  pause() {
    if (!this.download) return;
    this.waiting = true;
    this.download.cancel();
    this.download = undefined;
  }
  /** It is over: what had to wait is fetched after a moment. */
  resume() {
    if (!this.waiting) return;
    this.waiting = false;
    setTimeout(() => void this.check(), FIRST_CHECK_MS).unref();
  }
  install() {
    if (!this.ready) throw new Error('No update is ready yet.');
    if (this.busy()) throw new Error('Stop the interview before updating.');
    this.updater.quitAndInstall(true, true);
  }
}

/** Only an installed copy that was built with a release feed can update itself. */
export function hasUpdateFeed(): boolean {
  return app.isPackaged && existsSync(path.join(process.resourcesPath, 'app-update.yml'));
}
