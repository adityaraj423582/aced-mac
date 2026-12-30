import type { ResumePage } from '@aced/core';
import { make } from '../shared/dom';

/**
 * A page of a resume, drawn anew for the size it is seen at: a point of the picture for each point
 * of the screen, so that small letters stay sharp. It is as tall as asked for; of a longer page it
 * shows how it begins.
 */
export async function pagePicture(page: ResumePage, width: number, height: number) {
  const canvas = make('canvas');
  canvas.width = Math.round(width * devicePixelRatio);
  canvas.height = Math.round(height * devicePixelRatio);
  canvas.style.width = `${canvas.width / devicePixelRatio}px`;
  canvas.style.height = `${canvas.height / devicePixelRatio}px`;
  // The whole page is made smaller, and what does not fit falls off the canvas. Of a page cut
  // first, Chrome would take single points instead of mixing them.
  const picture = await createImageBitmap(new Blob([page.image as BlobPart]), {
    resizeWidth: canvas.width,
    resizeHeight: Math.max(canvas.height, Math.round((page.height * canvas.width) / page.width)),
    resizeQuality: 'high',
  });
  canvas.getContext('2d', { alpha: false })!.drawImage(picture, 0, 0);
  picture.close();
  return canvas;
}

/** Nothing is drawn anew while a hand is still pulling at the window. */
const RESTS_MS = 70;

/** Tells when the window has another size, or moved to a screen of other sharpness. */
export function whenPixelsChange(changed: () => void) {
  let timer = 0;
  const tell = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(changed, RESTS_MS);
  };
  const watch = () =>
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        watch();
        tell();
      },
      { once: true },
    );
  watch();
  window.addEventListener('resize', tell);
}
