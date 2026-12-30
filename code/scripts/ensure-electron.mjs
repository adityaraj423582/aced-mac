import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'apps/desktop/package.json'));
const directory = path.dirname(require.resolve('electron'));
function healthy() {
  const marker = path.join(directory, 'path.txt');
  return (
    existsSync(marker) &&
    existsSync(path.join(directory, 'dist', readFileSync(marker, 'utf8').trim()))
  );
}
if (!healthy()) {
  const result = spawnSync(process.execPath, [path.join(directory, 'install.js')], {
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.status !== 0 || !healthy())
    throw new Error('Electron runtime installation failed. Retry pnpm repair:electron.');
}
console.log('Electron runtime verified.');
