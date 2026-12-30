import { desktopCapturer, screen } from 'electron';
import type { BrowserWindow, Display, NativeImage } from 'electron';
import { sourceFor } from './shots';

/**
 * Cap on the picture's longest side. At 1100px ordinary 14px editor text was misread; at 1600px
 * and up it is read nearly word for word.
 */
export const MAX_EDGE = 2400;
/** A box drawn on the screen is cut out of a sharper picture, so that small text stays readable. */
export const MAX_AREA_EDGE = 5120;
/** A part of a big display can still be bigger than is worth sending. */
export function fitted(image: NativeImage): NativeImage {
  const { width, height } = image.getSize();
  const scale = MAX_EDGE / Math.max(width, height);
  return scale >= 1
    ? image
    : image.resize({ width: Math.max(1, Math.round(width * scale)), quality: 'best' });
}

/** The chosen display, or the one the mouse pointer is on. */
export function displayFor(displayId: string): Display {
  // The mouse's display, not always the primary one: with a second monitor the question is
  // wherever the user is working.
  const display = displayId
    ? screen.getAllDisplays().find((item) => String(item.id) === displayId)
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (!display) throw new Error('That display is no longer connected. Choose another.');
  return display;
}

/** A picture of one display, at most `maxEdge` on its longest side. */
export async function capturePicture(
  window: BrowserWindow,
  display: Display,
  maxEdge = MAX_EDGE,
): Promise<NativeImage> {
  const width = Math.round(display.size.width * display.scaleFactor);
  const height = Math.round(display.size.height * display.scaleFactor);
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  // Windows leaves the protected window out of the picture by itself. Newer macOS does not, so
  // there it steps aside for the moment the picture is taken.
  const stepAside = process.platform === 'darwin' && window.isVisible();
  if (stepAside) {
    window.setOpacity(0);
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  const sources = await desktopCapturer
    .getSources({
      types: ['screen'],
      thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) },
      fetchWindowIcons: false,
    })
    .finally(() => {
      if (stepAside) window.setOpacity(1);
    });
  const source = sourceFor(
    sources,
    display.id,
    screen.getAllDisplays().map((item) => item.id),
  );
  if (!source || source.thumbnail.isEmpty()) throw new Error('Could not read that display.');
  return source.thumbnail;
}
