import { screen } from 'electron';
import type { BrowserWindow, Rectangle } from 'electron';
import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import type {
  WindowFit,
  WindowGrab,
  WindowReach,
  WindowRelease,
  WindowSpot,
  WindowStage,
} from '@aced/core';
import { NOWHERE } from './unseen';
import { atSpot, inside, placeFrom, ROOM, WIDTH, type Place } from './window-place';

/** The sign-in, setup and the app's own pages: 1080 by 700, with clear room around for a shadow
 * (.paper in paper.css). */
const WIDE = { width: 1136, height: 756 } as const;
const WIDE_LEAST = { width: 980, height: 620 } as const;
/** The bar and one line. */
const LEAST_HEIGHT = 96;
/** The same with the field for questions: the least it can be pulled to. */
const LEAST_PULLED = 172;
/**
 * On Windows a clear window shakes while its left or upper edge is pulled: the system moves the
 * window at once, and the page draws a moment later. There the page has edges of its own (pull.ts)
 * and says, step by step, where the window should be.
 */
const OWN_EDGES = process.platform === 'win32';
/**
 * There the window also reaches this much farther to the left than its glass. That side of it is
 * clear and lets the mouse through. The glass can grow into it while the window stands still, so
 * nothing can shake. It is less than any glass is wide: the system takes a window to be on the
 * screen that has most of it, and that has to be the one with the glass.
 */
const CLEAR = OWN_EDGES ? 240 : 0;
/** More than any window. */
const VAST = 9_999;
/** A mouse this near to the glass may be on its way to it. */
const REACH = 40;
/** Dimmed, only the answer is left: about as much of it as can be read at once. */
const DIM = { room: 230, least: 120, step: 40, leastWidth: 260, leastHeight: 64 } as const;
const SAVE_AFTER_MS = 400;

/**
 * One window in three shapes. The interview window is as tall as what it shows: its upper edge
 * stays, the page asks for a height, and gets no more than a spoken answer, or code, may take.
 * Dimmed, it is the answer alone. For the sign-in, setup and the app's own pages it is wide, in the
 * middle of the screen. Where the interview window stands is kept, so it opens where it was left.
 */
export class OverlayWindow {
  private window!: BrowserWindow;
  /** Where the user has the interview window. A menu may move it up for a moment; this stays. */
  private place: Place;
  /** Where this class put the glass last: anything else was the user's hand. */
  private given: Rectangle;
  /** How far from the left end of the window the glass begins. */
  private clear = CLEAR;
  private open = false;
  /** What the page asked for last. A pull by hand and the shortcuts change the room of that. */
  private shows: 'answer' | 'long' = 'answer';
  private dimmed = false;
  private dimSize: { width: number | null; room: number } = { width: null, room: DIM.room };
  private byHand = false;
  /** The page has the glass by an edge: until it lets go, nothing else sizes the window. */
  private staged = false;
  private covered = false;
  /** Where it put the window meanwhile. */
  private framed: Rectangle = { x: 0, y: 0, width: 0, height: 0 };
  private saving: NodeJS.Timeout | undefined;

  constructor(
    private file: string,
    private tell: {
      /** The user has the interview window by an edge. */
      pulled: () => void;
      /** It was given another size: the most height it may take now. */
      resized: (room: number) => void;
    },
  ) {
    let kept: unknown = null;
    try {
      kept = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      // The first launch, or a file that cannot be read: the usual place.
    }
    this.place = placeFrom(
      kept,
      screen.getAllDisplays().map((display) => display.workArea),
      screen.getPrimaryDisplay().workArea,
    );
    const { x, y, width } = this.place;
    this.given = { x, y, width, height: 300 };
  }

  /** What the window is made with. */
  get start() {
    return {
      ...this.around(this.given),
      minWidth: WIDTH.least,
      minHeight: LEAST_HEIGHT,
      resizable: !OWN_EDGES,
    };
  }

  attach(window: BrowserWindow) {
    this.window = window;
    this.cut(this.clear);
    window.on('will-resize', () => {
      if (!this.byHand && !this.open) this.tell.pulled();
      this.byHand = true;
    });
    window.on('resized', () => {
      if (!this.byHand) return;
      this.byHand = false;
      this.sizedByHand();
    });
    window.on('moved', () => {
      if (!this.open) this.keep();
    });
  }

  /** The page went away, or starts again: the window as it usually is. */
  reset() {
    if (this.staged) {
      this.unstage();
      this.give(this.given);
    }
    this.dim(false);
  }

