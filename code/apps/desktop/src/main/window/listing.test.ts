import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BrowserWindow } from 'electron';

const system = vi.hoisted(() => ({
  made: [] as {
    options: Record<string, unknown>;
    showing: boolean;
    destroyed: boolean;
    at: number;
    tell: (event: string) => void;
  }[],
  dock: { visible: false, calls: [] as string[], deaf: false },
  screens: [0],
}));
vi.mock('electron', () => {
  const picture = { resize: () => picture, toPNG: () => Buffer.alloc(0) };
  return {
    BaseWindow: class {
      contentView = { addChildView: () => {} };
      private record: (typeof system.made)[number];
      private hears = new Map<string, () => void>();
      constructor(options: Record<string, unknown>) {
        this.record = {
          options,
          showing: false,
          destroyed: false,
          at: Number(options.x),
          tell: (event) => this.hears.get(event)?.(),
        };
        system.made.push(this.record);
      }
      on(event: string, run: () => void) {
        this.hears.set(event, run);
      }
      showInactive() {
        this.record.showing = true;
      }
      hide() {
        this.record.showing = false;
      }
      getPosition() {
        return [this.record.at, 0];
      }
      setPosition(x: number) {
        this.record.at = x;
      }
      isDestroyed() {
        return this.record.destroyed;
      }
      destroy() {
        this.record.destroyed = true;
      }
    },
    ImageView: class {
      setImage() {}
      setBounds() {}
    },
    nativeImage: { createFromPath: () => picture, createFromBuffer: () => picture },
    screen: { getAllDisplays: () => system.screens.map((x) => ({ bounds: { x } })) },
    app: {
      isPackaged: true,
      dock: {
        isVisible: () => system.dock.visible,
        show: async () => {
          system.dock.calls.push('show');
          system.dock.visible = true;
        },
        hide: () => {
          system.dock.calls.push('hide');
          // Electron does nothing within a second of showing it.
          if (!system.dock.deaf) system.dock.visible = false;
        },
      },
    },
  };
});
const { Listing } = await import('./listing');

const real = process.platform;
const platform = (name: string) => {
  Object.defineProperty(process, 'platform', { value: name, configurable: true });
};
function fake() {
  const said: string[] = [];
  let closed = () => {};
  let destroyed = false;
  const window = {
    isDestroyed: () => destroyed,
    on: () => {},
    once: (_event: string, run: () => void) => {
      closed = run;
    },
    setTitle: (title: string) => said.push(`title ${title || 'none'}`),
    setParentWindow: (owner: unknown) => said.push(owner ? 'owned' : 'on its own'),
    setHiddenInMissionControl: (hidden: boolean) =>
      said.push(hidden ? 'out of Mission Control' : 'in Mission Control'),
  } as unknown as BrowserWindow;
  const asked: string[] = [];
  return {
    said,
    window,
    asked,
    ask: { open: () => asked.push('open'), leave: () => asked.push('leave') },
    close: () => {
      destroyed = true;
      closed();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  system.made.length = 0;
  system.dock = { visible: false, calls: [], deaf: false };
  system.screens = [0];
});
afterEach(() => {
  platform(real);
  vi.useRealTimers();
});

describe('ACED among the open programs, on Windows', () => {
  beforeEach(() => platform('win32'));

  test('its own window is in no list from the start, and is never touched again', () => {
    const { said, window, ask } = fake();
    const listing = new Listing(window, ask);
    expect(said).toEqual(['owned', 'title none']);
    expect(system.made).toHaveLength(1);
    expect(system.made[0]?.options).toMatchObject({ show: false, type: 'toolbar' });
    for (const listed of [true, false, true, false]) listing.set(listed);
    expect(said, 'a change would make it blink').toHaveLength(2);
    expect(system.made[0]?.showing).toBe(false);
  });

  test('a sign stands for it until an interview starts', () => {
    const { window, ask } = fake();
    const listing = new Listing(window, ask);
    expect(listing.on).toBe(false);
    listing.set(true);
    const sign = system.made[1];
    expect(sign?.options).toMatchObject({ title: 'ACED' });
    expect(sign?.options.type, 'a tool window is in no taskbar').toBeUndefined();
    expect(sign?.at, 'out of sight').toBeLessThan(-5_000);
    expect(sign?.showing).toBe(true);
    listing.set(false);
    expect(listing.on).toBe(false);
    expect(sign?.showing).toBe(false);
    listing.set(true);
    expect(sign?.showing).toBe(true);
    expect(system.made, 'one sign for every time').toHaveLength(2);
  });

  test('a click on the sign brings ACED, and closing it there ends ACED', () => {
    const { window, ask, asked } = fake();
    new Listing(window, ask).set(true);
    system.made[1]?.tell('focus');
    system.made[1]?.tell('close');
    expect(asked).toEqual(['open', 'leave']);
  });

  test('a sign that Windows moves onto a screen goes back', () => {
    const { window, ask } = fake();
    new Listing(window, ask).set(true);
    const sign = system.made[1]!;
    const far = sign.at;
    sign.at = 200;
    sign.tell('move');
    expect(sign.at).toBe(far);
  });

  test('a row of screens far to the left has nothing of it either', () => {
    system.screens = [0, -3_840, -7_680, -11_520];
    const { window, ask } = fake();
    new Listing(window, ask).set(true);
    expect(system.made[1]?.at).toBeLessThan(-11_520 - 320);
  });

  test('its helpers go with ACED, or the app would never end', () => {
    const { window, ask, close } = fake();
    const listing = new Listing(window, ask);
    listing.set(true);
    close();
    expect(system.made.map(({ destroyed }) => destroyed)).toEqual([true, true]);
    listing.set(false);
    expect(system.made[1]?.showing, 'a closed one is left alone').toBe(true);
  });
});

describe('ACED among the open programs, on a Mac', () => {
  beforeEach(() => platform('darwin'));

  test('the Dock icon comes with setup and goes for the interview', () => {
    const { said, window, ask } = fake();
    const listing = new Listing(window, ask);
    expect(listing.on, 'a Mac starts it without an icon').toBe(false);
    expect(said).toEqual(['out of Mission Control']);
    listing.set(true);
    expect(system.dock.visible).toBe(true);
    vi.advanceTimersByTime(5_000);
    listing.set(false);
    expect(system.dock.visible).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(system.dock.calls, 'nothing is said twice').toEqual(['show', 'hide']);
    expect(said.slice(1)).toEqual(['in Mission Control', 'out of Mission Control']);
    expect(system.made).toHaveLength(0);
  });

  test('an icon that should go right after it came is asked again, and goes', () => {
    const { window, ask } = fake();
    const listing = new Listing(window, ask);
    listing.set(true);
    system.dock.deaf = true;
    listing.set(false);
    expect(system.dock.visible, 'too soon for Electron').toBe(true);
    system.dock.deaf = false;
    vi.advanceTimersByTime(1_200);
    expect(system.dock.visible).toBe(false);
  });
});
