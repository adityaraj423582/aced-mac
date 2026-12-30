import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  powerMonitor,
  safeStorage,
  screen,
  shell,
} from 'electron';
import type { IpcMainInvokeEvent, NativeImage } from 'electron';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  answerLengthSchema,
  keyFieldSchema,
  aiSlotEntrySchema,
  keysSaveSchema,
  MANAGED_IMAGES_CHARS,
  MANAGED_MAX_IMAGES,
  MANAGED_RECORD_LIMIT,
  meetingRecord,
  namesOf,
  parseWords,
  wordsTextSchema,
  profileSchema,
  languageSchema,
  questionSchema,
  releaseSchema,
  signInEmailSchema,
  signInMethodSchema,
  spotSchema,
  stageSchema,
  OWN_KEYS_DUE,
  TRIAL_IS_SEEN,
  type AppEvent,
  type HotkeyAction,
  type PublicState,
  requireModeSwitch,
  parseCheckoutRequest,
} from '@aced/core';
import { AiEngine } from '@aced/core/ai';
import { keysStatus, removeKey, saveKeys } from './main/ai/keys';
import { managedConfig, testDeepgram } from './main/build-config';
import { accessStatus, prepareMac, requireCaptureAccess } from './main/listening/capture-access';
import { Listing } from './main/window/listing';
import { OverlayWindow } from './main/window/overlay-window';
import { inShares, Unseen } from './main/window/unseen';
import { Vault } from './main/storage/vault';
import { Notes } from './main/interview/notes';
import { InterviewSession } from './main/interview/session';
import { configureCapturePolicy } from './main/listening/capture-policy';
import { isFile } from './main/window/own-page';
import { importResume, RESUME_EXTENSIONS } from './main/resume/resume';
import { drawResume } from './main/resume/resume-reader';
import { ResumeStore } from './main/resume/resume-store';
import { cancelArea, selectArea } from './main/screen/area-select';
import { capturePicture, displayFor, fitted, MAX_AREA_EDGE } from './main/screen/screenshot';
import {
  cropOf,
  encodeJpeg,
  greyOf,
  MAX_SHOTS,
  oneByOne,
  sameScreen,
  SMALL_HEIGHT,
  SMALL_WIDTH,
  wantsCurrentScreen,
  type Shot,
} from './main/screen/shots';
import { Diagnostics } from './main/storage/diagnostics';
import { ManagedAuth } from './main/account/managed-auth';
import { ManagedClient } from './main/account/managed-client';
import { billingUrl } from './main/account/billing-url';
import { hasUpdateFeed, Updates } from './main/updates';

app.setName('Aced Product');
if (!app.isPackaged && process.env.ACED_TEST_DATA)
  app.setPath('userData', path.resolve(process.env.ACED_TEST_DATA));
else app.setPath('userData', path.join(app.getPath('appData'), 'Aced Product'));
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

/*
 * Every shortcut uses Control on every platform, never Command: on a Mac several of the Command
 * versions are taken by the system, and one of them (Command+Shift+Q) logs the user out.
 */
const HOTKEYS: [string, HotkeyAction][] = [
  ['Control+Enter', 'ask'],
  ['Control+Shift+C', 'code'],
  ['Control+Shift+1', 'add-screen'],
  ['Control+Shift+2', 'add-area'],
  ['Control+Shift+E', 'explain'],
  ['Control+Shift+P', 'pseudocode'],
  ['Control+Shift+L', 'lock'],
  ['Control+Shift+D', 'dim'],
  ['Control+Shift+Up', 'fainter'],
  ['Control+Shift+Down', 'clearer'],
];
const HIDE_KEYS = 'Control+Shift+H';

