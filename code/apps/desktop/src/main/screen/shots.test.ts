import { describe, expect, test } from 'vitest';
import {
  cropOf,
  encodeJpeg,
  greyOf,
  MAX_SHOTS,
  oneByOne,
  sameScreen,
  selectionFrom,
  sourceFor,
  SMALL_HEIGHT,
  SMALL_WIDTH,
  wantsCurrentScreen,
  type Shot,
} from './shots';

describe('screenshots collected for Code', () => {
  const dots = SMALL_WIDTH * SMALL_HEIGHT;
  const page = new Uint8Array(dots).map((_, i) => (i * 7) % 251);
  const shot = (kind: Shot['kind']): Shot => ({ kind, dataUrl: '', small: page });

  test('the same page is recognised, a scrolled one is not', () => {
    const clock = page.slice();
    for (let i = 0; i < 40; i += 1) clock[i] = 255 - clock[i]!;
    const scrolled = new Uint8Array(dots).map((_, i) => ((i + 900) * 7) % 251);
    expect(sameScreen(page, page.slice())).toBe(true);
    expect(sameScreen(page, clock)).toBe(true);
    expect(sameScreen(page, scrolled)).toBe(false);
    expect(sameScreen(new Uint8Array(0), new Uint8Array(0))).toBe(false);
  });

  test('the screen as it is now belongs to it, unless an area was chosen or there is no room', () => {
    expect(wantsCurrentScreen([])).toBe(true);
    expect(wantsCurrentScreen([shot('screen'), shot('screen')])).toBe(true);
    expect(wantsCurrentScreen([shot('area')])).toBe(false);
    expect(wantsCurrentScreen([shot('screen'), shot('area')])).toBe(false);
    expect(wantsCurrentScreen(Array.from({ length: MAX_SHOTS }, () => shot('screen')))).toBe(false);
    // The Managed service takes three.
    expect(wantsCurrentScreen([shot('screen'), shot('screen'), shot('screen')], 3)).toBe(false);
  });

  test('a box on the display becomes the same box on the finer picture', () => {
    const display = { width: 1920, height: 1080 };
    const picture = { width: 3840, height: 2160 };
    expect(cropOf({ x: 100, y: 50, width: 400, height: 200 }, display, picture)).toEqual({
      x: 200,
      y: 100,
      width: 800,
      height: 400,
    });
    // Dragged past the edge.
    expect(cropOf({ x: 1800, y: -20, width: 500, height: 100 }, display, picture)).toEqual({
      x: 3600,
      y: 0,
      width: 240,
      height: 160,
    });
    expect(cropOf({ x: 10, y: 10, width: 3, height: 200 }, display, picture)).toBeNull();
    expect(cropOf({ x: 5000, y: 10, width: 300, height: 200 }, display, picture)).toBeNull();
    // A display whose picture is not an exact multiple never reaches outside it.
    const odd = cropOf(
      { x: 0, y: 0, width: 1367, height: 769 },
      { width: 1367, height: 769 },
      { width: 2050, height: 1153 },
    )!;
    expect(odd.x + odd.width).toBeLessThanOrEqual(2050);
    expect(odd.y + odd.height).toBeLessThanOrEqual(1153);
  });

  test('pixels become grey levels', () => {
    expect([...greyOf(new Uint8Array([0, 0, 0, 255, 30, 60, 90, 255]))]).toEqual([0, 60]);
  });

  test('a box from the selection page is checked before it is used', () => {
    expect(selectionFrom({ x: 1, y: 2, width: 30, height: 40 })).toEqual({
      x: 1,
      y: 2,
      width: 30,
      height: 40,
    });
    for (const bad of [
      null,
      'box',
      { x: 1, y: 2, width: 3 },
      { x: 1, y: 2, width: NaN, height: 4 },
    ])
      expect(selectionFrom(bad)).toBeNull();
  });

  test('the screen of the display asked for, also when Windows does not name it', () => {
    const named = [{ display_id: '7' }, { display_id: '9' }];
    expect(sourceFor(named, 9, [7, 9])).toBe(named[1]);
    expect(sourceFor(named, 8, [7, 8])).toBeUndefined();
    const unnamed = [{ display_id: '' }, { display_id: '' }];
    expect(sourceFor(unnamed, 9, [7, 9])).toBe(unnamed[1]);
    expect(sourceFor(unnamed, 9, [7, 8, 9])).toBeUndefined();
    expect(sourceFor([{ display_id: '' }], 5, [5])).toEqual({ display_id: '' });
    // Unplugged in the moment the picture was taken: the other display is not shown instead.
    expect(sourceFor([{ display_id: '' }], 9, [5])).toBeUndefined();
    expect(sourceFor([], 5, [5])).toBeUndefined();
  });

  test('captures wait for each other, and one that fails does not hold up the next', async () => {
    const inTurn = oneByOne();
    const done: string[] = [];
    const work = (name: string, ms: number, fails = false) =>
      inTurn(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        done.push(name);
        if (fails) throw new Error('no picture');
        return name;
      });
    const all = await Promise.allSettled([work('box', 20), work('lost', 5, true), work('code', 0)]);
    expect(done).toEqual(['box', 'lost', 'code']);
    expect(all.map((one) => one.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });
});

describe('the picture that is sent', () => {
  /** A screen that is so many bytes at a width and quality, and what was tried on it. */
  function screen(bytes: (width: number, quality: number) => number) {
    const tried: string[] = [];
    const make = (width: number): Parameters<typeof encodeJpeg>[0] => ({
      toJPEG: (quality) => {
        tried.push(`${width} at ${quality}`);
        return Buffer.alloc(bytes(width, quality), 1);
      },
      getSize: () => ({ width }),
      resize: ({ width: smaller }) => make(smaller),
    });
    return { tried, image: make(2400) };
  }
  test('a normal screen keeps its full quality', () => {
    const { image } = screen((_width, quality) => quality * 1000);
    const url = encodeJpeg(image);
    expect(url).toBe(`data:image/jpeg;base64,${Buffer.alloc(88_000, 1).toString('base64')}`);
  });
  test('a detailed one is made smaller until it fits what the service accepts', () => {
    const { image, tried } = screen((width, quality) => width * quality * 14);
    const url = encodeJpeg(image);
    expect(url.length).toBeLessThanOrEqual(1_950_000);
    expect(tried).toEqual(['2400 at 88', '2400 at 75', '2400 at 60', '1800 at 70', '1400 at 70']);
  });
  test('the few characters in front of the picture count as well', () => {
    // 1,462,500 bytes are exactly 1,950,000 characters, without them.
    const { image, tried } = screen((_width, quality) => (quality === 88 ? 1_462_500 : 900_000));
    expect(encodeJpeg(image).length).toBeLessThanOrEqual(1_950_000);
    expect(tried).toEqual(['2400 at 88', '2400 at 75']);
  });
  test('one that cannot fit is refused with advice', () => {
    expect(() => encodeJpeg(screen(() => 5_000_000).image)).toThrow('Zoom in');
  });
});