  /** The window for a glass that is here. */
  private around({ x, y, width, height }: Rectangle): Rectangle {
    return { x: x - this.clear, y, width: width + this.clear, height };
  }
  /** Where the glass is now. */
  private get glass(): Rectangle {
    const { x, y, width, height } = this.window.getBounds();
    return { x: x + this.clear, y, width: width - this.clear, height };
  }
  private give(glass: Rectangle) {
    this.given = glass;
    this.window.setBounds(this.around(glass));
  }
  /** Covered, it has nothing to see, whatever shape it is given meanwhile (unseen.ts). */
  cover(covered: boolean) {
    this.covered = covered;
    if (covered) this.window.setShape(NOWHERE);
    else this.cut(this.staged ? 0 : this.clear);
  }
  /** What is left of this is not part of the window: the mouse reaches what lies behind. */
  private cut(clear: number) {
    // Two pieces: other programs take a large window of one piece for one that covers them, and stop
    // drawing what is under it, however clear it is.
    if (OWN_EDGES && !this.covered)
      this.window.setShape([
        { x: clear, y: 0, width: VAST, height: VAST },
        { x: clear, y: VAST, width: VAST - 1, height: 1 },
      ]);
  }
  /** Follows the user's hand. A pixel either way is only the rounding of a scaled screen. */
  private stand() {
    const { x, y } = this.glass;
    if (Math.abs(x - this.given.x) > 1 || Math.abs(y - this.given.y) > 1)
      this.place = { ...this.place, x, y };
  }
  private get width() {
    return (this.dimmed ? this.dimSize.width : null) ?? this.place.width;
  }
  private area() {
    const { x, y, width, room } = this.place;
    return screen.getDisplayMatching({ x, y, width, height: room }).workArea;
  }
  private get room() {
    const { room, long } = this.place;
    const most = this.dimmed ? this.dimSize.room : this.shows === 'long' ? long : room;
    return Math.min(most, this.area().height);
  }
  /** From now on this is the most height that what shows may take. */
  private allow(room: number) {
    if (this.dimmed) this.dimSize = { ...this.dimSize, room };
    else this.place = { ...this.place, [this.shows === 'long' ? 'long' : 'room']: room };
  }
  /** The place now, on disk a moment after the last change. */
  private keep() {
    this.stand();
    clearTimeout(this.saving);
    this.saving = setTimeout(() => {
      void writeFile(this.file, JSON.stringify(this.place)).catch(() => {});
    }, SAVE_AFTER_MS);
  }
  /** Pulled by an edge. A new height is now the most that what shows may take; a new width alone
   * says nothing about it. */
  private sizedByHand() {
    if (this.open) return;
    const { width, height } = this.glass;
    if (this.dimmed) this.dimSize = { ...this.dimSize, width };
    else this.place = { ...this.place, width };
    if (Math.abs(height - this.given.height) > 1)
      this.allow(Math.max(height, this.dimmed ? DIM.least : ROOM.least));
    this.keep();
    this.tell.resized(this.room);
  }

  /** The page has the glass, this tall, by an edge: how far each side may go. */
  grab(height: number): WindowGrab {
    this.stand();
    this.staged = !this.open;
    const { x, y, width } = this.glass;
    // Rounded by a scaled screen, it may be a pixel off from what it was given.
    this.given = { ...this.given, x, y };
    this.framed = this.around({ ...this.given, width });
    // All of the window, for as long as the glass is moving in it.
    if (this.staged) this.cut(0);
    const area = this.area();
    const displays = screen.getAllDisplays();
    const own = screen.getDisplayMatching({ x, y, width, height: Math.round(height) });
    const others = displays.filter(({ scaleFactor }) => scaleFactor !== own.scaleFactor);
    const left = Math.min(...displays.map(({ bounds }) => bounds.x));
    const top = Math.min(...displays.map(({ bounds }) => bounds.y));
    return {
      left: Math.max(0, x - area.x),
      top: Math.max(0, y - area.y),
      right: Math.max(0, area.x + area.width - x - width),
      bottom: Math.max(0, area.y + area.height - y - Math.round(height)),
      leastWidth: this.dimmed ? DIM.leastWidth : WIDTH.least,
      leastHeight: this.dimmed ? DIM.leastHeight : LEAST_PULLED,
      clear: this.clear,
      usual: CLEAR,
      screens: {
        x: left - x,
        y: top - y,
        width: Math.max(...displays.map(({ bounds }) => bounds.x + bounds.width)) - left,
        height: Math.max(...displays.map(({ bounds }) => bounds.y + bounds.height)) - top,
      },
      sideways: !others.some(
        ({ bounds }) =>
          bounds.y < own.bounds.y + own.bounds.height && own.bounds.y < bounds.y + bounds.height,
      ),
      upright: !others.some(
        ({ bounds }) =>
          bounds.x < own.bounds.x + own.bounds.width && own.bounds.x < bounds.x + bounds.width,
      ),
    };
  }
  /** One step of it: the window goes this far, and has this size. */
  stage({ dx, dy, width, height }: WindowStage) {
    if (!this.staged) return;
    const { x, y } = this.framed;
    this.framed = { x: x + dx, y: y + dy, width, height };
    this.window.setBounds(this.framed);
  }
  /** Let go: the window ends where the glass does, and stays that way. */
  release({ clear, width, height, room }: WindowRelease): WindowFit {
    if (!this.staged) return this.fitted(this.given.height);
    const { x, y } = this.framed;
    this.clear = clear;
    this.give({ x: x + clear, y, width, height });
    this.unstage();
    if (this.dimmed) this.dimSize = { ...this.dimSize, width };
    this.place = { ...this.place, x: x + clear, y, ...(this.dimmed ? {} : { width }) };
    if (room !== null) this.allow(Math.max(room, this.dimmed ? DIM.least : ROOM.least));
    this.keep();
    return this.fitted(height);
  }
  /** Whether the mouse is away from the glass: nobody has it by the bar, or is about to. */
  atRest() {
    const mouse = screen.getCursorScreenPoint();
    const { x, y, width, height } = this.glass;
    return (
      Math.abs(mouse.x - x - width / 2) > width / 2 + REACH ||
      Math.abs(mouse.y - y - height / 2) > height / 2 + REACH
    );
  }
  private unstage() {
    this.staged = false;
    this.cut(this.clear);
  }
  private fitted(height: number): WindowFit {
    return { height, room: this.room, clear: this.clear };
  }