let window: BrowserWindow;
let overlay: OverlayWindow;
let listing: Listing | undefined;
let unseen: Unseen;
let interview: InterviewSession;
let vault: Vault;
let resumes: ResumeStore;
let notes: Notes;
let managed: ManagedClient | null = null;
let updates: Updates | null = null;
let startEpoch = 0;
let settling: Promise<void> | null = null;
let quitting = false;
let busySetup = false;
let capturePermit = false;
let screenBusy = false;
/** Screenshots waiting for Code, oldest first. They belong to the interview that took them. */
let shots: Shot[] = [];
/** Raised when they are thrown away, so that one still being taken is not added afterwards. */
let shotsFrom = 0;
let addingShot = false;
const captureInTurn = oneByOne();
/** Website pages the app opens in the browser: the renderer names one, never a URL. */
const SITE_LINKS = {
  terms: 'https://aced.co.in/terms.html',
  privacy: 'https://aced.co.in/privacy.html',
} as const;
/** The most of a meeting a summary reads with the user's own key; a smaller key gets less. */
const SUMMARY_MAX_CHARS = 24_000;
const SUMMARY_MIN_CHARS = 4_000;
const page = path.join(__dirname, 'renderer', 'index.html');
const logs = new Diagnostics(path.join(app.getPath('userData'), 'diagnostics.log'));
function diagnostic(event: string, data: Record<string, unknown>) {
  logs.write(event, { mode: vault?.mode() ?? 'byok', ...data });
}
function emit(event: AppEvent) {
  if ((event.type === 'stopped' || event.type === 'capture-ended') && shots.length) setShots([]);
  if (event.type === 'stopped') {
    unseen.share(false);
    cancelArea();
    updates?.resume();
  }
  if (event.type === 'stopped' && managed?.admission && !settling) {
    settling = managed.end().finally(() => {
      settling = null;
      if (window && !window.isDestroyed()) window.webContents.send('aced:event', event);
    });
    return;
  }
  if (window && !window.isDestroyed()) window.webContents.send('aced:event', event);
}
function validate(event: IpcMainInvokeEvent) {
  if (
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    !isFile(event.senderFrame.url, page)
  )
    throw new Error('Untrusted IPC sender.');
}
function interviewing() {
  return !!interview.id || interview.isStopping || !!settling;
}
function idle() {
  if (interviewing())
    throw new Error('Stop the interview before changing settings or opening file dialogs.');
  if (busySetup) throw new Error('Wait for the previous change to finish.');
}
/**
 * The wide window has the sign-in, setup and the app's own pages. There ACED is a program like any
 * other. A Mac shows only an app without a Dock icon over a meeting that fills the screen, so there
 * the icon goes with the wide window. On Windows it goes when an interview starts.
 */
function wide(on: boolean) {
  overlay.wide(on);
  if (on ? !interviewing() : process.platform === 'darwin') listing?.set(on);
}
/** Out of sight, with a box that is still being drawn. */
function hide() {
  cancelArea();
  unseen.hide();
}
/** Whether the keys that bring a hidden ACED back are ours. Another program may have let go of them. */
const hideKey = () =>
  globalShortcut.isRegistered(HIDE_KEYS) ||
  globalShortcut.register(HIDE_KEYS, () => (unseen.hidden ? unseen.show() : hide()));
