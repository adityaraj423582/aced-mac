// Drives the real app with its own window, encryption and IPC, against fake AI companies and a
// fake Deepgram. On Windows it also captures real system sound. No real keys, nothing leaves here.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fakeAi, json, openAi } from '../../packages/core/test/fake-ai.mjs';
import { standInForLockedScreen } from './locked-screen.mjs';
import { WAYS } from '../brand/marks.mjs';

const root = process.cwd();
await mkdir('.local', { recursive: true });
const data = await mkdtemp(path.join(root, '.local/smoke-'));
const require = createRequire(path.join(root, 'apps/desktop/package.json'));
const { WebSocketServer } = require('ws');
const { strToU8, zipSync } = require('fflate');
const FIXTURE = 'fixture-key-for-encryption-smoke-only';

/** What the AI companies reply. `mainBroken` makes the first one fail, to see the backup work. */
let mainBroken = false;
/** Taller than a spoken answer may be, and all of it still fits with the note below it that the
 * backup answered. */
const SOLUTION = [
  'Approach:\n- Keep the best sum so far.\n- Let a sum go once it only costs.\n- One pass is enough.\n\n',
  'def best(nums):\n    top = total = nums[0]\n    for n in nums[1:]:\n        total = max(n, total + n)\n        top = max(top, total)\n    return top\n\n',
  'Complexity: O(n) time, O(1) space.\n',
];
const company = (name, broken) =>
  fakeAi((req, res) => {
    if (req.method === 'GET') return json(res, 200, { data: [{ id: `${name}-1` }] });
    if (broken()) return json(res, 503, { error: { message: 'busy' } });
    const system = req.body.messages[0]?.role === 'system' ? req.body.messages[0].content : '';
    const last = req.body.messages.at(-1).content;
    if (Array.isArray(last))
      return openAi(res, [/Which digit/.test(last[0].text) ? '7' : 'Find the best sum.\n']);
    if (/exactly one word|one token/.test(system)) return openAi(res, ['YES']);
    if (/DRAFT ANSWER/.test(last)) return openAi(res, ['CORRECT']);
    if (/Problem-Solving mode/.test(system)) return openAi(res, SOLUTION);
    if (/pseudo code/.test(system)) return openAi(res, ['FUNCTION best\n']);
    if (/EXPLAIN code/.test(system)) return openAi(res, ['• I keep the best sum.\n']);
    if (/reviewing a job interview/.test(system))
      return openAi(res, ['IN SHORT\n', '• An interview about reliable software.\n']);
    return openAi(res, [
      `• ${name} says keep `,
      'parts **small** and tested.\n',
      '• Test each part on its own.\n',
    ]);
  });
const main = await company('mainco', () => mainBroken);
const backup = await company('backupco', () => false);

/** Width and height of a JPEG, from its frame header. */
function sizeOf(url) {
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  for (let at = 2; at < bytes.length; at += 2 + bytes.readUInt16BE(at + 2))
    if (bytes[at + 1] >= 0xc0 && bytes[at + 1] <= 0xc3)
      return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
  throw new Error('no frame header');
}

