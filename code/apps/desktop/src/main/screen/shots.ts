/**
 * The screenshots waiting to be solved together: a long question does not fit on one screen. The
 * user adds the screen, or a box drawn on it, as many times as the question needs, then presses
 * Code. No Electron here, so that all of it can be tested.
 */

/** One picture of the screen, or of a part of it. */
export interface Shot {
  dataUrl: string;
  kind: 'screen' | 'area';
  /** A small grey copy, to tell whether the screen has changed since. */
  small: Uint8Array;
}

/** More than this is slow to read and no longer one question. */
export const MAX_SHOTS = 5;
export const SMALL_WIDTH = 160;
export const SMALL_HEIGHT = 90;
/** A grey level that differs by this much is a different dot, not compression noise. */
const DOT_DIFFERS = 12;
/** Share of dots that must differ: a cursor or the clock is far less, a scrolled page far more. */
const SCREEN_DIFFERS = 0.006;

/**
 * Runs what it is given one after the other. Two captures at once get in each other's way, and Code
 * has to wait for a box that is just being cut out.
 */
export function oneByOne() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work);
    last = next.catch(() => {});
    return next;
  };
}

/** What a picture has to be able to do to be sent. */
interface Picture {
  toJPEG(quality: number): Buffer;
  getSize(): { width: number };
  resize(options: { width: number; quality: 'best' }): Picture;
}
/** What the Managed service accepts for all pictures of a request, with a little to spare. */
const MAX_CHARS = 1_950_000;

/** JPEG as small as it has to be: a busy 4K screen at high quality is too big to send. */
export function encodeJpeg(image: Picture, limit = MAX_CHARS): string {
  const sent = (picture: Picture, quality: number) =>
    `data:image/jpeg;base64,${picture.toJPEG(quality).toString('base64')}`;
  for (const quality of [88, 75, 60]) {
    const url = sent(image, quality);
    if (url.length <= limit) return url;
  }
  for (const width of [1800, 1400]) {
    const smaller = image.resize({
      width: Math.min(width, image.getSize().width),
      quality: 'best',
    });
    const url = sent(smaller, 70);
    if (url.length <= limit) return url;
  }
  throw new Error('That screen is too detailed to read. Zoom in on the question and try again.');
}

/** A small picture's 4-byte pixels as grey levels. */
export function greyOf(bitmap: Uint8Array): Uint8Array {
  const grey = new Uint8Array(Math.floor(bitmap.length / 4));
  for (let i = 0; i < grey.length; i += 1)
    grey[i] = Math.round((bitmap[i * 4]! + bitmap[i * 4 + 1]! + bitmap[i * 4 + 2]!) / 3);
  return grey;
}

export function sameScreen(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length === 0 || a.length !== b.length) return false;
  let differ = 0;
  for (let i = 0; i < a.length; i += 1) if (Math.abs(a[i]! - b[i]!) >= DOT_DIFFERS) differ += 1;
  return differ / a.length < SCREEN_DIFFERS;
}

/**
 * Whether Code should also photograph the screen as it is now. With nothing waiting it is the
 * question. After adding screens, the last part is usually still on screen, not yet added. A chosen
 * area means exactly that area and nothing else.
 */
export function wantsCurrentScreen(shots: Shot[], max = MAX_SHOTS): boolean {
  return shots.length < max && shots.every((shot) => shot.kind === 'screen');
}

/** The part of a picture that a selection on the display stands for. Null when it is too small. */
export function cropOf(
  selection: { x: number; y: number; width: number; height: number },
  display: { width: number; height: number },
  picture: { width: number; height: number },
): { x: number; y: number; width: number; height: number } | null {
  const left = Math.max(0, Math.min(selection.x, display.width));
  const top = Math.max(0, Math.min(selection.y, display.height));
  const right = Math.max(left, Math.min(selection.x + selection.width, display.width));
  const bottom = Math.max(top, Math.min(selection.y + selection.height, display.height));
  if (right - left < 12 || bottom - top < 12) return null;
  const scaleX = picture.width / display.width;
  const scaleY = picture.height / display.height;
  const x = Math.floor(left * scaleX);
  const y = Math.floor(top * scaleY);
  return {
    x,
    y,
    width: Math.min(picture.width - x, Math.ceil((right - left) * scaleX)),
    height: Math.min(picture.height - y, Math.ceil((bottom - top) * scaleY)),
  };
}

/** A box drawn in the selection window, checked: it comes from a page. */
export function selectionFrom(
  value: unknown,
): { x: number; y: number; width: number; height: number } | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const numbers = [x, y, width, height];
  if (!numbers.every((n): n is number => typeof n === 'number' && Number.isFinite(n))) return null;
  return { x: numbers[0]!, y: numbers[1]!, width: numbers[2]!, height: numbers[3]! };
}

/**
 * Which captured screen is the display asked for. Windows does not always say (over Remote Desktop
 * every screen comes without its display's id): then the only screen is it, or, when there are as
 * many screens as displays, the one in the same place in the list. Otherwise none is guessed.
 */
export function sourceFor<T extends { display_id: string }>(
  sources: T[],
  displayId: number,
  displayIds: number[],
): T | undefined {
  const named = sources.find((source) => source.display_id === String(displayId));
  if (named || sources.some((source) => source.display_id)) return named;
  if (sources.length === 1) return displayIds.includes(displayId) ? sources[0] : undefined;
  return sources.length === displayIds.length ? sources[displayIds.indexOf(displayId)] : undefined;
}
