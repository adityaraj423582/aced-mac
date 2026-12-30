// Bundles everything, so that a packaged app carries no node_modules.
import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { signedInPage } from '../../../scripts/brand/browser-page.mjs';
import { LOCKUP, NAME, SYMBOL, icon } from '../../../scripts/brand/logo.mjs';
import { APPLE, LETTER, WAYS, ALL_WAYS, wayButton } from '../../../scripts/brand/marks.mjs';

// What an installed copy connects to. Empty means BYOK only: no account, no service.
const apiBase = process.env.ACED_BUILD_API_BASE ?? '';
const firebaseApiKey = process.env.ACED_BUILD_FIREBASE_API_KEY ?? '';
if (apiBase) {
  const url = new URL(apiBase);
  if (url.protocol !== 'https:' || ['localhost', '127.0.0.1'].includes(url.hostname))
    throw new Error('ACED_BUILD_API_BASE must be a public https:// address.');
  if (!firebaseApiKey) throw new Error('ACED_BUILD_FIREBASE_API_KEY is needed with it.');
} else if (process.env.ACED_RELEASE_REPO || process.env.ACED_REQUIRE_SIGNING) {
  throw new Error('This build is for everybody: without ACED_BUILD_API_BASE nobody can sign in.');
}

const node = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  // "ws" looks for these native helpers inside a try/catch and works without them.
  external: ['electron', 'bufferutil', 'utf-8-validate'],
};
await build({
  ...node,
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.cjs',
  define: { ACED_BUILD: JSON.stringify({ apiBase, firebaseApiKey }) },
});
await build({ ...node, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.cjs' });
await build({ ...node, entryPoints: ['src/area-preload.ts'], outfile: 'dist/area-preload.cjs' });
await build({
  ...node,
  entryPoints: ['src/reader-preload.ts'],
  outfile: 'dist/reader-preload.cjs',
});
const browser = { bundle: true, platform: 'browser', format: 'esm', target: 'chrome144' };
for (const [entry, outfile] of [
  ['src/renderer/renderer.ts', 'dist/renderer/renderer.js'],
  ['src/renderer/audio/pcm-worklet.ts', 'dist/renderer/pcm-worklet.js'],
  ['src/renderer/area/area.ts', 'dist/renderer/area.js'],
])
  await build({ ...browser, entryPoints: [entry], outfile });
// The page that draws a resume (src/main/resume/resume-reader.ts): what reads PDF and Word files, each part
// loaded only when it is needed, with the fonts and tables that a file may leave out.
await rm('dist/reader', { recursive: true, force: true });
const { metafile: reader } = await build({
  ...browser,
  entryPoints: ['src/reader/reader.ts'],
  outdir: 'dist/reader',
  splitting: true,
  minify: true,
  metafile: true,
});
for (const file of ['reader.html', 'reader.css'])
  await cp(`src/reader/${file}`, `dist/reader/${file}`);
const word = 'node_modules/@docx-editor.dev/core/dist';
for (const file of ['editor.css', 'harfbuzz.wasm'])
  await cp(`${word}/${file}`, `dist/reader/${file}`);
for (const folder of ['cmaps', 'iccs', 'standard_fonts', 'wasm'])
  await cp(`node_modules/pdfjs-dist/${folder}`, `dist/reader/pdf/${folder}`, {
    recursive: true,
    // Not needed: a stand-in for browsers without WebAssembly, and what runs a PDF's own scripts.
    filter: (file) => !/nowasm_fallback|quickjs-eval/.test(file),
  });
// The licences of all it is made of. Those of the fonts lie beside the fonts.
const libraries = Object.keys(reader.inputs).map(
  (file) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0],
);
const licenses = [...new Set(libraries)].filter(Boolean).map(async (folder) => {
  const about = JSON.parse(await readFile(`${folder}/package.json`, 'utf8'));
  const beside = (await readdir(folder)).filter(
    (file) => /^(licen[cs]e|notice|copying|third.party)/i.test(file) && file !== 'licenses',
  );
  const inside = await readdir(`${folder}/licenses`).catch(() => []);
  const texts = [...beside, ...inside.map((file) => `licenses/${file}`)].map((file) =>
    readFile(`${folder}/${file}`, 'utf8'),
  );
  return [`${about.name} ${about.version}, ${about.license}`, ...(await Promise.all(texts))].join(
    '\n\n',
  );
});
await writeFile(
  'dist/reader/licenses.txt',
  (await Promise.all(licenses)).sort().join(`\n${'='.repeat(80)}\n\n`),
);
await mkdir('dist/renderer', { recursive: true });
// The symbol and the name are drawn once, in scripts/brand/logo.mjs, for the website and the app.
const drawings = {
  symbol: SYMBOL.path,
  symbolBox: SYMBOL.box,
  name: NAME.path,
  lockupBox: `0 0 ${LOCKUP.width} ${LOCKUP.height}`,
  ways: Object.keys(apiBase ? WAYS : ALL_WAYS)
    .map(wayButton)
    .join(''),
  letter: LETTER,
  apple: APPLE.drawing,
  appleBox: APPLE.box,
};
const page = await readFile('src/renderer/index.html', 'utf8');
await writeFile(
  'dist/renderer/index.html',
  page.replace(/\{\{(\w+)\}\}/g, (_match, key) => {
    if (!(key in drawings)) throw new Error(`index.html asks for {{${key}}}, which nothing fills.`);
    return drawings[key];
  }),
);
await writeFile('dist/renderer/icon.svg', icon());
// The sign that stands for ACED in the taskbar (src/main/window/listing.ts).
await cp('build/icon.png', 'dist/icon.png');
// What the browser shows once it has handed the sign-in to the app.
await writeFile('dist/signed-in.html', await signedInPage());
for (const file of ['area.html', 'area.css'])
  await cp(`src/renderer/area/${file}`, `dist/renderer/${file}`);
// The website's fonts, and the pictures and films of the welcome: carried in the app, never fetched.
for (const folder of ['fonts', 'styles', 'media']) {
  await rm(`dist/renderer/${folder}`, { recursive: true, force: true });
  await cp(`src/renderer/${folder}`, `dist/renderer/${folder}`, { recursive: true });
}
