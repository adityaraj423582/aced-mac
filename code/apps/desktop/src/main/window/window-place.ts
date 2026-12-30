import type { Rectangle } from 'electron';
import type { WindowSpot } from '@aced/core';

/** Where the interview window stands, and how large it may get. Kept between launches. */
export interface Place {
  x: number;
  y: number;
  width: number;
  /** The most height a spoken answer may take. The window itself is only as tall as what it shows. */
  room: number;
  /** The same for what is longer: code, and the summary of an interview. */
  long: number;
}
export type Area = Pick<Rectangle, 'x' | 'y' | 'width' | 'height'>;

export const WIDTH = { usual: 560, least: 440 } as const;
export const ROOM = { usual: 460, long: 600, least: 240, step: 60 } as const;
/** Code takes no more of the screen than this, so that a small one still shows the call. */
const LONG_SHARE = 0.66;
/** Between the window and the edge of the screen. */
const EDGE = 20;

const clamp = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), Math.max(least, most));

/** The same window, moved by no more than it takes to have all of it on the screen. */
export function inside(area: Area, bounds: Rectangle): Rectangle {
  const width = Math.round(Math.min(bounds.width, area.width));
  const height = Math.round(Math.min(bounds.height, area.height));
  return {
    x: Math.round(clamp(bounds.x, area.x, area.x + area.width - width)),
    y: Math.round(clamp(bounds.y, area.y, area.y + area.height - height)),
    width,
    height,
  };
}

/**
 * A corner or side of the screen. The window keeps its upper edge and grows downwards, so at the
 * bottom it stands where the tallest it may show still fits: nothing moves while it is being read.
 */
export function atSpot(area: Area, spot: WindowSpot, size: Pick<Place, 'width' | 'room' | 'long'>) {
  const [row, column] = spot.split('-');
  const tallest = Math.max(size.room, size.long);
  const { x, y } = inside(area, {
    x:
      column === 'left'
        ? area.x + EDGE
        : column === 'right'
          ? area.x + area.width - size.width - EDGE
          : area.x + (area.width - size.width) / 2,
    y: row === 'top' ? area.y + EDGE : area.y + area.height - tallest - EDGE,
    width: size.width,
    height: tallest,
  });
  return { x, y };
}

/** The usual room for code on this screen. */
const longRoom = (area: Area) =>
  Math.min(
    Math.round(clamp(area.height * LONG_SHARE, ROOM.usual, ROOM.long)),
    area.height - 2 * EDGE,
  );

/** What was kept, if a window there can still be seen and taken hold of; or else the lower right,
 * beside the face in most calls. */
export function placeFrom(kept: unknown, areas: Area[], main: Area): Place {
  const usual = {
    width: Math.min(WIDTH.usual, main.width),
    room: Math.min(ROOM.usual, main.height - 2 * EDGE),
    long: longRoom(main),
  };
  const first = { ...usual, ...atSpot(main, 'bottom-right', usual) };
  if (typeof kept !== 'object' || kept === null) return first;
  const { x, y, width, room, long } = kept as Record<string, unknown>;
  if (![x, y, width, room].every((value) => Number.isFinite(value))) return first;
  const place = { x, y, width, room } as Omit<Place, 'long'>;
  const area = areas.find(
    (screen) =>
      place.x + 120 <= screen.x + screen.width &&
      place.x + place.width - 120 >= screen.x &&
      place.y >= screen.y &&
      place.y + 60 <= screen.y + screen.height,
  );
  if (!area) return first;
  return {
    x: Math.round(place.x),
    y: Math.round(place.y),
    width: Math.round(clamp(place.width, WIDTH.least, area.width)),
    room: Math.round(clamp(place.room, ROOM.least, area.height)),
    long: Number.isFinite(long)
      ? Math.round(clamp(long as number, ROOM.least, area.height))
      : longRoom(area),
  };
}