/** Stops an interview, and one that is just being started. */
async function endInterview() {
  startEpoch++;
  capturePermit = false;
  await interview.stop();
  if (settling) await settling;
}
/** Looked for and opened once more. It may be out of the taskbar, or hidden by its shortcut. */
function found() {
  if (!window || window.isDestroyed()) return;
  if (unseen.hidden) unseen.show();
  window.focus();
  if (!busySetup && !interviewing() && process.platform !== 'darwin') listing?.set(true);
}
function handle(channel: string, action: (...args: unknown[]) => unknown) {
  ipcMain.handle(`aced:${channel}`, async (event, ...args: unknown[]) => {
    validate(event);
    try {
      return await action(...args);
    } catch (error) {
      if (error instanceof Error && error.name === 'ZodError')
        throw new Error('Check the field lengths and try again.');
      throw error instanceof Error ? new Error(error.message) : new Error('Action failed.');
    }
  });
}
function handleIdle(channel: string, action: (...args: unknown[]) => unknown) {
  handle(channel, async (...args) => {
    idle();
    busySetup = true;
    try {
      return await action(...args);
    } finally {
      busySetup = false;
    }
  });
}
function requireManaged(): ManagedClient {
  if (!managed) throw new Error('Managed service is not configured.');
  return managed;
}
/** The free trial answers what is asked aloud. The rest of ACED comes with a plan, or own keys. */
function inTrial() {
  if (vault.mode() !== 'managed' || !managed) return false;
  return managed.admission ? managed.trial : managed.account?.locked === true;
}
/** The server refuses what costs it money by itself. This keeps the rest to the plans as well. */
function requirePlan(what: string) {
  if (inTrial()) throw new Error(`${what} comes with Starter and Pro.`);
}
function ownKeys(): PublicState['ownKeys'] {
  // A copy without the ACED service has nobody to ask, and nothing to pay with.
  if (!managed) return 'free';
  const uid = managed.auth.identity()?.uid;
  if (uid && vault.ownKeysPaidBy() === uid) return 'paid';
  return managed.account ? (managed.account.ownKeys ?? 'free') : 'unknown';
}
async function refreshAccount() {
  const client = requireManaged();
  await client.refreshAccount();
  const { account } = client;
  if (!account) return;
  const paidBy = account.ownKeys === 'paid' ? account.uid : null;
  // Refunded, or another account: it is asked for again.
  if (vault.ownKeysPaidBy() !== paidBy) await vault.setOwnKeysPaidBy(paidBy);
}
/** Interviews with own keys are paid for once. Paid, they never wait for ACED's server again. */
async function requireOwnKeysPaid() {
  if (ownKeys() === 'paid' || ownKeys() === 'free') return;
  try {
    await refreshAccount();
  } catch {
    throw new Error(
      'ACED could not see whether your own keys are paid for. Check your connection and try again.',
    );
  }
  if (ownKeys() === 'due') throw new Error(OWN_KEYS_DUE);
}
/** Lets a window of another program come in front, until this one is used again. */
function stepBack() {
  window.setAlwaysOnTop(false);
  window.once('focus', () => window.setAlwaysOnTop(true, 'screen-saver'));
}
/** In front of the browser again: what had to be done there is done. */
function comeBack() {
  if (window.isDestroyed()) return;
  if (unseen.hidden) unseen.show();
  if (window.isMinimized()) window.restore();
  window.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') app.focus({ steal: true });
  window.focus();
}
/** The order whose payment page is open in the browser. */
let awaited: string | null = null;
function state(): PublicState {
  return {
    setupDone: vault.setupDone(),
    access: accessStatus(),
    mode: vault.mode(),
    account:
      managed?.account ??
      (managed?.auth.identity()
        ? { ...managed.auth.identity()!, tier: 'trial', remainingSeconds: 0 }
        : null),
    accountRead: !!managed?.account,
    trial: inTrial(),
    ownKeys: ownKeys(),
    managedConfigured: !!managed,
    profile: vault.profile(),
    resumeFile: resumes.current,
    keys: keysStatus(vault),
    encryptionAvailable: vault.available(),
    platform: process.platform,
    inShares: inShares(),
    language: vault.language(),
    answerLength: vault.answerLength(),
    words: { text: vault.words(), list: wordList(), learned: learnedNames() },
    dimLevel: vault.dimLevel(),
    version: app.getVersion(),
    displays: screen.getAllDisplays().map((display, index) => ({
      id: String(display.id),
      label: `Display ${index + 1} (${display.size.width} × ${display.size.height})`,
    })),
    hasNotes: notes.kept,
    hasLastNotes: notes.hasLast,
  };
}
/** The names and terms in use: the user's list, and the company they are meeting. */
function wordList() {
  const company = vault.profile()?.company;
  return parseWords(vault.words(), company ? [company] : []);
}
let named = { from: '', names: [] as string[] };
/** What the resume and the job advert add to that, for the hearing: as many as still fit in. */
function learnedNames() {
  const profile = vault.profile();
  if (!profile) return [];
  const from = `${profile.advert ?? ''}\n\n${profile.resume}`;
  if (named.from !== from) named = { from, names: namesOf(profile) };
  const known = wordList();
  return parseWords('', [...known, ...named.names]).slice(known.length);
}
/** Clear, New topic and Start: a picture still being taken belongs to what was before. */
function dropShots() {
  shotsFrom += 1;
  setShots([]);
}
function setShots(next: Shot[]) {
  shots = next;
  if (window && !window.isDestroyed())
    window.webContents.send('aced:event', { type: 'shots', count: next.length });
}
/**
 * How many screenshots may wait, and how big each may be. The Managed service takes three in one
 * request and a fixed size for all of them together, so there each waiting one gets a share.
 */
