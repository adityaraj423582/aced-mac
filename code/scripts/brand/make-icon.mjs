// Draws the icons of the app and of the owner's dashboard from the drawings in logo.mjs. Run after
// changing them; the pictures are committed. The app's uses the whole canvas: macOS expects the
// margin around the tile. The dashboard's is for Windows alone, so it holds the sizes Windows shows.
import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dashboardIcon, icon } from './logo.mjs';

const SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const sized = (svg, size) =>
  svg
    .replace(/ width="\d+" height="\d+"/, '')
    .replace('<svg', `<svg width="${size}" height="${size}"`);

/** An .ico: how many pictures, then where each one is, then the pictures themselves. */
function ico(pictures) {
  const head = Buffer.alloc(6 + 16 * pictures.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pictures.length, 4);
  let at = head.length;
  pictures.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    // 256 does not fit into one byte. Nought stands for it.
    head.writeUInt8(size % 256, entry);
    head.writeUInt8(size % 256, entry + 1);
    head.writeUInt16LE(1, entry + 4);
    head.writeUInt16LE(32, entry + 6);
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pictures.map(({ png }) => png)]);
}

const require = createRequire(path.resolve('apps/desktop/package.json'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const html = `data:text/html,<style>*{margin:0;background:transparent}</style>`;
const app = await electron.launch({
  executablePath: require('electron'),
  args: [path.resolve('scripts/brand/icon-window.cjs'), html],
  env,
});
try {
  const page = await app.firstWindow();
  const draw = async (svg, size) => {
    const base64 = await page.evaluate(
      async ({ source, size }) => {
        const image = new Image();
        image.src = `data:image/svg+xml;base64,${btoa(source)}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        canvas.getContext('2d').drawImage(image, 0, 0, size, size);
        return canvas.toDataURL('image/png').split(',')[1];
      },
      { source: sized(svg, size), size },
    );
    return Buffer.from(base64, 'base64');
  };
  await mkdir('apps/desktop/build', { recursive: true });
  await writeFile('apps/desktop/build/icon.png', await draw(icon('whole'), 1024));
  const pictures = [];
  for (const size of SIZES)
    pictures.push({ size, png: await draw(dashboardIcon(size <= 24), size) });
  await writeFile('apps/dashboard/icon.ico', ico(pictures));
} finally {
  await app.close();
}
