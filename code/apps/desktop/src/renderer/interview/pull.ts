import type { AcedApi, WindowGrab } from '@aced/core';
import { make } from '../shared/dom';
import type { Fit } from './fit';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** A side or corner of the glass, by the points of the compass. */
export type Edge = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

/** The page is told when a drawing has left for the screen, and of a new size of its window. It
 * waits for that, but no longer than this. */
const SHOWN_MS = 300;
const SIZED_MS = 250;
/** Until a drawing is surely seen (on some laptops it goes from one graphics card to another), and
 * until a window has surely moved: a busy system does that up to four frames after it was asked. */
const SEEN_MS = 75;
const MOVED_MS = 110;
/** What the glass may still grow by, for more lines of text, while there are two drawings of it. */
const SPARE = 60;
/** Held back by its window, the glass catches up with the hand in this time. */
const CATCH_UP_MS = 150;
/** The system's picture of a window that changes its size: whole blocks, with half a one to spare. */
const BLOCK = 256;
/** Pixels of it that a laptop with a 4K screen still draws sixty times a second beside a call. */
const SWIFT = 3.6e6;
/** The least room to take on a side, and that for text which needs more lines as it gets narrower. */
const LEAST_ROOM = 160;
const MORE_LINES = 100;
/** More room is asked for when the glass is this near to the end of it, or will be this soon. */
const NEAR = 40;
const SOON_MS = 110;
/** Let go, the glass has this long to arrive where the hand was. */
const ARRIVE_MS = 1_000;
/** So long after the last pull, the clear side of the window becomes as wide as usual again: if it
 * is wider than that, or if so much of it is gone. */
const LATER_MS = 900;
const WIDER = 8;
const GONE = 120;

const between = (value: number, least: number, most: number) =>
  Math.min(Math.max(value, least), Math.max(least, most));

/** The glass after an edge of it was pulled this far: within `room`, and no smaller than `least`. */
export function pulledTo(
  from: Rect,
  edge: Edge,
  by: { x: number; y: number },
  room: Rect,
  least: { width: number; height: number },
): Rect {
  let { x, y, width, height } = from;
  const right = x + width;
  const bottom = y + height;
  if (edge.includes('w')) {
    x = Math.min(between(x + by.x, room.x, right - least.width), right - least.width);
    width = right - x;
  } else if (edge.includes('e'))
    width = between(width + by.x, least.width, room.x + room.width - x);
  if (edge.includes('n')) {
    y = Math.min(between(y + by.y, room.y, bottom - least.height), bottom - least.height);
    height = bottom - y;
  } else if (edge.includes('s'))
    height = between(height + by.y, least.height, room.y + room.height - y);
  return { x, y, width, height };
}

/** The least number of the page's pixels that is a whole number of the screen's. */
export const wholeStep = (sharp: number) =>
  [1, 2, 4].find((step) => Math.abs(step * sharp - Math.round(step * sharp)) < 0.01) ?? 1;

/**
 * A window that moves under its glass has the glass in it twice, where it is and where it will be.
 * How far it has to move, sideways or up and down, so that the wrong one of them is on no screen.
 */
export const unseen = (glass: Rect, screens: Rect) => ({
  x: Math.max(screens.x + screens.width - glass.x, glass.x + glass.width - screens.x),
  y: Math.max(screens.y + screens.height - glass.y, glass.y + glass.height - screens.y),
});

/** What the system has to draw for a window. */
function pixels({ width, height }: Rect, sharp: number) {
  const block = (side: number) => Math.ceil((side * sharp + BLOCK / 2) / BLOCK) * BLOCK;
  return block(width) * block(height);
}
const smallest = (windows: Rect[], sharp: number) =>
  windows.reduce((best, next) => (pixels(next, sharp) < pixels(best, sharp) ? next : best));

/**
 * The window for a glass that is pulled by this edge, when it is in this one now. To the right and
 * below it takes as much as can be drawn smoothly, and more on the way. If the glass needs room to
 * the left or above, the corner of the window moves, sideways or up at least as far as `away`, and
 * leaves all the room there is on that side.
 */
