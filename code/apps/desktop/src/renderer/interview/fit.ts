import type { AcedApi, WindowFit, WindowReach } from '@aced/core';

/** Room taken ahead while an answer is being written: the window itself then changes seldom. */
const AHEAD = 132;
/** As long as the glass takes to change its height (glass.css). */
const GLIDE_MS = 340;
/** Around a menu that hangs below the glass. */
const EDGE = 8;

/**
 * Keeps the interview window as tall as what it shows. The window is made taller first and the
 * glass then grows into it, or the glass closes first and the window follows: the part of the
 * window without glass is clear, so all that is seen is the glass, moving smoothly.
 */
export function createFit(deps: {
  api: AcedApi;
  shell: HTMLElement;
  /** What scrolls once the answer is longer than its room, and what is in it. */
  view: HTMLElement;
  flow: HTMLElement;
  /** Whether the interview window is the one that shows. */
  shown: () => boolean;
  /** What shows now: how tall it may be depends on that. */
  reach: () => WindowReach;
  /** The most height that what shows may take. */
  room: (room: number) => void;
}) {
  const { api, shell, view, flow } = deps;
  const parts = [...shell.children].filter(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && !node.matches('[popover], [aria-hidden="true"]'),
  );
  /** The most a spoken answer and something longer may take, once the window has said it. */
  const unknown = { answer: Number.POSITIVE_INFINITY, long: Number.POSITIVE_INFINITY };
  let rooms = { ...unknown };
  let told = 0;
  /** The window's own height, and the height the glass has or is on its way to. */
  let real = window.innerHeight;
  let glass = 0;
  let writing = false;
  /** Pulled to this height by hand: kept until something else shows. */
  let held = 0;
  /** What the user has by an edge: the window (macOS), or the glass in it (Windows, pull.ts). */
  let pulling: 'window' | 'glass' | null = null;
  let menu = 0;
  let trimming = 0;
  let frame = 0;
  let asking: Promise<void> = Promise.resolve();

  /** What a part takes, with the room around it. */
  function outer(node: HTMLElement) {
    if (!node.offsetHeight) return 0;
    const { marginTop, marginBottom } = getComputedStyle(node);
    return node.offsetHeight + parseFloat(marginTop) + parseFloat(marginBottom);
  }
  /** The height at which everything shows. */
  function natural() {
    const fixed = parts.filter((node) => node !== view).reduce((sum, node) => sum + outer(node), 0);
    return Math.ceil(fixed + flow.offsetHeight);
  }
  function tell(room: number) {
    if (room === told || !Number.isFinite(room)) return;
    told = room;
    deps.room(room);
  }
  /** The window says how much there is. If that is news, what shows is measured by it again. */
  function allow(reach: WindowReach, room: number) {
    if (reach !== 'screen' && rooms[reach] === room) return;
    tell(room);
    if (reach === 'screen') return;
    rooms[reach] = room;
    soon();
  }
  /** The glass begins this far from the left end of the window. */
  function begin(clear: number) {
    shell.style.setProperty('--clear', `${clear}px`);
  }
  function ask(height: number, reach: WindowReach) {
    asking = asking
      .then(async () => {
        const got = await api.fitWindow(height, reach);
        real = got.height;
        begin(got.clear);
        allow(reach, got.room);
      })
      .catch(() => {});
    return asking;
  }
  function paint(height: number, still = false) {
    glass = height;
    shell.toggleAttribute('data-still', still);
    shell.style.setProperty('--h', `${height}px`);
    shell.toggleAttribute('data-full', natural() > height + 1);
  }
  async function apply(still = false) {
    frame = 0;
    if (!deps.shown() || pulling) return;
    const reach = deps.reach();
    const most = reach === 'screen' ? Number.POSITIVE_INFINITY : rooms[reach];
    tell(most);
    const wanted = Math.min(Math.max(natural(), held), most);
    window.clearTimeout(trimming);
    const window_ = Math.max(wanted, menu);
    if (window_ > real) {
      await ask(
        writing && !menu ? Math.min(wanted + AHEAD, most) : window_,
        menu > wanted ? 'screen' : reach,
      );
      if (!deps.shown() || pulling) return;
    }
    paint(Math.min(wanted, real), still);
    if (writing || real <= window_) return;
    // The window follows once the glass has closed.
    trimming = window.setTimeout(
      () => void ask(Math.max(glass, menu), menu > glass ? 'screen' : deps.reach()),
      still ? 0 : GLIDE_MS,
    );
  }
  /** Measures again with the next frame. */
  function soon() {
    if (!frame) frame = requestAnimationFrame(() => void apply());
  }
  const observer = new ResizeObserver(soon);
  for (const node of [flow, ...parts]) observer.observe(node);

  // The glass goes along with the edge while the user has it.
  const along = () => {
    if (pulling === 'window') paint(window.innerHeight, true);
  };
  window.addEventListener('resize', along);

  return {
    soon,
    /** At once and without movement: the window has just come up, or dimmed, with a height and
     * room of its own. */
    now() {
      rooms = { ...unknown };
      real = 0;
      held = 0;
      pulling = null;
      return apply(true);
    },
    /** An answer is being written, or has ended. */
    writing(on: boolean) {
      writing = on;
      if (on) held = 0;
      soon();
    },
    /** Something else shows now: a height pulled by hand was for what was there before. */
    fresh() {
      held = 0;
      soon();
    },
    /** The user has the window by an edge, until resized(). */
    pulled() {
      window.clearTimeout(trimming);
      pulling = 'window';
      along();
    },
    /** The user is done pulling the edge, or gave the window more or less room. */
    resized(next: number) {
      // Pulled wider or narrower only, it is still as tall as what it shows.
      const taller = Math.abs(window.innerHeight - real) > 2;
      held = pulling && taller ? Math.min(window.innerHeight, next) : 0;
      pulling = null;
      real = window.innerHeight;
      allow(deps.reach(), next);
      soon();
    },
    /** The user has the glass by an edge of its own (pull.ts), until released(). Resolves once the
     * window stands still, with the height of the glass. */
    async grab() {
      window.clearTimeout(trimming);
      pulling = 'glass';
      await asking;
      return Math.round(glass);
    },
    /** The height at which everything shows. */
    natural,
    /** Pulled to this height. */
    pull(height: number) {
      if (height !== glass) paint(height, true);
    },
    /** Pulled sideways: still as tall as what it shows, but no more than `most`. */
    follow(most: number) {
      const reach = deps.reach();
      const room = reach === 'screen' ? most : Math.min(rooms[reach], most);
      const height = Math.min(Math.max(natural(), held), room);
      if (height !== glass) paint(height);
      return height;
    },
    /** Let go. `tall`: its height is the user's now, until something else shows. */
    released(got: WindowFit | null, tall: boolean) {
      pulling = null;
      if (got) {
        real = got.height;
        begin(got.clear);
      }
      if (tall) held = glass;
      if (got) allow(deps.reach(), got.room);
      soon();
    },
    /** Room for a menu that reaches down to here, or none any more. */
    async menu(bottom: number) {
      menu = bottom ? Math.ceil(bottom + EDGE) : 0;
      await apply();
    },
    get height() {
      return glass;
    },
    /** An answer is being written, or the glass is on its way to another height. */
    get busy() {
      return writing || Math.abs(shell.offsetHeight - glass) > 1;
    },
  };
}
export type Fit = ReturnType<typeof createFit>;
