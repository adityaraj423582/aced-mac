// Checks the packaged app: what is in it, that it is locked down, and that the packaged code works.
import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const release = path.resolve(process.env.ACED_PACKAGE_OUTPUT_DIR || 'apps/desktop/release');
const require = createRequire(path.resolve('apps/desktop/package.json'));
const builder = createRequire(require.resolve('electron-builder'));
const appBuilder = createRequire(builder.resolve('app-builder-lib'));
const asar = appBuilder('@electron/asar');
const { getCurrentFuseWire, FuseV1Options } = appBuilder('@electron/fuses');
/** How a fuse is written into the executable: the characters 0 and 1. */
const DISABLED = 48;
const ENABLED = 49;

const mac = process.platform === 'darwin';
const folder = mac
  ? ['mac-arm64', 'mac'].map((name) => path.join(release, name)).find(existsSync)
  : path.join(release, 'win-unpacked');
assert.ok(folder && existsSync(folder), 'Run pnpm package first.');
const executable = mac
  ? path.join(folder, 'Aced.app/Contents/MacOS/Aced')
  : path.join(folder, 'Aced.exe');
const resources = mac
  ? path.join(folder, 'Aced.app/Contents/Resources')
  : path.join(folder, 'resources');
const archive = path.join(resources, 'app.asar');

// --- Only the bundles, and nothing that should not leave this computer ---------------------
const files = asar.listPackage(archive).map((file) => file.replaceAll('\\', '/'));
for (const file of [
  '/dist/main.cjs',
  '/dist/preload.cjs',
  '/dist/renderer/renderer.js',
  '/dist/renderer/pcm-worklet.js',
  '/dist/renderer/index.html',
  '/dist/renderer/styles/glass.css',
  '/dist/renderer/fonts/geist.woff2',
  '/dist/renderer/media/interview.mp4',
  '/dist/reader-preload.cjs',
  '/dist/reader/reader.html',
  '/dist/reader/reader.js',
  '/dist/reader/harfbuzz.wasm',
  '/dist/reader/licenses.txt',
  '/dist/signed-in.html',
  '/package.json',
])
  assert.ok(files.includes(file), `${file} is missing`);
const unexpected = files.filter(
  (file) => !file.startsWith('/dist') && file !== '/package.json' && file !== '/dist',
);
assert.deepEqual(unexpected, []);
const main = asar.extractFile(archive, path.join('dist', 'main.cjs')).toString();
const firebaseWebKey = process.env.ACED_BUILD_FIREBASE_API_KEY;
const apiBase = process.env.ACED_BUILD_API_BASE;
if (apiBase) {
  assert.ok(
    firebaseWebKey && /^AIza[A-Za-z0-9_-]{35}$/.test(firebaseWebKey),
    'Expected a Firebase Web API key',
  );
  assert.ok(main.includes(firebaseWebKey), 'The configured public Firebase Web API key is absent');
  assert.ok(main.includes(apiBase), 'The configured API endpoint is absent');
}
const secretPatterns = [
  /gsk_[A-Za-z0-9]{20}/,
  /sk-ant-[A-Za-z0-9]{10}/,
  /AIza[A-Za-z0-9_-]{35}/,
  /rzp_(?:live|test)_[A-Za-z0-9]{12,}/,
];
for (const name of ['/dist/main.cjs', '/dist/preload.cjs', '/dist/renderer/renderer.js']) {
  const source = asar.extractFile(archive, path.normalize(name.slice(1))).toString();
  const withoutFirebaseWebKey = apiBase ? source.replaceAll(firebaseWebKey, '') : source;
  for (const secret of secretPatterns)
    assert.ok(!secret.test(withoutFirebaseWebKey), 'Unexpected credential pattern in ' + name);
}
const { version } = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'));
const packaged = JSON.parse(asar.extractFile(archive, 'package.json').toString());
assert.equal(packaged.version, version);

// --- Locked down -----------------------------------------------------------------------------
const fuses = await getCurrentFuseWire(executable);
const off = (option) => assert.equal(fuses[option], DISABLED, FuseV1Options[option]);
const on = (option) => assert.equal(fuses[option], ENABLED, FuseV1Options[option]);
off(FuseV1Options.RunAsNode);
off(FuseV1Options.EnableNodeOptionsEnvironmentVariable);
off(FuseV1Options.EnableNodeCliInspectArguments);
on(FuseV1Options.OnlyLoadAppFromAsar);
on(FuseV1Options.EnableEmbeddedAsarIntegrityValidation);
const feed = existsSync(path.join(resources, 'app-update.yml'));

// --- The packaged code, driven like the development copy ----------------------------------------
const run = spawnSync(process.execPath, ['scripts/checks/smoke.mjs'], {
  env: {
    ...process.env,
    SMOKE_APP: archive,
    SMOKE_MANAGED_CONFIGURED: apiBase ? '1' : '0',
  },
  encoding: 'utf8',
});
assert.equal(run.status, 0, run.stderr);
const result = JSON.parse(run.stdout.trim().split('\n').at(-1));
const installer = path.join(release, 'Aced-Setup.exe');
console.log(
  JSON.stringify({
    status: 'passed',
    version,
    files: files.length,
    fuses: 'locked',
    updateFeed: feed,
    // With a sign-in and the plans. A build for everybody has to have them.
    managed: Boolean(apiBase),
    installerMB:
      !mac && existsSync(installer) ? Math.round(statSync(installer).size / 1_048_576) : undefined,
    interview: result.interview ?? 'not run here',
  }),
);
