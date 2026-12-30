import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { paidPage, signInPage } from '../../../scripts/brand/browser-page.mjs';
import { ALL_WAYS } from '../../../scripts/brand/marks.mjs';

const absWorkingDir = fileURLToPath(new URL('../', import.meta.url));
await build({
  absWorkingDir,
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['firebase-admin/*', 'firebase-functions/*'],
});
await build({
  absWorkingDir,
  entryPoints: ['src/accounts/browser-auth.ts'],
  outfile: 'dist/auth.js',
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome144',
  minify: true,
});
await writeFile(new URL('../dist/signin.html', import.meta.url), await signInPage());
await writeFile(new URL('../dist/signin-local.html', import.meta.url), await signInPage(ALL_WAYS));
await writeFile(new URL('../dist/paid.html', import.meta.url), await paidPage());