function shotLimits() {
  return vault.mode() === 'managed'
    ? { max: MANAGED_MAX_IMAGES, each: Math.floor(MANAGED_IMAGES_CHARS / MANAGED_MAX_IMAGES) }
    : { max: MAX_SHOTS, each: undefined };
}
function shotOf(picture: NativeImage, kind: Shot['kind'], limit?: number): Shot {
  const small = picture.resize({ width: SMALL_WIDTH, height: SMALL_HEIGHT, quality: 'good' });
  return { kind, dataUrl: encodeJpeg(picture, limit), small: greyOf(small.toBitmap()) };
}
/** Adds the display, or a box the user draws on it, to what the next Code reads. */
async function addShot(kind: Shot['kind'], displayId: unknown) {
  if (typeof displayId !== 'string') throw new Error('Choose a display.');
  const id = interview.id;
  if (!id) throw new Error('Start a session first.');
  // Pressing Area again while choosing calls the choice off, which selectArea itself does.
  if (addingShot && kind === 'screen') return;
  const { max, each } = shotLimits();
  if (shots.length >= max)
    throw new Error(`${max} screenshots are waiting. Press Code to solve them, or Clear.`);
  addingShot = true;
  const from = shotsFrom;
  try {
    await requireCaptureAccess('screen');
    const display = displayFor(displayId);
    const selection = kind === 'area' ? await selectArea(display, window) : null;
    if (kind === 'area' && !selection) return;
    await captureInTurn(async () => {
      let shot: Shot | null = null;
      if (!selection) shot = shotOf(await capturePicture(window, display), kind, each);
      else {
        // The window that was drawn on needs a moment to be gone from the screen.
        await new Promise((resolve) => setTimeout(resolve, 120));
        const picture = await capturePicture(window, display, MAX_AREA_EDGE);
        const crop = cropOf(selection, display.bounds, picture.getSize());
        if (crop) shot = shotOf(fitted(picture.crop(crop)), kind, each);
      }
      const last = shots.at(-1);
      if (!shot || interview.id !== id || shotsFrom !== from || shots.length >= max) return;
      // Pressed twice on the same page.
      if (kind === 'screen' && last?.kind === 'screen' && sameScreen(last.small, shot.small))
        return;
      setShots([...shots, shot]);
      diagnostic('shot-added', { kind, waiting: shots.length });
    });
  } finally {
    addingShot = false;
  }
}
/**
 * The pictures Code works from: those added, and the display as it is now when it is part of the
 * question. They are handed to the session that asked; the ones used are then let go.
 */