export function windowFor(
  glass: Rect,
  edge: Edge,
  area: Rect,
  sharp: number,
  now: Rect,
  needs: { left: boolean; top: boolean; away: { x: number; y: number } } | null = null,
): Rect {
  const unit = wholeStep(sharp);
  const down = (value: number) => Math.floor(value / unit) * unit;
  let corners: { x: number; y: number }[] = [now];
  if (needs) {
    const { away } = needs;
    // The less there is to draw, the sooner it has moved: no room on the left if that stays.
    const x = needs.left ? area.x : edge.includes('w') ? now.x : glass.x;
    const y = needs.top ? area.y : now.y;
    corners = [
      { x: down(Math.min(x, now.x - away.x)), y: down(y) },
      { x: down(x), y: down(Math.min(y, now.y - away.y)) },
    ].filter((corner) => Number.isFinite(corner.x) && Number.isFinite(corner.y));
  }
  const free = {
    right: area.x + area.width - glass.x - glass.width,
    bottom: area.y + area.height - glass.y - glass.height,
  };
  for (let part = 1; ; part -= 0.1) {
    const some = (all: number) =>
      Math.max(0, all <= LEAST_ROOM ? all : LEAST_ROOM + (all - LEAST_ROOM) * Math.max(0, part));
    const lines = edge.includes('n') ? 0 : Math.max(0, Math.min(free.bottom, MORE_LINES));
    const right = glass.x + glass.width + (edge.includes('e') ? some(free.right) : 0);
    const bottom = glass.y + glass.height + (edge.includes('s') ? some(free.bottom) : lines);
    const best = smallest(
      corners.map(({ x, y }) => ({
        x,
        y,
        width: Math.ceil(right - x),
        height: Math.ceil(bottom - y),
      })),
      sharp,
    );
    if (part <= 0 || pixels(best, sharp) <= SWIFT) return best;
  }
}

/** What two rectangles have in common. */
export function common(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y,
  };
}

/**
 * Pulls the glass by its edges (Windows). The window is made larger first, the glass changes its
 * size inside it, frame by frame with its text, and the window ends where the glass does again:
 * nothing shakes, on any side.
 */
