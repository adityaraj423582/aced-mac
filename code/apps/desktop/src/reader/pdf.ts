import type { ResumeLook } from '@aced/core';
import { getDocument } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import * as worker from 'pdfjs-dist/build/pdf.worker.mjs';

// This page is already apart from everything: the drawing needs no worker of its own.
Object.assign(globalThis, { pdfjsWorker: worker });

/** Fine enough to be read enlarged, on the sharpest screens too. */
const WIDTH = 1700;
/** Enough to see whether there is anything on a page. */
const GLANCE = 240;
/** One endless page, as some resume makers print them, still has to fit into a picture. */
const MOST_PIXELS = 9_000_000;
/** Kept without loss up to here. A page that is all photograph is packed more tightly. */
const MOST_BYTES = 1_200_000;

const folder = (name: string) => new URL(`pdf/${name}/`, location.href).href;

const pack = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The page could not be kept.'))),
      'image/webp',
      quality,
    ),
  );

/** Whether nothing at all is on the page: every point has the colour of the first. */
function blank(canvas: HTMLCanvasElement) {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const points = new Uint32Array(data.buffer);
  return points.every((point) => point === points[0]);
}

async function draw(page: PDFPageProxy, width: number) {
  const size = page.getViewport({ scale: 1 });
  const scale = Math.min(width / size.width, Math.sqrt(MOST_PIXELS / (size.width * size.height)));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  // On a canvas that could be seen through, letters get no coloured edges. Those are made for the
  // points of one screen, and this picture is seen in several sizes.
  const canvasContext = canvas.getContext('2d', { alpha: true })!;
  // As on paper: with what was written into its forms, without the marks of a screen.
  await page.render({
    canvas: null,
    canvasContext,
    viewport,
    intent: 'print',
    background: '#ffffff',
  }).promise;
  page.cleanup();
  return canvas;
}

const hasText = async (page: PDFPageProxy) =>
  (await page.getTextContent()).items.some((item) => 'str' in item && item.str.trim() !== '');

/** The first page of a PDF as a picture, unless it is empty, and how many pages it has. */
export async function lookOf(bytes: Uint8Array): Promise<ResumeLook> {
  const task = getDocument({
    data: bytes,
    // What a PDF may leave out: the fonts every reader has, and the scripts of Asia.
    standardFontDataUrl: folder('standard_fonts'),
    cMapUrl: folder('cmaps'),
    cMapPacked: true,
    wasmUrl: folder('wasm'),
    iccUrl: folder('iccs'),
  });
  const pdf = await task.promise;
  const canvas = await draw(await pdf.getPage(1), WIDTH);
  let packed = await pack(canvas, 1);
  if (packed.size > MOST_BYTES) packed = await pack(canvas, 0.92);
  const image = new Uint8Array(await packed.arrayBuffer());
  let pages = pdf.numPages;
  // Word likes to leave an empty page at the end.
  while (pages > 1 && blank(await draw(await pdf.getPage(pages), GLANCE))) pages--;
  let pictures = 0;
  for (let number = 1; number <= pages; number++) {
    const page = await pdf.getPage(number);
    if (!(await hasText(page)) && !blank(await draw(page, GLANCE))) pictures++;
  }
  await task.destroy();
  return {
    page: blank(canvas) ? null : { width: canvas.width, height: canvas.height, image },
    pages,
    pictures,
  };
}