async function withScreen(displayId: unknown, use: (images: string[]) => void) {
  if (typeof displayId !== 'string') throw new Error('Choose a display.');
  const id = interview.id;
  if (!id) throw new Error('Start a session first.');
  if (screenBusy) return;
  screenBusy = true;
  // A cross on which nothing is drawn yet will not be. A box that is drawn comes first, below.
  cancelArea();
  try {
    await requireCaptureAccess('screen');
    await captureInTurn(async () => {
      const used = [...shots];
      const images = used.map((shot) => shot.dataUrl);
      if (wantsCurrentScreen(used, shotLimits().max)) {
        const room =
          vault.mode() === 'managed'
            ? MANAGED_IMAGES_CHARS - images.reduce((sum, image) => sum + image.length, 0)
            : undefined;
        const now = shotOf(await capturePicture(window, displayFor(displayId)), 'screen', room);
        const last = used.at(-1);
        if (!last || !sameScreen(last.small, now.small)) images.push(now.dataUrl);
      }
      if (interview.id !== id) return;
      use(images);
      setShots(shots.filter((shot) => !used.includes(shot)));
    });
  } finally {
    screenBusy = false;
  }
}
async function boot() {
  await mkdir(app.getPath('userData'), { recursive: true });
  prepareMac();
  vault = new Vault(app.getPath('userData'), safeStorage);
  resumes = new ResumeStore(
    app.getPath('userData'),
    safeStorage,
    (file, signal) => drawResume(file, window, signal, diagnostic),
    diagnostic,
  );
  await Promise.all([vault.load(), resumes.load()]);
  notes = new Notes(path.join(app.getPath('userData'), 'meetings'), () =>
    emit({
      type: 'error',
      message: 'Notes could not be saved. Check disk space and folder permissions.',
    }),
  );
  await notes.look();
  const byok = new AiEngine(() => vault.accounts(), diagnostic);
  const config = managedConfig();
  if (config)
    managed = new ManagedClient(
      new ManagedAuth(config, vault, (url) => shell.openExternal(url)),
      (message) => emit({ type: 'error', message }),
      () => {
        void interview.finishCurrent();
      },
    );
  interview = new InterviewSession(
    () => {
      if (vault.mode() === 'byok') return byok;
      if (!managed)
        throw new Error('Managed service is not configured in this build. Choose your own keys.');
      return managed;
    },
    notes,
    emit,
    diagnostic,
    () => ({ length: vault.answerLength(), words: wordList() }),
  );
  overlay = new OverlayWindow(path.join(app.getPath('userData'), 'window.json'), {
    pulled: () => emit({ type: 'pulled' }),
    resized: (room) => emit({ type: 'room', room }),
  });
  window = new BrowserWindow({
    ...overlay.start,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    alwaysOnTop: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  window.setAlwaysOnTop(true, 'screen-saver');
  // skipTransformProcessType: macOS would otherwise bring the Dock icon back.
  if (process.platform === 'darwin')
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  else window.setMenu(null);
  unseen = new Unseen(window, (covered) => overlay.cover(covered));
  window.on('show', () => window.setAlwaysOnTop(true, 'screen-saver'));
  overlay.attach(window);
  listing = new Listing(window, { open: found, leave: () => app.quit() });
  // The sign-in and setup come first, in the wide window: open at its size, not grow to it.
  if (!vault.setupDone() || (managed && !managed.auth.identity())) wide(true);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  let reloadedAt = -Infinity;
  window.webContents.on('render-process-gone', (_event, details) => {
    diagnostic('page-gone', { reason: details.reason, exitCode: details.exitCode });
    void (async () => {
      await endInterview();
      // Without its page the window shows nothing, not even when ACED is opened again. A page that
      // goes every time is not brought back forever.
      if (quitting || window.isDestroyed() || performance.now() - reloadedAt < 60_000) return;
      reloadedAt = performance.now();
      window.webContents.reload();
    })();
  });
  window.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
    if (!isMainFrame) return;
    overlay.reset();
    if (interview.id) void endInterview();
  });
  configureCapturePolicy(window, {
    currentId: () => interview.id,
    allowed: () => capturePermit,
    consume: () => {
      capturePermit = false;
    },
  });
  handle('state', state);
  handleIdle('mode', async (raw) => {
    requireModeSwitch(!interviewing());
    if (raw !== 'byok' && raw !== 'managed') throw new Error('Invalid mode');
    if (raw === 'managed') requireManaged();
    await vault.setMode(raw);
  });
  handleIdle('sign-in', async (rawMethod, rawEmail) => {
    const method = signInMethodSchema.optional().parse(rawMethod);
    const email = signInEmailSchema.optional().parse(rawEmail);
    const client = requireManaged();
    // The sign-in page opens in the browser, which has to be able to come in front of Aced.
    window.setAlwaysOnTop(false);
    try {
      await client.auth.signIn(method, email);
    } finally {
      window.setAlwaysOnTop(true, 'screen-saver');
    }
    comeBack();
    await refreshAccount();
  });
  // Not handleIdle: the sign-in it stops holds the busy flag while it waits for the browser.
  handle('sign-in-cancel', () => managed?.auth.cancelLogin());
  handleIdle('sign-out', async () => {
    await managed?.auth.signOut();
    if (managed) managed.account = null;
  });
  handle('account-refresh', refreshAccount);
  handleIdle('account-delete', async () => {
    const client = requireManaged();
    const response = await client.request('deleteAccount', { confirm: 'DELETE' });
    if (!response.ok)
      throw new Error(
        'Account deletion could not finish. Try again after checking the connection.',
      );
    await client.auth.signOut();
    client.account = null;
  });
  handleIdle('checkout', async (plan, provider, request, currency, renew) => {
    const checkout = parseCheckoutRequest(plan, provider, request, currency, renew);
    if (!managed || !checkout) throw new Error('Invalid checkout request');
    const result = await managed.checkout(checkout);
    const url = billingUrl(result.url);
    stepBack();
    await shell.openExternal(url);
    awaited = result.orderId;
    return result.orderId;
  });
  handleIdle('renewal-cancel', (plan, nextAt) => {
    if (typeof plan !== 'string' || typeof nextAt !== 'number' || !Number.isSafeInteger(nextAt))
      throw new Error('Refresh your account before cancelling.');
    return requireManaged().cancelRenewal(plan, nextAt);
  });
  handle('orders', async () => {
    const orders = await requireManaged().orders();
    // Paid in the browser: the buyer is brought back, as after signing in.
    if (awaited && orders.some(({ id, status }) => id === awaited && status === 'paid')) {
      awaited = null;
      if (!interviewing()) comeBack();
    }
    return orders;
  });
  handleIdle('profile-save', async (raw, file) => {
    await vault.setProfile(profileSchema.parse(raw));
    await resumes.keep(file);
  });
  handleIdle('language', (raw) => vault.setLanguage(languageSchema.parse(raw)));
  // Read with every answer, so it may change during an interview.
  handle('answer-length', (raw) => vault.setAnswerLength(answerLengthSchema.parse(raw)));
  // Heard by the speech service from the start, so only between interviews.
  handleIdle('words', (raw) => vault.setWords(wordsTextSchema.parse(raw)));
  handleIdle('keys-save', (raw) => saveKeys(vault, keysSaveSchema.parse(raw), testDeepgram()));
  handleIdle('key-store', async (raw, chosen) => {
    const field = keyFieldSchema.parse(raw);
    const choice = aiSlotEntrySchema.parse(chosen ?? {});
    const copied = (await clipboard.readText()).trim();
    if (!copied) throw new Error('Copy your API key first.');
    const result = await saveKeys(
      vault,
      keysSaveSchema.parse(
        field === 'deepgram' ? { deepgram: copied } : { [field]: { ...choice, key: copied } },
      ),
      testDeepgram(),
    );
    const saved = result[field];
    if (saved && saved.verdict !== 'invalid' && (await clipboard.readText()).trim() === copied)
      await clipboard.clear();
    return result;
  });
  handleIdle('key-remove', (raw) => removeKey(vault, keyFieldSchema.parse(raw)));
  handleIdle('resume-import', async () => {
    const result = await dialog.showOpenDialog(window, {
      properties: ['openFile'],
      filters: [{ name: 'Resume', extensions: RESUME_EXTENSIONS }],
    });
    const file = result.filePaths[0];
    if (result.canceled || !file) return null;
    return resumes.choose(await importResume(file));
  });
  // Drawing the page takes a moment longer than reading the words: it is asked for on its own.
  handle('resume-file', (id) => resumes.get(id));
  handle('begin', async (told) => {
    idle();
    const profile = vault.profile();
    if (!profile) throw new Error('Save your resume, target role and company first.');
    const keys = vault.keys();
    if (vault.mode() === 'byok' && (!keys.deepgram || !(keys.main || keys.backup)))
      throw new Error('Add your Deepgram key and an AI key in Keys first.');
    if (inTrial() && told !== true) throw new Error(TRIAL_IS_SEEN);
    busySetup = true;
    updates?.pause();
    dropShots();
    const epoch = ++startEpoch;
    const listed = !!listing?.on;
    listing?.set(false);
    try {
      await requireCaptureAccess('system');
      if (epoch !== startEpoch) throw new Error('Start cancelled');
      if (vault.mode() === 'byok') await requireOwnKeysPaid();
      else {
        const client = requireManaged();
        await client.begin();
        // The server knows best: a plan may have ended since the account was read.
        if (client.trial && told !== true) {
          await refreshAccount().catch(() => {});
          throw new Error(TRIAL_IS_SEEN);
        }
      }
      if (epoch !== startEpoch) throw new Error('Start cancelled');
      const standIn = testDeepgram()?.replace('http', 'ws');
      const id = await interview.begin(
        profile,
        keys.deepgram,
        vault.language(),
        vault.mode() === 'managed'
          ? (refused) => requireManaged().credential(refused)
          : standIn
            ? async () => ({
                key: keys.deepgram,
                scheme: 'Bearer' as const,
                websocket: `${standIn}/listen`,
              })
            : undefined,
        [...wordList(), ...learnedNames()],
      );
      if (interview.id === id) unseen.share(inTrial());
      capturePermit = true;
      return id;
    } catch (error) {
      listing?.set(listed);
      if (managed?.admission) await managed.end();
      throw error;
    } finally {
      busySetup = false;
    }
  });
  handle('stop', endInterview);
  handle('pcm', (id, bytes) => {
    if (typeof id !== 'string' || !(bytes instanceof ArrayBuffer) || bytes.byteLength !== 640)
      throw new Error('Invalid PCM frame.');
    interview.pcm(id, bytes);
  });
  handle('capture-failed', (id) => {
    if (id === interview.id) {
      capturePermit = false;
      return interview.stop();
    }
  });
  handle('ask', (raw) => interview.ask(raw === undefined ? undefined : questionSchema.parse(raw)));
  handle('code', (id) => {
    requirePlan('Solving code');
    return withScreen(id, (images) => interview.code(images));
  });
  handle('explain', (id) => {
    requirePlan('Explaining code');
    return withScreen(id, (images) => interview.explain(images));
  });
  handle('add-screen', (id) => {
    requirePlan('Solving code');
    return addShot('screen', id);
  });
  handle('add-area', (id) => {
    requirePlan('Solving code');
    return addShot('area', id);
  });
  handle('shots-clear', dropShots);
  handle('pseudocode', () => {
    requirePlan('Pseudocode');
    return interview.pseudocode();
  });
  handle('auto', (raw) => {
    if (typeof raw !== 'boolean') throw new Error('Invalid pause value');
    interview.setPaused(raw);
  });
  handle('lock', (raw) => {
    if (typeof raw !== 'boolean') throw new Error('Invalid lock value');
    if (raw) requirePlan('Holding an answer');
    interview.setLocked(raw);
  });
  handle('dimmed', (raw) => {
    if (typeof raw !== 'boolean') throw new Error('Invalid size value');
    if (raw) requirePlan('Dimming');
    overlay.dim(raw);
  });
  handle('fit', (height, reach) => {
    if (typeof height !== 'number' || !Number.isFinite(height))
      throw new Error('Invalid size value');
    if (reach !== 'answer' && reach !== 'long' && reach !== 'screen')
      throw new Error('Invalid size value');
    return overlay.fit(height, reach);
  });
  handle('nudge', (raw) => {
    if (raw !== 1 && raw !== -1) throw new Error('Invalid size step');
    overlay.nudge(raw);
  });
  handle('place', (raw) => overlay.moveTo(spotSchema.parse(raw)));
  handle('grab', (height) => {
    if (typeof height !== 'number' || !Number.isFinite(height))
      throw new Error('Invalid size value');
    return overlay.grab(height);
  });
  handle('stage', (raw) => overlay.stage(stageSchema.parse(raw)));
  handle('release', (raw) => overlay.release(releaseSchema.parse(raw)));
  handle('at-rest', () => overlay.atRest());
  handle('hide', () => {
    if (!hideKey())
      throw new Error('Another program uses Ctrl+Shift+H, so it could not bring ACED back.');
    hide();
  });
  handle('wide', (raw) => {
    if (typeof raw !== 'boolean') throw new Error('Invalid size value');
    wide(raw);
  });
  handle('open-link', async (raw) => {
    if (raw !== 'terms' && raw !== 'privacy') throw new Error('Invalid link');
    await shell.openExternal(SITE_LINKS[raw]);
  });
  handle('sound-settings', async () => {
    if (process.platform !== 'win32') throw new Error('Sound settings open from here on Windows.');
    // The Sound window would open behind this one.
    stepBack();
    try {
      // The classic Sound window, on Playback: there a device is made Default Device and Default
      // Communication Device. A fixed system program, with fixed arguments.
      await new Promise<void>((resolve, reject) => {
        const child = spawn('control.exe', ['mmsys.cpl,,0'], { detached: true, stdio: 'ignore' });
        child.once('error', reject);
        child.once('spawn', () => {
          child.unref();
          resolve();
        });
      });
    } catch (error) {
      window.setAlwaysOnTop(true, 'screen-saver');
      throw error;
    }
  });
  handle('dim-level', (raw) => {
    requirePlan('Dimming');
    return vault.setDimLevel(raw);
  });
  handle('clear', () => {
    dropShots();
    interview.clear();
  });
  handleIdle('notes-export', async () => {
    if (!(await notes.latest())) throw new Error('No meeting has been saved yet.');
    const result = await dialog.showSaveDialog(window, {
      defaultPath: 'Aced meeting.txt',
      filters: [{ name: 'Text', extensions: ['txt'] }],
    });
    if (result.canceled || !result.filePath) return false;
    await notes.export(result.filePath);
    return true;
  });
  handleIdle('notes-delete', () => notes.deleteAll());
  handleIdle('diagnostics-export', async () => {
    const result = await dialog.showSaveDialog(window, {
      defaultPath: 'Aced diagnostics.log',
      filters: [{ name: 'Log', extensions: ['log'] }],
    });
    if (result.canceled || !result.filePath) return false;
    await logs.export(result.filePath);
    return true;
  });
  handleIdle('access-request', () => requireCaptureAccess('system'));
  handleIdle('restart', () => {
    app.relaunch();
    app.quit();
  });
  handleIdle('setup-done', () => vault.finishSetup());
  handleIdle('practice', async (raw) => {
    const question = questionSchema.parse(raw);
    const profile = vault.profile();
    if (!profile) throw new Error('Save your resume, target role and company first.');
    if (vault.mode() === 'byok') return interview.practice(profile, question);
    // Managed answers need an admitted session. It is ended at once, and the server gives back a
    // paid interview that never started transcription (UNSTARTED_GRACE_SECONDS in the API).
    const client = requireManaged();
    await client.begin();
    try {
      await interview.practice(profile, question);
    } finally {
      await client.end();
    }
  });
  handleIdle('summary', async () => {
    const profile = vault.profile();
    const latest = await notes.latest();
    if (!latest) throw new Error('No meeting has been saved yet.');
    const managedMode = vault.mode() === 'managed';
    const keys = vault.keys();
    if (!managedMode && !(keys.main || keys.backup))
      throw new Error('Add an AI key in Keys first.');
    // A key with a small allowance a minute cannot take a whole long meeting in one request.
    const room = managedMode
      ? MANAGED_RECORD_LIMIT
      : Math.max(
          SUMMARY_MIN_CHARS,
          Math.min(SUMMARY_MAX_CHARS, byok.memoryChars(0) ?? SUMMARY_MAX_CHARS),
        );
    const record = meetingRecord(latest.text, room);
    if (record.them === 0)
      throw new Error('Nothing was heard in the last meeting, so there is nothing to summarise.');
    let summary: string;
    if (!managedMode) summary = await interview.summarize(record.text, profile);
    else {
      // Like practice: an admitted session, ended at once, that does not use up a paid interview.
      requirePlan('The summary');
      const client = requireManaged();
      await client.begin('summary');
      try {
        summary = await interview.summarize(record.text, profile);
      } finally {
        await client.end();
      }
    }
    diagnostic('summary', { lines: record.them, cut: record.cut, chars: summary.length });
    if (!summary.trim()) throw new Error('The summary came back empty. Try again.');
    return notes.saveSummary(latest.file, summary);
  });
  handleIdle('update-install', () => {
    if (!updates) throw new Error('This copy does not update itself.');
    updates.install();
  });
  handle('quit', () => app.quit());
  ipcMain.on('aced:painted', (event, id: unknown) => {
    try {
      validate(event);
    } catch {
      return;
    }
    if (typeof id === 'string') interview.painted(id);
  });
  ipcMain.on('aced:pcm-timing', (event, ms: unknown) => {
    try {
      validate(event);
    } catch {
      return;
    }
    if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms < 60000)
      diagnostic('pcm-ipc-roundtrip', { ms, mode: vault.mode() });
  });
  const hotkey = (accelerator: string, action: string, run: () => void) =>
    diagnostic('hotkey', { action, registered: globalShortcut.register(accelerator, run) });
  for (const [accelerator, action] of HOTKEYS)
    hotkey(accelerator, action, () => emit({ type: 'hotkey', action }));
  hotkey('Control+Shift+=', 'taller', () => overlay.nudge(1));
  hotkey('Control+Shift+-', 'shorter', () => overlay.nudge(-1));
  diagnostic('hotkey', { action: 'hide', registered: hideKey() });
  hotkey('Control+Shift+Q', 'quit', () => app.quit());
  window.once('ready-to-show', () => {
    unseen.show();
    if (process.platform !== 'darwin') listing?.set(true);
  });
  // Each of these can make Windows draw every window anew.
  const redrawn = () => unseen.renew();
  powerMonitor.on('unlock-screen', redrawn);
  powerMonitor.on('resume', redrawn);
  screen.on('display-added', redrawn);
  screen.on('display-removed', redrawn);
  await window.loadFile(page);
  if (managed?.auth.identity())
    void refreshAccount()
      .then(() => emit({ type: 'account' }))
      .catch(() => {});
  if (hasUpdateFeed()) {
    const { autoUpdater } = await import('electron-updater');
    updates = new Updates(
      autoUpdater,
      interviewing,
      (update, version) => emit({ type: 'update', state: update, version }),
      diagnostic,
    );
    updates.start();
  }
  diagnostic('ready', {
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    protected: window.isContentProtected(),
    updates: !!updates,
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', found);
  // The Dock icon on a Mac: it may stand for a window that is hidden.
  app.on('activate', found);
  void app
    .whenReady()
    .then(boot)
    .catch((error) => {
      dialog.showErrorBox(
        'Aced could not start',
        error instanceof Error ? error.message : 'Startup failed.',
      );
      app.exit(1);
    });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    capturePermit = false;
    globalShortcut.unregisterAll();
    void (async () => {
      await interview?.stop();
      if (settling) await settling;
      await managed?.end();
      managed?.auth.cancelLogin();
      await vault?.flush();
      await resumes?.flush();
      await logs.flush();
      app.quit();
    })();
  });
}
