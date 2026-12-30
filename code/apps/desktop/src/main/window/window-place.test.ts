import { expect, test } from 'vitest';
import { atSpot, inside, placeFrom, ROOM, WIDTH } from './window-place';

const laptop = { x: 0, y: 0, width: 1366, height: 728 };
const desk = { x: 0, y: 0, width: 1920, height: 1040 };
const second = { x: 1920, y: 0, width: 2560, height: 1400 };

test('the first time, it opens at the lower right with room for code below its upper edge', () => {
  const place = placeFrom(null, [desk], desk);
  expect(place).toEqual({
    x: 1340,
    y: 420,
    width: WIDTH.usual,
    room: ROOM.usual,
    long: ROOM.long,
  });
  expect(place.y + place.long).toBeLessThan(desk.height);
  // A small screen gives code less of itself, but never less than a spoken answer gets.
  const small = placeFrom(null, [laptop], laptop);
  expect(small).toMatchObject({ y: 228, room: ROOM.usual, long: 480 });
  expect(small.y + small.long).toBeLessThan(laptop.height);
});

test('it opens where it was left, also on a second screen', () => {
  const older = { x: 2400, y: 300, width: 640, room: 520 };
  const kept = { ...older, long: 820 };
  expect(placeFrom(kept, [desk, second], desk)).toEqual(kept);
  // Kept before code had a room of its own.
  expect(placeFrom(older, [desk, second], desk)).toEqual({ ...older, long: ROOM.long });
});

test('a place that cannot be seen any more, or makes no sense, gives way to the usual one', () => {
  const usual = placeFrom(null, [desk], desk);
  // The second screen is gone.
  expect(placeFrom({ x: 2400, y: 300, width: 640, room: 520 }, [desk], desk)).toEqual(usual);
  expect(placeFrom({ x: 40, y: 'far', width: 640, room: 520 }, [desk], desk)).toEqual(usual);
  expect(placeFrom({ x: null, y: null, width: null, room: null }, [desk], desk)).toEqual(usual);
  expect(placeFrom('nothing', [desk], desk)).toEqual(usual);
});

test('a size that does not fit this screen is brought back to one that does', () => {
  const large = { x: 10, y: 10, width: 9000, room: 9000, long: 9000 };
  expect(placeFrom(large, [laptop], laptop)).toEqual({
    x: 10,
    y: 10,
    width: 1366,
    room: 728,
    long: 728,
  });
  const tiny = { x: 10, y: 10, width: 300, room: 90, long: 90 };
  expect(placeFrom(tiny, [laptop], laptop)).toMatchObject({
    width: WIDTH.least,
    room: ROOM.least,
    long: ROOM.least,
  });
});

test('every corner and side is inside the screen', () => {
  for (const area of [laptop, desk, second])
    for (const spot of [
      'top-left',
      'top-center',
      'top-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ] as const) {
      const { x, y } = atSpot(area, spot, { width: 560, room: 460, long: 600 });
      expect(x).toBeGreaterThanOrEqual(area.x);
      expect(y).toBeGreaterThanOrEqual(area.y);
      expect(x + 560).toBeLessThanOrEqual(area.x + area.width);
      expect(y + 600).toBeLessThanOrEqual(area.y + area.height);
    }
});

test('a window that would leave the screen moves by no more than it has to', () => {
  expect(inside(desk, { x: 1500, y: 900, width: 560, height: 300 })).toEqual({
    x: 1360,
    y: 740,
    width: 560,
    height: 300,
  });
  expect(inside(desk, { x: 100, y: 100, width: 560, height: 300 })).toMatchObject({
    x: 100,
    y: 100,
  });
});
