import type { ResumeLook } from '@aced/core';

/**
 * Draws a resume's first page as a picture, just as its own file shows it. This page here is never
 * shown. It has no way to the network, to the app's keys or to the app: it takes one file, may print
 * itself, and hands back the picture (src/main/resume/resume-reader.ts).
 */
export interface Reader {
  file(): Promise<{ kind: 'pdf' | 'docx'; bytes: Uint8Array }>;
  /** This page as a PDF. */
  print(): Promise<Uint8Array>;
  /** How the file looks, or nothing and the kind of problem. */
  done(look: ResumeLook | null, problem?: string): void;
}
declare global {
  interface Window {
    reader: Reader;
  }
}

const { reader } = window;

async function draw() {
  const { kind, bytes } = await reader.file();
  let pdf = bytes;
  if (kind === 'docx') {
    const { layOut } = await import('./word');
    await layOut(bytes);
    pdf = await reader.print();
  }
  const { lookOf } = await import('./pdf');
  return lookOf(pdf);
}

draw().then(
  (look) => reader.done(look),
  (problem) => reader.done(null, problem instanceof Error ? problem.name : 'unknown'),
);
