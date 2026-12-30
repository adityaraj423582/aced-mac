import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { KEYS_SECRET } from './keys.mjs';
const require = createRequire(import.meta.url);
/** With real payments turned on, as on the server people use. The payment company stays a stand-in. */
const live = process.argv.includes('--live');
const env = {
  ...process.env,
  ACED_FAKE_PROVIDERS: '1',
  ACED_FAKE_PAYMENTS: '1',
  ACED_BILLING_MODE: live ? 'live' : 'test',
  KEYS_SECRET,
  LEASE_SECRET: 'emulator-only-lease-signing-fixture-not-for-live',
  ACED_FIREBASE_WEB_API_KEY: 'demo-key',
  ACED_FIREBASE_AUTH_DOMAIN: 'demo-aced.firebaseapp.com',
  // What is tried on them besides the tests. The owner's dashboard alone goes without the tests.
  ACED_TRIES: ['desktop', 'dashboard'].filter((what) => process.argv.includes(`--${what}`)).join(),
};
const pathKeys = Object.keys(env).filter((key) => key.toLowerCase() === 'path');
const searchPath = pathKeys
  .map((key) => env[key])
  .filter(Boolean)
  .join(path.delimiter);
for (const key of pathKeys) delete env[key];
env.PATH = `${path.dirname(process.execPath)}${path.delimiter}${searchPath}`;
if (process.platform === 'win32' && existsSync('.local/jdk')) {
  const jdk = readdirSync('.local/jdk').find((name) => name.startsWith('jdk-'));
  if (jdk) {
    env.JAVA_HOME = path.resolve('.local/jdk', jdk);
    env.PATH = `${path.join(env.JAVA_HOME, 'bin')};${env.PATH}`;
  }
}
const test = process.argv.includes('--test');
/** This first line is how a later run knows the file as its own and may write it again. */
const mark = '# Made-up values, written by scripts/emulators/start.mjs';
const madeUp = `${mark}
KEYS_SECRET=${KEYS_SECRET}
LEASE_SECRET=emulator-only-lease-signing-fixture-not-for-live
RAZORPAY_KEY_ID=rzp_test_emulator_fixture
RAZORPAY_KEY_SECRET=emulator_razorpay_fixture
RAZORPAY_WEBHOOK_SECRET=emulator_razorpay_webhook_fixture
RAZORPAY_LIVE_KEY_ID=rzp_live_emulator_fixture
RAZORPAY_LIVE_KEY_SECRET=emulator_razorpay_live_fixture
RAZORPAY_LIVE_WEBHOOK_SECRET=emulator_razorpay_live_webhook_fixture
`;
const secretFile = 'apps/api/.secret.local';
const paymentsTest = process.argv.includes('--payments-test') && !test;
if (paymentsTest) env.ACED_FAKE_PAYMENTS = '0';
if (!paymentsTest && existsSync(secretFile) && !readFileSync(secretFile, 'utf8').startsWith(mark))
  throw new Error(
    `${secretFile} was not written by this script. Keep it somewhere else first: a test would replace it.`,
  );
if (!paymentsTest) writeFileSync(secretFile, madeUp, { mode: 0o600 });
else if (!existsSync(secretFile))
  throw new Error('Create apps/api/.secret.local with test-mode billing keys first.');
const args = [
  test ? 'emulators:exec' : 'emulators:start',
  '--project',
  'demo-aced',
  '--only',
  'auth,firestore,functions',
];
if (test) args.push('node scripts/emulators/suite.mjs');
const child = spawn(
  process.execPath,
  [require.resolve('firebase-tools/lib/bin/firebase.js'), ...args],
  { stdio: 'inherit', env, windowsHide: true },
);
child.on('exit', (code) => process.exit(code ?? 1));
