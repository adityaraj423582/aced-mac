import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * The server's own rules for keys, models and the day's money, for what works beside it: the owner's
 * dashboard and the tests. What they show or save is then exactly what the server will make of it.
 */
export async function serverRules() {
  const api = new URL('../apps/api/package.json', import.meta.url);
  const { build } = createRequire(api)('esbuild');
  const built = await build({
    stdin: {
      contents: [
        './src/keys/keys',
        './src/keys/hearing',
        './src/answers/models',
        './src/interviews/budget',
        '@aced/core/ai',
      ]
        .map((from) => `export * from '${from}';`)
        .join('\n'),
      resolveDir: fileURLToPath(new URL('./', api)),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
  });
  const code = Buffer.from(built.outputFiles[0].contents).toString('base64');
  return import(`data:text/javascript;base64,${code}`);
}