const questions = [];
let speech = null;
const deepgram = createServer((_req, res) => json(res, 200, { access_token: 't', expires_in: 30 }));
const sockets = new WebSocketServer({ server: deepgram, path: '/listen' });
let frames = 0;
let listened = '';
sockets.on('connection', (socket, request) => {
  speech = socket;
  listened = request.url ?? '';
  socket.on('message', (_data, binary) => {
    if (binary) frames += 1;
  });
});
await new Promise((resolve) => deepgram.listen(0, '127.0.0.1', resolve));
/** The interviewer says something. */
function say(transcript) {
  questions.push(transcript);
  speech.send(
    JSON.stringify({
      type: 'Results',
      channel_index: [0, 1],
      channel: { alternatives: [{ transcript, words: [{ end: 0.02 }] }] },
      is_final: true,
      speech_final: true,
    }),
  );
}
/** A Word file with these lines on each of its pages. */
function wordFile(...pages) {
  const line = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const next = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const open = 'http://schemas.openxmlformats.org';
  const files = {
    '[Content_Types].xml': `<Types xmlns="${open}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${open}/package/2006/relationships"><Relationship Id="rId1" Type="${open}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `<w:document xmlns:w="${open}/wordprocessingml/2006/main"><w:body>${pages.map((lines) => lines.map(line).join('')).join(next)}</w:body></w:document>`,
  };
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
  );
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await pause(100);
  }
  throw new Error('Timed out waiting for the app.');
}

const env = {
  ...process.env,
  ACED_TEST_DATA: data,
  ACED_TEST_DEEPGRAM: `http://127.0.0.1:${deepgram.address().port}`,
};
for (const name of [
  'ELECTRON_RUN_AS_NODE',
  'ACED_MANAGED_EMULATOR',
  'ACED_API_BASE',
  'ACED_FIREBASE_API_KEY',
])
  delete env[name];
const app = await electron.launch({
  executablePath: require('electron'),
  // A packaged app.asar can be driven the same way: SMOKE_APP=path/to/app.asar
  args: [path.resolve(process.env.SMOKE_APP ?? 'apps/desktop')],
  env,
});
if (process.env.SMOKE_VERBOSE) {
  app.process().stdout.pipe(process.stderr);
  app.process().stderr.pipe(process.stderr);
  app.process().on('exit', (code, signal) => console.error('app exit', code, signal));
}
const previousClipboard = await app.evaluate(async ({ clipboard }) => clipboard.readText());
const report = { status: 'passed' };
const sample = await standInForLockedScreen(app);
if (sample) report.screen = sample;
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const shot = (name) => page.screenshot({ path: path.join(root, `.local/${name}.png`) });
  await page.locator('#welcome').waitFor({ state: 'visible' });

  // --- The window -----------------------------------------------------------------------
  const properties = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const preferences = window.webContents.getLastWebPreferences();
    return {
      protected: window.isContentProtected(),
      sandbox: preferences.sandbox,
      isolated: preferences.contextIsolation,
      node: preferences.nodeIntegration,
    };
  });
  assert.deepEqual(properties, { protected: true, sandbox: true, isolated: true, node: false });
  report.properties = properties;
  report.microphone = await page.evaluate(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      return 'OPENED';
    } catch (error) {
      return error.name;
    }
  });
  // A build machine may have no microphone to refuse.
  const refusals = process.env.SMOKE_NO_SOUND
    ? ['NotAllowedError', 'NotFoundError']
    : ['NotAllowedError'];
  assert.ok(refusals.includes(report.microphone), report.microphone);
  // A native menu or hint opens a window of its own, which capture protection does not cover.
  assert.equal(await page.locator('select, [title]').count(), 0);
  // Whether the system has ACED among the open programs: in setup it does, in an interview not.
  const listed = () =>
    app.evaluate(({ app: self, BaseWindow, BrowserWindow }) => {
      if (process.platform === 'darwin') return self.dock.isVisible();
      const [window] = BrowserWindow.getAllWindows();
      if (window.getTitle() || !window.getParentWindow())
        throw new Error('The window with the answers is itself in the lists of open windows.');
      return BaseWindow.getAllWindows().some(
        (other) => other.getTitle() === 'ACED' && other.isVisible(),
      );
    });
  await until(listed);

  // --- Guided setup: where a new user starts, in the wide white window -----------------------
  const managedBuild = process.env.SMOKE_MANAGED_CONFIGURED === '1';
  if (managedBuild) {
    // With ACED minutes built in, a new user is asked for an account first. Signing in needs a
    // real browser, so everything after it runs on the development copy (pnpm smoke).
    assert.equal(await page.locator('#welcome').getAttribute('data-stage'), 'signin');
    for (const id of ['#welcome-email', '#welcome-terms', '#welcome-privacy'])
      assert.ok(await page.locator(id).isVisible(), id);
    const ways = page.locator('#welcome-buttons [data-way]');
    assert.deepEqual(
      await ways.evaluateAll((all) => all.map((way) => way.dataset.way)),
      Object.keys(WAYS),
    );
    // Beside them ACED's own window has come up on the MacBook.
    await page.locator('#mac-aced[data-on]').waitFor({ state: 'attached' });
    // The snow on the title is gone by itself: whoever reads it finds ink.
    await page.locator('#welcome-signin h1:not([data-covered])').waitFor();
    report.setup = 'asks for an account first';
  } else {
    const steps = () =>
      page.$$eval('#setup-steps li', (items) =>
        items.map((item) => `${item.querySelector('.wl-step-name').textContent}:${item.className}`),
      );
    const next = () => page.locator('#setup-next').click();
    const label = () => page.locator('#setup-next-label').textContent();
    // Each step as a new user sees it: settled, and from the top.
    const still = async (name) => {
      await page.locator('.wl-step-body').evaluate((body) => body.scrollTo(0, 0));
      await page.waitForTimeout(600);
      await shot(name);
    };
    assert.equal(await page.locator('#welcome').getAttribute('data-stage'), 'setup');
    await page.locator('#pane-keys').waitFor({ state: 'visible' });
    if (process.platform === 'win32')
      assert.deepEqual(await steps(), [
        'Your keys:now',
        'Meeting sound:',
        'Your interview:',
        'Practice:',
      ]);
    // A step opens once the ones before it are done.
    assert.equal(await page.locator('#setup-steps li:nth-child(3) button').isDisabled(), true);
    assert.equal(await page.locator('#setup-prev').isVisible(), false);
    assert.equal(await label(), 'Test and save');

    // --- Keys: the Keys page's own form, borrowed by the step --------------------------------
    assert.equal(await page.locator('#pane-keys #keys-form').count(), 1);
    assert.equal(await page.locator('#key-backup').isVisible(), false);
    await page.locator('#keys-backup').click();
    await page.locator('#key-backup').waitFor({ state: 'visible' });
    const choose = async (slot, server, key) => {
      await page.locator(`#vendor-${slot} .dd-btn`).click();
      await page.locator(`#vendor-${slot} .dd-item[data-value="custom"]`).click();
      await page.locator(`#url-${slot}`).fill(server.url);
      if (key) await page.locator(`#key-${slot}`).fill(key);
    };
    // A key whose company cannot be told is refused, and not left in the window.
    await page.locator('#key-main').fill(FIXTURE);
    await next();
    await page.locator('#status-main').filter({ hasText: 'Choose the company' }).waitFor();
    assert.equal(await page.locator('#key-main').inputValue(), '');
    await choose('main', main, FIXTURE);
    await choose('backup', backup, 'fixture-backup-key-for-smoke');
    await page.locator('#key-deepgram').fill('fixture-deepgram-key-for-smoke');
    await next();
    await page.locator('#status-main').filter({ hasText: 'works · mainco-1' }).waitFor();
    await page.locator('#status-backup').filter({ hasText: 'works · backupco-1' }).waitFor();
    await page.locator('#status-deepgram').filter({ hasText: 'Works' }).waitFor();
    await page.locator('#keys-message').filter({ hasText: 'All set.' }).waitFor();
    for (const field of ['deepgram', 'main', 'backup'])
      assert.equal(await page.locator(`#key-${field}`).inputValue(), '');
    await until(async () => (await label()) === 'Continue');
    await still('smoke-keys');
    const state = () => page.evaluate(() => window.aced.state());
    assert.ok(!JSON.stringify(await state()).includes(FIXTURE));
    assert.ok(!(await readFile(path.join(data, 'vault.enc'))).includes(Buffer.from(FIXTURE)));

    // The clipboard way: the key never enters the window, and the clipboard is emptied. Skipped when
    // there is no clipboard (a locked computer) or it holds a picture or files that would be lost.
    const copied = 'fixture-deepgram-from-clipboard';
    const usable = await app.evaluate(async ({ clipboard }, text) => {
      for (const item of await clipboard.read().catch(() => []))
        if (item.types.some((type) => !type.startsWith('text/'))) return false;
      await clipboard.writeText(text);
      return (await clipboard.readText()) === text;
    }, copied);
    if (usable) {
      await page.locator('#copied-deepgram').click();
      await until(async () => (await state()).keys.deepgram.hint.endsWith('oard'));
      await page.locator('#status-deepgram').filter({ hasText: 'Works' }).waitFor();
      assert.equal(await app.evaluate(async ({ clipboard }) => clipboard.readText()), '');
    }
    report.clipboard = usable ? 'key read in main, then cleared' : 'skipped: no usable clipboard';
    // What is saved survives a reload, and can be removed. Setup is not finished, so it opens
    // again, at the first step left to do; the keys step is still a click away.
    await page.reload();
    await page.locator('#setup-title').waitFor({ state: 'visible' });
    assert.equal((await state()).keys.main.using, 'mainco-1');
    assert.equal(await page.locator('#pane-keys').isVisible(), false);
    await page.locator('#setup-steps li:first-child button').click();
    await page.locator('#remove-backup').click();
    await until(async () => !(await state()).keys.backup.set);
    await choose('backup', backup, 'fixture-backup-key-for-smoke');
    await next();
    await page.locator('#status-backup').filter({ hasText: 'works' }).waitFor();
    report.keys = 'tested, encrypted, not returned, fields cleared, removed';

    // --- Meeting sound: on Windows, one setting to check ---------------------------------------
    await until(async () => (await label()) === 'Continue');
    await next();
    await page.locator('#pane-sound').waitFor({ state: 'visible' });
    await still('smoke-setup-sound');
    // Beside the list stands the window that this computer opens.
    const onMac = process.platform === 'darwin';
    assert.equal(await page.locator('.w-sound').isVisible(), !onMac);
    assert.equal(await page.locator('.m-access').isVisible(), onMac);
    if (process.platform === 'win32') {
      assert.equal(await page.locator('#sound-win').isVisible(), true);
      assert.equal(await page.locator('#sound-open').isVisible(), true);
      // The moves play in it, and the light on the list goes along.
      await page.locator('.w-sound[data-menu]').waitFor();
      assert.equal(await page.locator('#sound-win li').nth(1).getAttribute('data-next'), '');
    }
    await next();

    // --- Your interview ------------------------------------------------------------------------
    await page.locator('#pane-interview').waitFor({ state: 'visible' });
    await next();
    await page.locator('#setup-error').filter({ hasText: 'Add your resume' }).waitFor();
    assert.equal(await page.locator('#resume-card').getAttribute('data-invalid'), '');
    await page.locator('#resume-edit').click();
    await page
      .locator('#resume-text')
      .fill(
        'Built a scheduling tool using TypeScript. Measured unit tests and documented design tradeoffs.',
      );
    assert.equal(await page.locator('#resume-meta').textContent(), '13 words');
    await page.locator('#job-role').fill('Software Engineer');
    await next();
    await page.locator('#setup-error').filter({ hasText: 'Add the company' }).waitFor();
    assert.equal(await page.locator('#job-company').getAttribute('aria-invalid'), 'true');
    // The light lies on what is still missing, and goes out once nothing is.
    assert.equal(await page.locator('.row:has(#job-company)').getAttribute('data-next'), '');
    await page.locator('#job-company').fill('Example Company');
    assert.equal(await page.locator('#pane-interview').getAttribute('data-full'), '');
    await page.locator('#job-more').click();
    await page.locator('#job-words').fill('Priya\nKubernetes');
    assert.equal(await page.locator('#job-english').getAttribute('aria-checked'), 'true');
    await page.locator('#job-english').click();
    await until(async () => (await state()).language === 'multi');
    await page.locator('#job-english').click();
    await until(async () => (await state()).language === 'en');
    assert.equal(await page.locator('#setup-error').isVisible(), false);
    await page.locator('#resume-edit').click();
    await still('smoke-setup');
    await next();
    await page.locator('#pane-practice').waitFor({ state: 'visible' });
    const saved = await state();
    assert.equal(saved.profile.role, 'Software Engineer');
    for (const word of ['Priya', 'Kubernetes']) assert.ok(saved.words.list.includes(word), word);

    // --- A practice answer ends the setup ------------------------------------------------------
    if (process.platform === 'win32')
      assert.deepEqual(await steps(), [
        'Your keys:done',
        'Meeting sound:done',
        'Your interview:done',
        'Practice:now',
      ]);
    await page.locator('#practice-ask').click();
    await page.waitForFunction(() =>
      document
        .querySelector('#practice-answer')
        .textContent.includes('mainco says keep parts small'),
    );
    await page.locator('#practice-again').waitFor({ state: 'visible' });
    await still('smoke-setup-practice');
    await next();
    await page.locator('#pane-ready').waitFor({ state: 'visible' });
    await still('smoke-setup-ready');
    assert.equal(await label(), 'Open ACED');
    // A shortcut pressed here shows what it does in the call.
    await page.locator('#ready-keys [data-move="lock"]').click();
    await page.locator('#scene-glass[data-held]').waitFor();
    await next();
    await until(async () => (await state()).setupDone);
    await page.locator('#overlay').waitFor({ state: 'visible' });
    await page.reload();
    await page.locator('#overlay').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#welcome').isVisible(), false);
    assert.equal(await page.locator('#ready-title').textContent(), 'Software Engineer');
    assert.equal(await page.locator('#profile-summary').textContent(), 'Example Company');
    // Finished once, the sidebar window shows what setup saved.
    await page.locator('#manage-open').click();
    await page.locator('#profile').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#next-role').textContent(), 'Software Engineer');
    assert.equal(await page.locator('#mg-resume-meta').textContent(), '13 words');
    const chips = () => page.locator('#words-box .mg-chip > span').allTextContents();
    assert.deepEqual(await chips(), ['Priya', 'Kubernetes']);
    // A name typed becomes a chip; the change waits on the save bar until it is discarded.
    await page.locator('#words-add').fill('gRPC');
    await page.locator('#words-add').press('Enter');
    await page.locator('#profile-bar').waitFor({ state: 'visible' });
    assert.deepEqual(await chips(), ['Priya', 'Kubernetes', 'gRPC']);
    await page.waitForTimeout(500);
    await shot('smoke-manage-profile');
    await page.locator('#profile-discard').click();
    await page.locator('#profile-bar').waitFor({ state: 'hidden' });
    assert.deepEqual(await chips(), ['Priya', 'Kubernetes']);
    // What is missing is said on the save bar, not in a bubble of the browser's.
    await page.locator('#role').fill('');
    await page.locator('#save-profile').click();
    await page.locator('#profile-saved').filter({ hasText: 'Fill in the role first' }).waitFor();
    assert.equal(await page.locator('#role').getAttribute('aria-invalid'), 'true');
    await page.locator('#profile-discard').click();
    await page.locator('#profile-bar').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#role').inputValue(), 'Software Engineer');
    assert.equal(await page.locator('#role').getAttribute('aria-invalid'), null);

    // --- A resume from its file: seen as its own first page, drawn where nobody sees it, kept encrypted
    const typed = await page.locator('#resume').inputValue();
    const file = path.join(data, 'Amina Yusuf.docx');
    await writeFile(
      file,
      wordFile(
        ['Amina Yusuf', 'Customer service agent in Lagos', 'Handled sixty calls a day'],
        ['Speaks English, Yoruba and Hausa'],
      ),
    );
    await app.evaluate(({ app: self, dialog }, chosen) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] });
      globalThis.readers = [];
      self.on('browser-window-created', (_event, window) => {
        const reader = { shown: window.isVisible(), title: window.getTitle(), gone: false };
        window.on('show', () => (reader.shown = true));
        window.on('closed', () => (reader.gone = true));
        globalThis.readers.push(reader);
      });
    }, file);
    const sheet = page.locator('#mg-page');
    const ink = () =>
      sheet.locator('canvas').evaluate((canvas) => {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        return data.reduce((dark, value, at) => dark + (at % 4 === 0 && value < 230 ? 1 : 0), 0);
      });
    const onDisk = () => readFile(path.join(data, 'resume.enc')).catch(() => null);
    assert.equal(await sheet.getAttribute('data-shows'), 'words');
    assert.equal(await page.locator('#mg-page-note').isVisible(), true);
    await page.locator('#import').click();
    await page.locator('#mg-page[data-shows="page"] canvas').waitFor();
    assert.equal(await page.locator('#mg-resume-name').textContent(), 'Amina Yusuf.docx');
    // One page is seen. Both are read.
    assert.equal(await page.locator('#mg-resume-meta').textContent(), '17 words');
    assert.equal(await page.locator('#mg-page-note').textContent(), 'ACED reads both pages.');
    const first = await ink();
    assert.ok(first > 100, `the page is empty: ${first}`);
    // In a size to be read. Escape closes that and nothing else.
    await sheet.locator('.sheet-open').click();
    await page.locator('#reading .reading-page canvas').waitFor();
    assert.equal(await page.locator('#reading-name').textContent(), 'Amina Yusuf.docx');
    await page.waitForTimeout(600);
    await shot('smoke-resume-large');
    await page.keyboard.press('Escape');
    await page.locator('#reading').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#profile').isVisible(), true);
    // Kept when it is saved, not before.
    assert.equal(await onDisk(), null);
    await page.locator('#save-profile').click();
    await page.locator('#profile-saved').filter({ hasText: 'Saved on this computer' }).waitFor();
    await until(onDisk);
    for (const plain of ['Amina', 'WEBP', 'RIFF'])
      assert.ok(!(await onDisk()).includes(plain), `resume.enc shows: ${plain}`);
    await page.reload();
    await page.locator('#manage-open').click();
    await page.locator('#mg-page[data-shows="page"] canvas').waitFor();
    assert.equal(await page.locator('#mg-resume-name').textContent(), 'Amina Yusuf.docx');
    assert.equal(await ink(), first);
    await page.waitForTimeout(500);
    await shot('smoke-resume');
    assert.deepEqual(await app.evaluate(() => globalThis.readers), [
      { shown: false, title: '', gone: true },
    ]);
    // Corrected, it still is that resume. Another one in its place is not, and takes its page along.
    await page.locator('#mg-resume-edit').click();
    await page.locator('#resume').press('End');
    await page.locator('#resume').pressSequentially(' MBA');
    await page.locator('#mg-page-note').filter({ hasText: 'the text you edited' }).waitFor();
    assert.equal(await sheet.getAttribute('data-shows'), 'page');
    await page.locator('#resume').fill(typed);
    assert.equal(await sheet.getAttribute('data-shows'), 'words');
    await page.locator('#save-profile').click();
    await page.locator('#profile-saved').filter({ hasText: 'Saved on this computer' }).waitFor();
    assert.equal(await onDisk(), null);
    assert.equal(await page.locator('#mg-resume-meta').textContent(), '13 words');
    report.resume = 'its own first page, drawn unseen, kept encrypted, gone with the words';

    // The light of the menu lies on the page that is open.
    const lit = () =>
      page.locator('.mg-nav').evaluate((nav) => {
        const { top } = getComputedStyle(nav, '::before');
        return Math.abs(parseFloat(top) - nav.querySelector('[aria-current]').offsetTop) < 1;
      });
    for (const view of ['keys-view', 'settings', 'usage', 'account']) {
      await page.locator(`button[data-view="${view}"]`).click();
      await page.locator(`#${view}`).waitFor({ state: 'visible' });
      await until(lit);
      await page.waitForTimeout(500);
      await shot(`smoke-manage-${view}`);
    }
    assert.equal(await page.locator('#state-main').textContent(), 'Saved');
    // Own keys have no limit, and the row at the bottom left says only whose they are.
    assert.equal(await page.locator('#minutes-left').textContent(), 'Unlimited');
    assert.equal(
      (await page.locator('#manage-me').innerText()).trim().split('\n').pop(),
      'Your own keys',
    );
    // Setup opens from the sidebar, from the first step, and closes back to it.
    await page.locator('#setup-open').click();
    await page.locator('#pane-keys').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#setup-later').textContent(), 'Close setup');
    await page.locator('#setup-later').click();
    await page.locator('#manage').waitFor({ state: 'visible' });
    // The keys were lent to setup, and are back in their card.
    assert.equal(await page.locator('#keys-card > #keys-form').count(), 1);
    await page.locator('#manage-close').click();
    await page.locator('#overlay').waitFor({ state: 'visible' });
    report.setup = 'opens first, one step at a time, practice answer, finished once';

    // --- The interview window: as tall as what it shows -------------------------------------
    assert.equal(await page.locator('#start').isDisabled(), false);
    const size = () =>
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    const glass = () => page.locator('.shell').evaluate((shell) => shell.offsetHeight);
    // A small screen gives code no more room than a spoken answer: then it scrolls.
    const roomy = await app.evaluate(
      ({ screen }) => screen.getPrimaryDisplay().workArea.height >= 880,
    );
    // Its glass has come to rest, and the window around it is no taller.
    const settled = () =>
      until(async () => {
        const before = await glass();
        await pause(250);
        return before === (await glass()) && Math.abs((await size()).height - before) <= 1;
      });
    await settled();
    await shot('smoke-overlay');
    const home = await size();
    // The first time it is at the lower right, wherever setup was.
    const end = await app.evaluate(({ screen }) => {
      const { x, width } = screen.getPrimaryDisplay().workArea;
      return x + width;
    });
    assert.ok(Math.abs(end - home.x - home.width - 20) <= 1, `${home.x} is not at the lower right`);
    await page.locator('#keys-toggle').click();
    await until(async () => (await size()).height > home.height + 100);
    await settled();
    // All of it shows: nothing is cut or has to be scrolled.
    assert.equal(await page.locator('.shell').getAttribute('data-full'), null);
    await page.locator('#keys-toggle').click();
    await until(async () => (await size()).height === home.height);
    // Answer length: chosen in the menu, kept.
    for (const length of ['long', 'short', 'normal']) {
      await page.locator('#more').click();
      await page.locator(`#length [data-length="${length}"]`).click();
      await page.locator(`#length [data-length="${length}"][aria-checked="true"]`).waitFor();
      if (length === 'long') await still('smoke-menu');
      await until(async () => (await state()).answerLength === length);
      await page.keyboard.press('Escape');
      await page.locator('#more-menu').waitFor({ state: 'hidden' });
    }
    assert.deepEqual((await state()).words.list, ['Priya', 'Kubernetes', 'Example Company']);

    // --- A whole interview ---------------------------------------------------------------------
    // Build machines have no sound device to listen to.
    if (process.platform === 'win32' && !process.env.SMOKE_NO_SOUND) {
      const answered = (text) =>
        page.waitForFunction(
          (wanted) => document.querySelector('#answer').textContent.includes(wanted),
          text,
          { timeout: 20_000 },
        );
      await page.locator('#start').click();
      await page.waitForFunction(() => !document.querySelector('#ask').disabled, undefined, {
        timeout: 20_000,
      });
      // Only listening, it is a bar and a line.
      await settled();
      const listening = await size();
      assert.ok(listening.height < home.height, `${listening.height} tall while it listens`);
      for (let i = 0; i < 100 && frames < 20; i += 1) await pause(100);
      assert.ok(frames >= 20, `only ${frames} sound frames reached Deepgram`);
      say('How do you design reliable software?');
      await answered('mainco says keep parts small and tested.');
      await page
        .locator('#served')
        .filter({ hasText: 'mainco-1 · first words in' })
        .waitFor({ state: 'attached' });
      // The line to say first stands out; the names were given to the speech service.
      assert.equal(
        await page.locator('#answer .say-first').textContent(),
        'mainco says keep parts small and tested.',
      );
      assert.equal(
        await page.locator('#question').textContent(),
        'How do you design reliable software?',
      );
      // It grew downwards for the answer, and its upper edge stayed.
      await settled();
      const answering = await size();
      assert.ok(answering.height > listening.height + 60, `${answering.height} with an answer`);
      assert.equal(answering.y, listening.y);
      assert.deepEqual(new URL(listened, 'ws://x').searchParams.getAll('keyterm'), [
        'Priya',
        'Kubernetes',
        'Example Company',
      ]);
      // The main process is busy for two seconds, as a screenshot can make it: the interview goes on.
      const heardBefore = frames;
      await app.evaluate(() => {
        const until = Date.now() + 2000;
        while (Date.now() < until);
      });
      await pause(1000);
      assert.equal(await page.locator('#ask').isDisabled(), false);
      assert.ok(frames - heardBefore > 100, `${frames - heardBefore} frames around the pause`);
      // The first company fails: the second answers, and the user is told why.
      mainBroken = true;
      say('And how do you test it?');
      await answered('backupco says keep parts small');
      await page.locator('#note').filter({ hasText: 'Backup answered' }).waitFor();
      await shot('smoke-answer');
      mainBroken = false;
      // The answer before is one press away.
      assert.equal(await page.locator('#turn-at').textContent(), '2 of 2');
      await page.locator('#turn-back').click();
      await answered('mainco says keep parts small and tested.');
      assert.equal(
        await page.locator('#question').textContent(),
        'How do you design reliable software?',
      );
      await page.locator('#turn-on').click();
      await answered('backupco says keep parts small');

      // --- Dim: the answer that shows, alone, and all of the window again -----------------------
      await settled();
      const full = await size();
      await page.locator('#dim').click();
      await page.locator('#dim[aria-pressed="true"]').waitFor();
      await until(async () => (await size()).height < full.height);
      for (const id of ['#ask', '#stop', '#question'])
        assert.equal(await page.locator(id).isVisible(), false, id);
      await answered('backupco says keep parts small');
      await settled();
      await shot('smoke-dim');
      await page.locator('#dim').click();
      await page.locator('#dim[aria-pressed="false"]').waitFor();
      await settled();
      assert.deepEqual(await size(), full);

      // --- By hand and by menu ------------------------------------------------------------------
      // Pulled wider, an answer may still be as tall as before.
      const pull = (by) =>
        app.evaluate(({ BrowserWindow }, more) => {
          const window = BrowserWindow.getAllWindows()[0];
          const { x, y, width, height } = window.getBounds();
          window.emit('will-resize');
          window.setBounds({ x, y, width: width + more.width, height: height + more.height });
          window.emit('resized');
        }, by);
      const room = () => page.locator('#height-value').textContent();
      const usual = await room();
      await pull({ width: 60, height: 0 });
      await settled();
      assert.equal(await room(), usual);
      await pull({ width: -60, height: 0 });
      await settled();
      assert.deepEqual(await size(), full);
      // Moved from its menu, it stays as tall as the menu needs.
      await page.locator('#more').click();
      await until(async () => (await size()).height > full.height);
      await pause(300);
      const open = await size();
      await page.locator('[data-spot="top-left"]').click();
      await until(async () => (await size()).x < open.x);
      assert.equal((await size()).height, open.height);
      await page.locator('[data-spot="bottom-right"]').click();
      await until(async () => (await size()).x === open.x);
      await page.keyboard.press('Escape');
      await settled();
      report.window =
        'as tall as what it shows; dims to the answer and back; keeps its room when widened or moved';
      // Taken away and back. Windows must not hide it: it would come back as a black box in a share.
      const there = () =>
        app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
      await page.locator('#more').click();
      await page.locator('#hide-window').click();
      await pause(300);
      assert.equal(await there(), process.platform === 'win32');
      await app.evaluate(({ app: self }) => self.emit('second-instance'));
      await until(there);
      await page.keyboard.press('Escape');
      await settled();
      // Locked: a new question changes nothing.
      await page.locator('#lock').click();
      await page.locator('#lock[aria-pressed="true"]').waitFor();
      const frozen = await page.locator('#answer').textContent();
      say('What would you change about it?');
      await pause(1500);
      assert.equal(await page.locator('#answer').textContent(), frozen);
      await page.locator('#lock').click();
      await page.locator('#lock[aria-pressed="false"]').waitFor();
      // A fixed reply needs no model.
      const chats = main.chats().length + backup.chats().length;
      await page.locator('#typed').fill('What is your expected salary?');
      await page.locator('#send').click();
      await answered('full package');
      assert.equal(main.chats().length + backup.chats().length, chats);
      // + Area: a box drawn over the screen becomes one picture waiting for Code; Clear lets it go.
      const drawBox = async () => {
        const picker = app.waitForEvent('window');
        await page.locator('#code-more').click();
        await page.locator('#add-area').click();
        const area = await picker;
        // Its script listens once the page has loaded; a drag before that draws nothing.
        await area.waitForLoadState('load');
        assert.equal(await area.evaluate(() => typeof window.aced), 'undefined');
        await area.mouse.move(120, 120);
        await area.mouse.down();
        await area.mouse.move(520, 360, { steps: 6 });
        await area.mouse.up();
      };
      await drawBox();
      await page.locator('#code-count').filter({ hasText: '1' }).waitFor();
      assert.equal(
        await page.locator('#shots').textContent(),
        '1 waiting. Code solves them together.',
      );
      await page.locator('#code-more').click();
      await page.locator('#shots-clear').click();
      await page.waitForFunction(() => document.querySelector('#shots').textContent === '');
      // Code: a real picture of this screen goes to the fake company, which reads and solves it. One
      // added first waits for it, and is let go once it is used.
      await page.locator('#code-more').click();
      await page.locator('#add-screen').click();
      await page.locator('#code-count').filter({ hasText: '1' }).waitFor();
      await page.locator('#code').click();
      await answered('def best(nums):');
      assert.equal(await page.locator('#answer .cl').first().textContent(), 'def best(nums):');
      await page.waitForFunction(() => !document.querySelector('#pseudocode').disabled);
      const read = () =>
        [...main.chats(), ...backup.chats()]
          .map((chat) => chat.body.messages.at(-1).content)
          .filter((content) => Array.isArray(content) && /Transcribe/.test(content[0].text));
      assert.match(read()[0][1].image_url.url, /^data:image\/jpeg;base64,/);
      await shot('smoke-code');
      // Code may be taller than a spoken answer: all of it shows, also after it was dimmed.
      await settled();
      const solved = await size();
      if (roomy) {
        assert.ok(solved.height > parseInt(usual, 10), `${solved.height} tall with code`);
        assert.equal(await page.locator('.shell').getAttribute('data-full'), null);
      }
      await page.locator('#dim').click();
      await until(async () => (await size()).height < solved.height);
      await settled();
      await page.locator('#dim').click();
      await settled();
      assert.deepEqual(await size(), solved);
      assert.equal(await page.locator('#shots').textContent(), '');
      assert.equal(await page.locator('#code-count').isVisible(), false);
      await page.locator('#code-more').click();
      await page.locator('#pseudocode').click();
      await answered('FUNCTION best');
      await page.locator('#code-more').click();
      await page.locator('#explain').click();
      await answered('I keep the best sum.');
      // Code pressed in the moment a box is let go: it waits for the box and reads that alone.
      const readBefore = read().length;
      await drawBox();
      await page.locator('#code').click();
      await until(() => read().length > readBefore);
      const [, ...boxes] = read().at(-1);
      assert.equal(boxes.length, 1);
      const box = sizeOf(boxes[0].image_url.url);
      assert.ok(Math.abs(box.width / box.height - 400 / 240) < 0.03, `${box.width}x${box.height}`);
      await answered('def best(nums):');
      assert.equal(await page.locator('#code-count').isVisible(), false);
      // Code answers only when it is asked to: the bar says so, and one press lets answers in again.
      await page.locator('#flag-paused').click();
      await page.locator('#flag-paused').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#pause').getAttribute('aria-checked'), 'true');
      say('What is a queue?');
      await answered('says keep parts small');
      // On Windows the glass has edges of its own. Pulled by one, the opposite one stays where it is.
      if (process.platform === 'win32') {
        const sides = () =>
          page.locator('.shell').evaluate((shell) => {
            const { left, top, right, bottom } = shell.getBoundingClientRect();
            const [x, y] = [window.screenX, window.screenY];
            return { w: x + left, n: y + top, e: x + right, s: y + bottom };
          });
        const before = await size();
        const mouse = (x, y) =>
          app.evaluate(
            ({ screen }, at) => {
              screen.getCursorScreenPoint = () => at;
            },
            { x, y },
          );
        await mouse(before.x + before.width - 60, before.y + 20);
        for (const [edge, dx, dy] of [
          ['w', -120, 0],
          ['e', -60, 0],
          ['n', 0, -40],
          ['nw', 60, 40],
          ['e', 60, 0],
          ['w', 60, 0],
        ]) {
          const from = await sides();
          await page.evaluate(
            async ([edge, dx, dy]) => {
              const grip = document.querySelector(`[data-edge="${edge}"]`);
              const fire = (type, part) =>
                grip.dispatchEvent(
                  new PointerEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    pointerId: 1,
                    buttons: 1,
                    screenX: 900 + dx * part,
                    screenY: 500 + dy * part,
                  }),
                );
              const frame = () => new Promise(requestAnimationFrame);
              fire('pointerdown', 0);
              for (let step = 1; step <= 12; step += 1) {
                await frame();
                fire('pointermove', step / 12);
              }
              fire('pointerup', 1);
              do await frame();
              while (document.querySelector('.shell').hasAttribute('data-pulled'));
            },
            [edge, dx, dy],
          );
          const to = await sides();
          const by = { w: dx, e: dx, n: dy };
          for (const side of ['w', 'e', 'n']) {
            const wanted = edge.includes(side) ? by[side] : 0;
            const got = to[side] - from[side];
            assert.ok(Math.abs(got - wanted) <= 1, `${edge}: ${side} went ${got}, not ${wanted}`);
          }
        }
        // Its window is again what it was before, but not under a mouse that may be moving it.
        const wide = (await size()).width;
        await pause(1500);
        assert.equal((await size()).width, wide);
        assert.ok(wide > before.width + 50, `${wide} wide, ${before.width} before`);
        await mouse(-9_999, -9_999);
        const free = () => page.evaluate(() => !document.querySelector('[data-pulled]'));
        await until(
          async () => Math.abs((await size()).width - before.width) <= 1 && (await free()),
        );
        await settled();
        assert.ok(Math.abs((await size()).x - before.x) <= 1);
        report.edges = 'pulled left, right and up: the opposite edge stays';
      }
      // The mouse pointer is in a shared screen, so nothing here may change how it looks.
      assert.deepEqual(
        await page.evaluate(() => [
          ...new Set(
            [...document.querySelectorAll('.shell, .shell *')].map(
              (node) => getComputedStyle(node).cursor,
            ),
          ),
        ]),
        ['default'],
      );
      assert.equal(await listed(), false);
      // End asks once: a press by mistake ends nothing.
      await page.locator('#stop').click();
      assert.equal(await page.locator('#stop').textContent(), 'End now?');
      assert.equal(await page.locator('.shell').getAttribute('data-phase'), 'live');
      await page.locator('#stop').click();
      await page.waitForFunction(() => !document.querySelector('#start').disabled, undefined, {
        timeout: 15_000,
      });
      const notes = await readFile(path.join(data, 'meetings/meeting 1.txt'), 'utf8');
      for (const question of questions) assert.ok(notes.includes(question), question);
      assert.ok(notes.includes('def best(nums):'));
      // Nothing of the interview stays on screen: it says how it went, and offers its summary.
      assert.match(await page.locator('#ready-title').textContent(), /^\d+ answers in /);
      assert.equal(await page.locator('#answer').textContent(), '');
      // The summary of the meeting is written from what was heard and saved beside it.
      await page.locator('#summary').click();
      await page.locator('#summary-saved').filter({ hasText: 'meeting 1 summary.txt' }).waitFor();
      await answered('An interview about reliable software.');
      await settled();
      await shot('smoke-summary');
      await page.locator('#summary-close').click();
      await page.locator('#start').waitFor({ state: 'visible' });
      // The call may go on after the interview: only its own pages bring ACED back into the lists.
      assert.equal(await listed(), false);
      await page.locator('#manage-open').click();
      await until(listed);
      await page.locator('#manage-close').click();
      await page.locator('#start').waitFor({ state: 'visible' });
      report.listed = 'in setup and in its own pages, not in an interview';
      const summary = await readFile(path.join(data, 'meetings/meeting 1 summary.txt'), 'utf8');
      assert.match(summary, /^Aced — summary of meeting 1\n[\s\S]*IN SHORT\n• An interview/);
      const reviewed = [...main.chats(), ...backup.chats()].find((chat) =>
        /reviewing a job interview/.test(chat.body.messages[0].content),
      );
      assert.match(
        reviewed.body.messages[1].content,
        /Them: How do you design reliable software\?/,
      );
      assert.doesNotMatch(reviewed.body.messages[1].content, /says keep parts/);
      const log = await readFile(path.join(data, 'diagnostics.log'), 'utf8');
      for (const secret of [FIXTURE, 'reliable software', 'small and tested', 'scheduling tool'])
        assert.ok(!log.includes(secret), `diagnostics contain: ${secret}`);
      const events = log
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const early = events.filter((event) => event.event === 'early-used');
      assert.ok(early.length >= 1, 'no answer was started early');
      report.interview = {
        soundFrames: frames,
        earlyHeadStartMs: early.map((event) => event.headStartMs),
        firstPaintMs: events
          .filter((event) => event.event === 'question-first-paint')
          .map((event) => event.ms),
        backup: 'answered when the main key failed',
        code: 'area drawn and cleared, screen added, box read alone, solved, checked',
        summary: 'written from what was heard, saved beside the notes',
      };
      // Its page breaks down: ACED brings it back instead of leaving an empty window.
      const inPage = (script) =>
        app.evaluate(
          ({ BrowserWindow }, code) =>
            BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code),
          script,
        );
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer(),
      );
      await until(async () =>
        /page-gone/.test(await readFile(path.join(data, 'diagnostics.log'), 'utf8')),
      );
      await until(() =>
        inPage('!!document.querySelector("#start")?.checkVisibility()').catch(() => false),
      );
      report.crash = 'its page came back by itself';
    }
  }
  assert.deepEqual(errors, []);
  report.pageErrors = errors.length;
  console.log(JSON.stringify(report));
  await writeFile('.local/smoke-evidence.json', JSON.stringify(report, null, 2));
} catch (error) {
  // What the window showed when it went wrong.
  const [page] = app.windows();
  await page?.screenshot({ path: path.join(root, '.local/smoke-failed.png') }).catch(() => {});
  const said = await page
    ?.evaluate(() =>
      [...document.querySelectorAll('.notice, [role="status"], [role="alert"]')]
        .filter((line) => line.checkVisibility() && line.textContent.trim())
        .map((line) => line.textContent.trim().replace(/\s+/g, ' ')),
    )
    .catch(() => []);
  console.error('On the screen (.local/smoke-failed.png):', said);
  throw error;
} finally {
  await app
    .evaluate(async ({ clipboard }, previous) => {
      const current = await clipboard.readText();
      if (!current || current.startsWith('fixture-')) await clipboard.writeText(previous);
    }, previousClipboard)
    .catch(() => {});
  await app.close();
  main.close();
  backup.close();
  for (const socket of sockets.clients) socket.terminate();
  deepgram.close();
}