export function createPull(deps: {
  api: AcedApi;
  shell: HTMLElement;
  fit: Fit;
  /** Before it starts: a menu would be left behind. */
  begin: () => void;
  /** Whether its height can be pulled to less than what it shows needs. */
  scrolls: () => boolean;
  /** Whether it shows, and nothing in it is about to change its size. */
  calm: () => boolean;
}) {
  const { api, shell, fit } = deps;
  let done: Promise<void> | null = null;
  /** The glass and the window, both from where the glass's upper left corner was at the press. */
  let at: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let around: Rect = at;
  /** The glass's second drawing. Each of the two is right for one place of the window. */
  let twin: { node: HTMLElement; from: Rect; to: Rect } | null = null;
  /** What the window will be: the glass stays in that, too. */
  let soon: Rect | null = null;
  let grab: WindowGrab | null = null;
  let sharp = 1;
  let later = 0;

  async function frames(count: number, each?: () => void) {
    for (let i = 0; i < count; i += 1) {
      await new Promise(requestAnimationFrame);
      each?.();
    }
  }
  /** This long, and two frames at least. */
  async function pause(ms: number, each: () => void) {
    const end = performance.now() + ms;
    await frames(2, each);
    while (performance.now() < end) await frames(1, each);
  }
  /** Resolves once the page has the window's new size. */
  async function sized() {
    const last = performance.now() + SIZED_MS;
    const off = () =>
      Math.abs(window.innerWidth - around.width) > 1 ||
      Math.abs(window.innerHeight - around.height) > 1;
    while (off() && performance.now() < last) await frames(1);
  }
  function place(node = shell, from: Rect = twin?.from ?? around) {
    node.style.setProperty('--x', `${at.x - from.x}px`);
    node.style.setProperty('--y', `${at.y - from.y}px`);
    node.style.setProperty('--w', `${at.width}px`);
  }
  /** Both drawings of the glass are the same, whatever happens to the first. */
  function mirror() {
    if (!twin) return;
    place(twin.node, twin.to);
    twin.node.style.setProperty('--h', `${shell.getBoundingClientRect().height}px`);
    twin.node.toggleAttribute('data-full', shell.hasAttribute('data-full'));
  }
  function copy() {
    const node = shell.cloneNode(true) as HTMLElement;
    node.setAttribute('data-twin', '');
    node.setAttribute('data-still', '');
    node.inert = true;
    node.querySelector('.g-edges')?.remove();
    const sign = node.appendChild(make('b', 'g-sign', '.'));
    sign.setAttribute('elementtiming', 'twin');
    shell.after(node);
    // What a copy does not bring along: what was typed, and where, and how far it was scrolled.
    const typing = shell.querySelector('.dock')!.matches(':focus-within');
    node.querySelector('.dock')!.toggleAttribute('data-focus', typing);
    const fields = node.querySelectorAll('input');
    shell.querySelectorAll('input').forEach((field, index) => {
      fields[index]!.value = field.value;
    });
    for (const part of ['.g-view', '.heard'])
      node.querySelector(part)!.scrollTop = shell.querySelector(part)!.scrollTop;
    return node;
  }
  /** Resolves once the second drawing is on the screen. */
  async function shown() {
    let seen = false;
    const observer = new PerformanceObserver(() => {
      seen = true;
    });
    observer.observe({ type: 'element' });
    const last = performance.now() + SHOWN_MS;
    do await frames(1, mirror);
    while (!seen && performance.now() < last);
    observer.disconnect();
    await pause(SEEN_MS, mirror);
  }
  async function step(next: Rect) {
    await api.stageWindow({
      dx: next.x - around.x,
      dy: next.y - around.y,
      width: next.width,
      height: next.height,
    });
    around = next;
  }
  /**
   * Moves the window under the glass, which stays where it is on the screen. The page cannot draw in
   * the same moment as the system moves a window. So it first draws the glass a second time, where
   * it is about to be, and only takes the first away when the window has moved: whichever comes
   * first, one of them is where the glass belongs, and the other is outside of the screen (unseen).
   */
  async function slide(next: Rect) {
    // Large enough for the glass where it is, and where it will be.
    const width = Math.max(around.width, next.width);
    const height = Math.max(around.height, next.height);
    await step({ ...around, width, height });
    await sized();
    twin = { node: copy(), from: around, to: next };
    try {
      mirror();
      await shown();
      await step(next);
      await pause(MOVED_MS, mirror);
    } finally {
      twin.node.remove();
      twin = null;
      place();
    }
  }
  /** How far the window has to move, on the ways that are free. */
  function away() {
    const { x, y } = unseen({ ...at, height: at.height + SPARE }, grab!.screens);
    const free = grab!.upright || !grab!.sideways;
    return { x: grab!.sideways ? x : Infinity, y: free ? y : Infinity };
  }
  /** The window takes this room, with the glass somewhere in it. */
  async function take(next: Rect) {
    soon = next;
    if (next.x !== around.x || next.y !== around.y) await slide(next);
    else await step(next);
    soon = null;
  }
  /** The window goes there, if that is too near by way of a place farther off. */
  async function go(next: Rect) {
    if (next.x === around.x && next.y === around.y) return;
    const far = away();
    if (Math.abs(next.x - around.x) < far.x && Math.abs(next.y - around.y) < far.y) {
      const x = Math.min(around.x, next.x);
      const y = Math.min(around.y, next.y);
      const places = [
        { x: 4 * Math.floor((x - far.x) / 4), y },
        { x, y: 4 * Math.floor((y - far.y) / 4) },
      ].filter((place) => Number.isFinite(place.x) && Number.isFinite(place.y));
      const right = at.x + at.width;
      const bottom = at.y + at.height;
      await slide(
        smallest(
          places.map((place) => ({
            ...place,
            width: Math.ceil(right - place.x),
            height: Math.ceil(bottom - place.y),
          })),
          sharp,
        ),
      );
    }
    await slide(next);
  }
  /** From here on the page says where the window is. */
  async function begin() {
    const height = await fit.grab();
    const got = await api.grabWindow(height);
    grab = got;
    sharp = devicePixelRatio;
    at = { x: 0, y: 0, width: window.innerWidth - got.clear, height };
    around = { x: -got.clear, y: 0, width: window.innerWidth, height: window.innerHeight };
    soon = null;
    place();
    return got;
  }
  /** Until here: the window ends where the glass does. */
  async function end(room: number | null, tall: boolean) {
    const clear = at.x - around.x;
    const got = await api.releaseWindow({ clear, width: at.width, height: at.height, room });
    around = { ...at, x: around.x, width: clear + at.width };
    await sized();
    fit.released(got, tall);
    const more = clear - grab!.usual;
    if (more > WIDER || more < -GONE) again();
  }
  /** Whatever happens to the window: the glass is in it as usual again. */
  async function safely(work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      // It went away under the hand, for one: it is as large as the main process says.
      console.warn('The window could not be pulled', error);
      await end(null, false).catch(() => fit.released(null, false));
    } finally {
      shell.removeAttribute('data-pulled');
      for (const name of ['--x', '--y', '--w']) shell.style.removeProperty(name);
    }
  }
  function again() {
    window.clearTimeout(later);
    later = window.setTimeout(() => void refill(), LATER_MS);
  }
  /** In a calm moment the clear side of the window gets its usual width again: never under the hand
   * of someone who moves the window by its bar. */
  async function refill() {
    if (done) return;
    const calm = deps.calm() && (await api.windowAtRest().catch(() => false));
    if (done) return;
    if (!calm) return again();
    next(() =>
      safely(async () => {
        shell.setAttribute('data-pulled', 'closing');
        const { usual } = await begin();
        await go({ x: at.x - usual, y: 0, width: usual + at.width, height: at.height });
        await end(null, false);
      }),
    );
  }
  /** One after the other: pulled again at once, the glass first has to be free. */
  function next(work: () => Promise<void>) {
    window.clearTimeout(later);
    const before = done;
    const mine = (async () => {
      await before;
      await work();
    })();
    done = mine;
    void mine.finally(() => {
      if (done === mine) done = null;
    });
  }

  /** Follows the hand from the press on, also while the window is not ready yet. */
  function hold(grip: HTMLElement, press: PointerEvent) {
    const hand = { x: 0, y: 0, held: true, drop: () => {} };
    const move = (event: PointerEvent) => {
      if (!hand.held) return;
      hand.x = event.screenX - press.screenX;
      hand.y = event.screenY - press.screenY;
    };
    const end = () => {
      hand.held = false;
    };
    const ends = ['pointerup', 'pointercancel', 'lostpointercapture'] as const;
    grip.setPointerCapture(press.pointerId);
    grip.addEventListener('pointermove', move);
    for (const name of ends) grip.addEventListener(name, end);
    hand.drop = () => {
      grip.removeEventListener('pointermove', move);
      for (const name of ends) grip.removeEventListener(name, end);
    };
    return hand;
  }

  async function pull(edge: Edge, hand: ReturnType<typeof hold>) {
    const north = edge.includes('n');
    const south = edge.includes('s');
    const west = edge.includes('w');
    const east = edge.includes('e');
    const upright = north || south;
    shell.setAttribute('data-pulled', 'held');
    deps.begin();
    const { left, top, right, bottom, leastWidth, leastHeight, usual } = await begin();
    const unit = wholeStep(sharp);
    const start = at;
    const area = {
      x: -left,
      y: -top,
      width: left + start.width + right,
      height: top + start.height + bottom,
    };
    const least = {
      width: Math.min(leastWidth, start.width),
      height: Math.min(deps.scrolls() ? leastHeight : fit.natural(), start.height),
    };
    /** How far that is from the start, on the sides that are pulled. */
    const pulled = (to: Rect) => ({
      x: west ? to.x : east ? to.width - start.width : 0,
      y: north ? to.y : south ? to.height - start.height : 0,
    });

    let more: Promise<void> | null = null;
    let failed: unknown = null;
    const pace = { x: 0, y: 0 };
    let by = { x: 0, y: 0 };
    let last = performance.now();
    let kept = last;
    let letGo = 0;
    for (;;) {
      const now = performance.now();
      const goal = pulled(pulledTo(start, edge, hand, area, least));
      const there = Math.abs(goal.x - by.x) < 0.5 && Math.abs(goal.y - by.y) < 0.5;
      if (!hand.held) letGo ||= now;
      const over = !hand.held && !more && (there || now - letGo > ARRIVE_MS);
      // Right with the hand, or on its way there after the window kept it back.
      const follow = there ? 1 : Math.min(1, 0.18 + (now - kept) / CATCH_UP_MS);
      const wish = {
        x: by.x + (goal.x - by.x) * follow,
        y: by.y + (goal.y - by.y) * follow,
      };
      const room = common(common(around, area), soon ?? around);
      const next = pulledTo(start, edge, wish, room, least);
      if (over) {
        // The window can only stand on whole pixels of the screen.
        if (west) next.x = Math.round(next.x / unit) * unit;
        if (north) next.y = Math.round(next.y / unit) * unit;
        next.width = west ? start.width - next.x : Math.round(next.width);
        next.height = north ? start.height - next.y : Math.round(next.height);
      }
      const got = pulled(next);
      if (Math.abs(got.x - wish.x) > 0.5 || Math.abs(got.y - wish.y) > 0.5) kept = now;
      const ms = Math.max(4, now - last);
      pace.x += ((got.x - by.x) / ms - pace.x) * 0.5;
      pace.y += ((got.y - by.y) / ms - pace.y) * 0.5;
      by = got;
      last = now;
      at = next;
      place();
      const down = room.y + room.height;
      if (upright) fit.pull(at.height);
      else at.height = fit.follow(down - at.y);
      mirror();
      if (failed) throw failed;
      if (over) break;

      if (!more && !(there && !hand.held)) {
        const near = (speed: number) => NEAR + Math.max(0, speed) * SOON_MS;
        const far = around.x + around.width;
        // For these the window has to move: only if the hand is there, not because it is quick.
        const needs = {
          left: west && around.x > area.x && goal.x - around.x < NEAR,
          top: north && around.y > area.y && goal.y - around.y < NEAR,
          away: away(),
        };
        const moves = needs.left || needs.top;
        const short =
          moves ||
          (east && far - at.x - at.width < near(pace.x) && far < area.x + area.width) ||
          ((south ? down - at.y - at.height < near(pace.y) : !upright) &&
            (south || down - at.y - fit.natural() < 0) &&
            down < area.y + area.height);
        if (short)
          more = take(windowFor(at, edge, area, sharp, around, moves ? needs : null))
            .catch((error: unknown) => {
              failed = error;
            })
            .finally(() => {
              more = null;
            });
      }
      await frames(1);
    }
    shell.setAttribute('data-pulled', 'closing');
    // Pulled sideways it may still be on its way to another height: the window takes the taller.
    if (!upright) at.height = Math.ceil(Math.max(at.height, shell.offsetHeight));
    await frames(2);
    // Above the glass the window has no clear side.
    if (at.y !== around.y)
      await go({ x: at.x - usual, y: at.y, width: usual + at.width, height: at.height });
    const tall = upright && Math.abs(at.height - start.height) > 2;
    await end(tall && deps.scrolls() ? at.height : null, tall);
  }

  for (const grip of shell.querySelectorAll<HTMLElement>('[data-edge]')) {
    const edge = grip.dataset.edge as Edge;
    grip.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      event.preventDefault();
      const hand = hold(grip, event);
      next(() => safely(() => pull(edge, hand)).finally(hand.drop));
    });
  }

  return {
    /** Resolves once nobody has the glass by an edge. */
    over: async () => {
      while (done) await done;
    },
  };
}
