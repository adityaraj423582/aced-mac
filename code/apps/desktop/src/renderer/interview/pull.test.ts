import { describe, expect, it } from 'vitest';
import { common, pulledTo, unseen, wholeStep, windowFor, type Rect } from './pull';

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});
const right = ({ x, width }: Rect) => x + width;
const bottom = ({ y, height }: Rect) => y + height;
/** Whether the first is all inside the second. */
const within = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  right(inner) <= right(outer) &&
  bottom(inner) <= bottom(outer);

// A glass of 560 by 276 on a screen of 1920 by 1080, seen from its own upper left corner.
const glass = rect(0, 0, 560, 276);
const area = rect(-640, -330, 1920, 1040);
const screens = rect(-640, -330, 1920, 1080);
const least = { width: 440, height: 172 };
const now = rect(-320, 0, 880, 276);

describe('pulling an edge of the glass', () => {
  it('moves only the side that is pulled', () => {
    const by = { x: -100, y: -50 };
    expect(pulledTo(glass, 'w', by, area, least)).toEqual(rect(-100, 0, 660, 276));
    expect(pulledTo(glass, 'n', by, area, least)).toEqual(rect(0, -50, 560, 326));
    expect(pulledTo(glass, 'nw', by, area, least)).toEqual(rect(-100, -50, 660, 326));
    expect(pulledTo(glass, 'e', { x: 90, y: 40 }, area, least)).toEqual(rect(0, 0, 650, 276));
    expect(pulledTo(glass, 'se', { x: 90, y: 40 }, area, least)).toEqual(rect(0, 0, 650, 316));
  });
  it('ends where the screen does', () => {
    const far = { x: -5_000, y: -5_000 };
    expect(pulledTo(glass, 'nw', far, area, least)).toEqual(rect(-640, -330, 1200, 606));
    expect(pulledTo(glass, 'se', { x: 5_000, y: 5_000 }, area, least)).toEqual(
      rect(0, 0, 1280, 710),
    );
  });
  it('keeps the least size, with the opposite side where it was', () => {
    const small = pulledTo(glass, 'nw', { x: 900, y: 900 }, area, least);
    expect(small).toEqual(rect(120, 104, 440, 172));
    expect(pulledTo(glass, 'se', { x: -900, y: -900 }, area, least)).toEqual(rect(0, 0, 440, 172));
  });
});

describe('the window around a glass that is pulled', () => {
  it('stands still for the right, the lower and the left edge', () => {
    for (const edge of ['e', 's', 'se', 'w', 'sw'] as const) {
      const next = windowFor(glass, edge, area, 1, now);
      expect([next.x, next.y]).toEqual([now.x, now.y]);
      expect(within(glass, next)).toBe(true);
    }
  });
  it('has all the room to the right and below that a usual screen can draw', () => {
    const next = windowFor(glass, 'se', area, 1, now);
    expect([right(next), bottom(next)]).toEqual([right(area), bottom(area)]);
  });
  it('takes less at once on a very sharp screen, but never none', () => {
    const usual = windowFor(glass, 'se', area, 1, now);
    const sharp = windowFor(glass, 'se', area, 3, now);
    expect(sharp.width * sharp.height).toBeLessThan(usual.width * usual.height);
    expect(right(sharp)).toBeGreaterThanOrEqual(right(glass) + 160);
    expect(bottom(sharp)).toBeGreaterThanOrEqual(bottom(glass) + 160);
  });
  it('moves for the upper edge so far that the wrong drawing is on no screen', () => {
    const away = unseen(glass, screens);
    const next = windowFor(glass, 'n', area, 1, now, { left: false, top: true, away });
    const by = { x: next.x - now.x, y: next.y - now.y };
    // Drawn for the place before, and seen once the window has moved; and the other way round.
    const seen = (at: Rect) => {
      const both = common(at, screens);
      return both.width > 0 && both.height > 0;
    };
    expect(seen({ ...glass, x: glass.x + by.x, y: glass.y + by.y })).toBe(false);
    expect(seen({ ...glass, x: glass.x - by.x, y: glass.y - by.y })).toBe(false);
    expect(within({ ...glass, y: area.y, height: bottom(glass) - area.y }, next)).toBe(true);
  });
  it('never reaches out to a side that is closed', () => {
    const { x, y } = unseen(glass, screens);
    const up = { left: true, top: false, away: { x: Infinity, y } };
    const aside = { left: true, top: false, away: { x, y: Infinity } };
    expect(windowFor(glass, 'w', area, 1, now, up)).toMatchObject({ x: area.x });
    expect(windowFor(glass, 'w', area, 1, now, up).y).toBeLessThanOrEqual(-y);
    expect(windowFor(glass, 'w', area, 1, now, aside)).toMatchObject({ y: 0 });
    expect(windowFor(glass, 'w', area, 1, now, aside).x).toBeLessThanOrEqual(now.x - x);
  });
  it('stands on whole pixels of the screen', () => {
    expect([1, 1.25, 1.5, 1.75, 2].map(wholeStep)).toEqual([1, 4, 2, 4, 1]);
    const away = unseen(glass, screens);
    const odd = windowFor(glass, 'nw', area, 1.25, now, { left: true, top: true, away });
    expect([odd.x % 4, odd.y % 4].map(Math.abs)).toEqual([0, 0]);
  });
});
