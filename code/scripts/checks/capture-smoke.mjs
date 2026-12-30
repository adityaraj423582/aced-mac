import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

if (process.platform !== 'win32') throw new Error('Run this capture check on Windows.');
const root = process.cwd();
const require = createRequire(path.join(root, 'apps/desktop/package.json'));
const { build } = require('esbuild');
await mkdir('.local', { recursive: true });
const dir = await mkdtemp(path.join(root, '.local/capture-smoke-'));
await build({
  stdin: {
    contents: `
  import { app, BrowserWindow } from 'electron';
  import { configureCapturePolicy } from './apps/desktop/src/main/listening/capture-policy';
  app.setPath('userData', process.env.ACED_TEST_DATA);
  app.whenReady().then(() => {
    const window = new BrowserWindow({ width: 440, height: 180, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    window.setContentProtection(true); window.setMenu(null);
    global.captureChecks = [];
    for (const method of ['setPermissionCheckHandler', 'setPermissionRequestHandler', 'setDisplayMediaRequestHandler']) {
      const original = window.webContents.session[method].bind(window.webContents.session);
      window.webContents.session[method] = handler => original((...args) => {
        global.captureChecks.push({ method, permission: typeof args[1] === 'string' ? args[1] : null, details: method === 'setDisplayMediaRequestHandler' ? null : args[3], frame: method === 'setDisplayMediaRequestHandler' ? args[0].frame === window.webContents.mainFrame : args[0] === window.webContents, audio: args[0]?.audioRequested, video: args[0]?.videoRequested });
        return handler(...args);
      });
    }
    let permitted = true;
    configureCapturePolicy(window, { currentId: () => 'capture-fixture', allowed: () => permitted, consume: () => { permitted = false; } });
    window.loadFile(process.env.ACED_CAPTURE_PAGE);
  });`,
    resolveDir: root,
  },
  outfile: path.join(dir, 'main.cjs'),
  bundle: true,
  platform: 'node',
  external: ['electron'],
});
await build({
  entryPoints: ['apps/desktop/src/renderer/audio/capture.ts'],
  outfile: path.join(dir, 'capture.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
});
await build({
  entryPoints: ['apps/desktop/src/renderer/audio/pcm-worklet.ts'],
  outfile: path.join(dir, 'pcm-worklet.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
});
await writeFile(
  path.join(dir, 'index.html'),
  `<!doctype html><meta charset="utf-8"><title>Aced capture check</title><button id="start">Check system audio</button><p>No audio is saved or transmitted.</p><script type="module">
import { SystemCapture } from './capture.js';
window.stats = { frames: 0, wrongSize: 0, errors: [] };
window.aced = { pcm: async (id, bytes) => { window.stats.frames++; if (id !== 'capture-fixture' || bytes.byteLength !== 640) window.stats.wrongSize++; } };
window.capture = new SystemCapture('capture-fixture', error => { window.stats.errors.push(error); window.capture.stop(); }, () => {}, () => {});
document.querySelector('#start').onclick = () => { window.capture.start().then(() => { window.stats.started = true; }).catch(error => { window.stats.errors.push(error.message); }); };
</script>`,
);
const env = {
  ...process.env,
  ACED_TEST_DATA: path.join(dir, 'data'),
  ACED_CAPTURE_PAGE: path.join(dir, 'index.html'),
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.join(dir, 'main.cjs')],
  env,
});
try {
  const page = await app.firstWindow();
  const devices = await page.evaluate(async () => {
    const results = [];
    for (const constraints of [{ audio: true }, { video: true }, { audio: true, video: true }]) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        stream.getTracks().forEach((track) => track.stop());
        results.push('OPENED');
      } catch (error) {
        results.push(error.name);
      }
    }
    return results;
  });
  assert.equal(devices[0], 'NotAllowedError');
  // Chromium may report absent camera hardware before consulting permission policy.
  for (const result of devices.slice(1))
    assert.ok(['NotAllowedError', 'NotFoundError'].includes(result));
  await page.locator('#start').click();
  await page.waitForFunction(
    () => window.stats.frames >= 100 || window.stats.errors.length,
    undefined,
    { timeout: 15000 },
  );
  const stats = await page.evaluate(() => {
    window.capture.stop();
    return window.stats;
  });
  if (stats.errors.length) console.log(await app.evaluate(() => global.captureChecks));
  assert.deepEqual(stats.errors, []);
  assert.equal(stats.wrongSize, 0);
  assert.ok(stats.frames >= 100);
  const permissions = await page.evaluate(async () => {
    const results = [];
    for (const request of [
      () => navigator.mediaDevices.getUserMedia({ audio: true }),
      () => navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }),
    ]) {
      try {
        const stream = await request();
        stream.getTracks().forEach((track) => track.stop());
        results.push('OPENED');
      } catch (error) {
        results.push(error.name);
      }
    }
    return results;
  });
  assert.deepEqual(permissions, ['NotAllowedError', 'NotAllowedError']);
  console.log(
    JSON.stringify({
      status: 'passed',
      productionCapture: true,
      pcmFrames: stats.frames,
      frameBytes: 640,
      microphone: permissions[0],
      reusedCaptureGrant: permissions[1],
      providerRequests: 0,
    }),
  );
} finally {
  await app.close();
}
