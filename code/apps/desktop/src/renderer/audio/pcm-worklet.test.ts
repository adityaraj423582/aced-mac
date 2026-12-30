import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { expect, test } from 'vitest';

test.each([44100, 48000, 96000])(
  'resampling %i Hz preserves phase across render quanta',
  (rate) => {
    const code = ts.transpileModule(
      readFileSync(new URL('./pcm-worklet.ts', import.meta.url), 'utf8'),
      {
        compilerOptions: { target: ts.ScriptTarget.ES2023 },
      },
    ).outputText;
    const chunks: Int16Array[] = [];
    let Processor!: new () => {
      process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
    };
    runInNewContext(code, {
      sampleRate: rate,
      AudioWorkletProcessor: class {
        port = {
          postMessage: ({ buffer }: { buffer: ArrayBuffer }) => chunks.push(new Int16Array(buffer)),
        };
      },
      registerProcessor: (_name: string, ctor: typeof Processor) => {
        Processor = ctor;
      },
    });
    const processor = new Processor();
    const count = Math.ceil(rate / 5 / 128) * 128;
    const wave = (i: number) => Math.sin((2 * Math.PI * 113 * i) / rate) * 0.7;
    for (let offset = 0; offset < count; offset += 128) {
      const output = new Float32Array(128).fill(1);
      processor.process(
        [[Float32Array.from({ length: 128 }, (_, i) => wave(offset + i))]],
        [[output]],
      );
      expect(output.every((value) => value === 0)).toBe(true);
    }
    expect(chunks).toHaveLength(Math.floor(Math.ceil((count - 1) / (rate / 16000)) / 320));
    const samples = chunks.flatMap((chunk) => Array.from(chunk));
    for (let i = 0; i < samples.length; i++) {
      const at = (i * rate) / 16000;
      const index = Math.floor(at);
      const value = wave(index) + (wave(index + 1) - wave(index)) * (at - index);
      const expected = Math.round(value * (value < 0 ? 32768 : 32767));
      expect(Math.abs(samples[i]! - expected)).toBeLessThanOrEqual(1);
    }
  },
);
