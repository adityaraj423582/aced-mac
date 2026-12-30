/**
 * The owner's dashboard for ACED's server: who has an account and what they paid, its keys, which
 * model answers in each plan, and what a day may cost. A window on this computer and nothing else: it
 * opens no port, and nothing of it is kept on the disk. The work is done in desk.mjs, with the
 * server's own rules.
 */
import { app, BrowserWindow, ipcMain, Menu, net, protocol, screen, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Desk } from './desk.mjs';
import { Cloud, googleAccount, Told } from './google.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const code = path.join(here, '../..');
const PROJECT = 'aced-15183';
const NAME = 'ACED Dashboard';
const ID = 'aced.dashboard';
/** Against the emulators, with made-up companies and keys. Everything then stays on this computer. */
const testing = process.env.ACED_DASHBOARD_TEST === '1';

const PAGE = 'aced-dashboard://page/index.html';
const desktop = path.join(code, 'apps/desktop');
const FILES = {
  '/index.html': path.join(here, 'page/index.html'),
  '/page.css': path.join(here, 'page/page.css'),
  ...Object.fromEntries(
    ['page', 'customers', 'common'].map((name) => [
      `/${name}.js`,
      path.join(here, `page/${name}.js`),
    ]),
  ),
  '/geist.woff2': path.join(desktop, 'src/renderer/fonts/geist.woff2'),
  ...Object.fromEntries(
    ['k2', 'kanchenjunga', 'everest'].map((name) => [
      `/${name}.webp`,
      path.join(code, `apps/web/public/media/plans/${name}.webp`),
    ]),
  ),
  '/field.webp': path.join(desktop, 'src/renderer/media/field-page.webp'),
};
/** The only pages outside that can be opened from here. */
const LINKS = {
  groq: 'https://console.groq.com/keys',
  openrouter: 'https://openrouter.ai/settings/keys',
  deepgram: 'https://console.deepgram.com/',
  razorpay: 'https://dashboard.razorpay.com/app/payments',
};

// Its check has a folder of its own: only one window opens for each, and the real one may be open.
const folder = testing ? 'aced-dashboard-test' : 'aced-dashboard';
app.setPath('userData', path.join(app.getPath('temp'), folder));
app.setAppUserModelId(ID);
if (!app.requestSingleInstanceLock()) app.exit();
protocol.registerSchemesAsPrivileged([
  { scheme: 'aced-dashboard', privileges: { standard: true, secure: true } },
]);
Menu.setApplicationMenu(null);

/**
 * One icon beside the folder `code` opens this window. It holds whole paths, so whenever the
 * dashboard is started another way (`pnpm dashboard`) the icon is made anew if it does not fit.
 */
const icon = path.join(here, 'icon.ico');
const program = path.join(desktop, 'node_modules/electron/dist/electron.exe');
function keepShortcut() {
  const file = path.join(code, '..', `${NAME}.lnk`);
  const link = {
    target: program,
    args: `"${here}"`,
    cwd: here,
    description: 'Customers, money and AI keys of ACED',
    icon,
    iconIndex: 0,
    appUserModelId: ID,
  };
  let kept = {};
  try {
    kept = shell.readShortcutLink(file);
  } catch {
    // There is none yet.
  }
  if (Object.entries(link).some(([name, value]) => kept[name] !== value))
    shell.writeShortcutLink(file, link);
}

let account;
/** Made when it is first needed: the window is there before the rest of the program is read. */
let desk;
async function start() {
  const at = (file) => import(pathToFileURL(path.join(code, file)).href);
  const { serverRules } = await at('scripts/server-rules.mjs');
  const rules = await serverRules();
  if (!testing) {
    account = googleAccount(code);
    return new Desk({ rules, cloud: new Cloud({ project: PROJECT, token: account.token }) });
  }
  const { KEYS_SECRET } = await at('scripts/emulators/keys.mjs');
  const cloud = new Cloud({
    project: 'demo-aced',
    token: async () => 'owner',
    database: 'http://127.0.0.1:8788',
    accounts: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com',
  });
  // There is no stand-in for Google's secrets, so the one of the emulators is taken as it is.
  Object.assign(cloud, { secret: async () => KEYS_SECRET, makeSecret: async () => {} });
  account = { email: () => 'owner@example.test', signIn: async () => {} };
  return new Desk({ rules, cloud, standIns: 'http://127.0.0.1:8787' });
}

const calls = {
  customers: (it) => it.customers(),
  renews: (it, on) => it.renews(on),
  dollars: (it, on) => it.dollars(on),
  load: (it) => it.load(),
  check: (it) => it.check(),
  save: (it, place, entry) => it.save(place, entry),
  remove: (it, place) => it.remove(place),
  choose: (it, plan, model) => it.choose(plan, model),
  tryOnce: (it, plan, question) => it.tryOnce(plan, question),
  limit: (it, day, free) => it.limit(day, free),
  reopen: (it) => it.reopen(),
  signIn: async (it) => {
    await account.signIn();
    return it.load();
  },
};
for (const [name, call] of Object.entries(calls))
  ipcMain.handle(name, async (event, ...given) => {
    if (event.senderFrame?.url !== PAGE) throw new Error('Not from the dashboard');
    try {
      const it = await (desk ??= start().catch((error) => {
        desk = undefined;
        throw error;
      }));
      return { ...(await call(it, ...given)), email: account.email() };
    } catch (error) {
      if (error instanceof Told) return { error: error.message };
      // Never a part of what was sent: only what kind of failure it was.
      console.error(name, error instanceof Error ? error.name : 'failed');
      return {
        error: 'That did not work. Nothing was changed. Close the dashboard and open it again.',
      };
    }
  });
ipcMain.handle('link', (event, name) => {
  if (event.senderFrame?.url === PAGE && Object.hasOwn(LINKS, name))
    void shell.openExternal(LINKS[name]);
});

app.on('window-all-closed', () => app.quit());
/** Electron is ready only once this file has been read to its end: nothing above may wait for it. */
void app.whenReady().then(async () => {
  const window = new BrowserWindow({
    title: NAME,
    icon,
    width: 1240,
    height: Math.min(920, screen.getPrimaryDisplay().workAreaSize.height),
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#e9eff8',
    show: false,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: testing,
      // Without "persist:" in its name, everything the page keeps is gone with the window.
      partition: 'dashboard',
    },
  });
  if (process.platform === 'win32') {
    // Pinned to the taskbar, it opens the same way.
    window.setAppDetails({
      appId: ID,
      appIconPath: icon,
      relaunchCommand: `"${program}" "${here}"`,
      relaunchDisplayName: NAME,
    });
    if (!testing) keepShortcut();
  }
  const { webContents } = window;
  webContents.session.protocol.handle('aced-dashboard', async (request) => {
    const { host, pathname } = new URL(request.url);
    if (host !== 'page' || !Object.hasOwn(FILES, pathname))
      return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(FILES[pathname]).href);
  });
  webContents.session.setPermissionRequestHandler((_contents, _permission, answer) =>
    answer(false),
  );
  webContents.on('will-navigate', (event) => event.preventDefault());
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  window.once('ready-to-show', () => window.show());
  await window.loadURL(PAGE);
});
