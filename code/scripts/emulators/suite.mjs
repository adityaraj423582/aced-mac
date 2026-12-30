import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fakeProviders } from './fake-providers.mjs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const env = {
  ...process.env,
  GCLOUD_PROJECT: 'demo-aced',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8788',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
};
const run = (...args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit', env, windowsHide: true });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
const tests = () =>
  run(
    path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs'),
    'run',
    '--config',
    'apps/api/vitest.emulator.config.ts',
    // The other tests pay with test keys, which a server with real payments refuses.
    ...(env.ACED_BILLING_MODE === 'live' ? ['-t', 'live checkout'] : []),
  );
const stop = fakeProviders();
const { ACED_TRIES: tries } = env;
/** ACED_TRY_ONLY=1 leaves the server's tests out, when only the app has changed since they passed. */
const only = tries === 'dashboard' || (tries && env.ACED_TRY_ONLY === '1');
const code =
  (only ? 0 : await tests()) ||
  (tries.includes('desktop') ? await run('scripts/checks/managed-smoke.mjs') : 0) ||
  (tries.includes('dashboard') ? await run('scripts/checks/dashboard-smoke.mjs') : 0);
await stop();
process.exit(code);