  /**
   * As tall as the page asks, up to the room there is for what it shows, or up to the screen for a
   * menu that hangs below. It moves up only when the screen ends sooner, and comes back after.
   */
  fit(height: number, reach: WindowReach = this.shows): WindowFit {
    if (this.open || this.staged) return this.fitted(this.given.height);
    if (reach !== 'screen') this.shows = reach;
    this.stand();
    const area = this.area();
    const least = this.dimmed ? DIM.leastHeight : LEAST_HEIGHT;
    const target = inside(area, {
      x: this.place.x,
      y: this.place.y,
      width: this.width,
      height: Math.min(Math.max(height, least), reach === 'screen' ? area.height : this.room),
    });
    const { x, y, width, height: now } = this.given;
    if (target.x !== x || target.y !== y || target.width !== width || target.height !== now)
      this.give(target);
    return this.fitted(target.height);
  }

  /** The answer alone, or all of the window again. The page then asks for the height it needs. */
  dim(on: boolean) {
    if (this.open || this.staged || on === this.dimmed) return;
    this.stand();
    this.dimmed = on;
    // Smaller first: the usual least size would stop it from shrinking.
    if (on) this.window.setMinimumSize(DIM.leastWidth, DIM.leastHeight);
    this.fit(this.given.height);
    if (!on) this.window.setMinimumSize(WIDTH.least, LEAST_HEIGHT);
  }

  /** One step more room (1) or less (-1). Less starts from what shows, so that every step is seen. */
  nudge(direction: 1 | -1) {
    if (this.open || this.staged) return;
    const { least, step } = this.dimmed ? DIM : ROOM;
    const from =
      direction < 0 ? Math.min(this.room, Math.max(this.given.height, least)) : this.room;
    const room = Math.min(Math.max(from + direction * step, least), this.area().height);
    this.allow(room);
    this.keep();
    this.tell.resized(room);
  }

  /** Moves the window, as tall as it is, to a corner or side of the screen it is on. */
  moveTo(spot: WindowSpot) {
    if (this.open || this.staged) return;
    this.stand();
    const { x, y } = atSpot(this.area(), spot, { ...this.place, width: this.width });
    this.place = { ...this.place, x, y };
    this.fit(this.given.height, 'screen');
    this.keep();
  }

  /** The wide window, in the middle of the screen; or the interview window again, where it was. */
  wide(open: boolean) {
    if (open === this.open) return;
    if (this.staged) this.unstage();
    if (OWN_EDGES) this.window.setResizable(open);
    if (!open) {
      this.open = false;
      this.clear = CLEAR;
      // Where the wide window was says nothing about where this one goes.
      this.given = this.glass;
      this.window.setMinimumSize(WIDTH.least, LEAST_HEIGHT);
      this.fit(300);
      this.cut(this.clear);
      return;
    }
    this.dim(false);
    this.stand();
    this.open = true;
    this.clear = 0;
    this.cut(0);
    const area = this.area();
    const width = Math.min(WIDE.width, area.width);
    const height = Math.min(WIDE.height, area.height);
    this.give(
      inside(area, {
        x: area.x + (area.width - width) / 2,
        y: area.y + (area.height - height) / 2,
        width,
        height,
      }),
    );
    this.window.setMinimumSize(
      Math.min(WIDE_LEAST.width, area.width),
      Math.min(WIDE_LEAST.height, area.height),
    );
  }
}
