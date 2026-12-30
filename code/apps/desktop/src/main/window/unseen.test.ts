import os from 'node:os';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { inShares, Unseen } from './unseen';

const real = process.platform;
const platform = (name: string) => {
  Object.defineProperty(process, 'platform', { value: name, configurable: true });
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  platform(real);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/** A window that writes down what is done to it, and tells its own events like a real one. */
function fake() {
  const said: string[] = [];
  const hears = new Map<string, (() => void)[]>();
  const messages = new Map<number, () => void>();
  const its = { visible: false, focused: false, gone: false };
  const tell = (event: string) => hears.get(event)?.forEach((run) => run());
  const window = {
    isDestroyed: () => its.gone,
    isVisible: () => its.visible,
    isFocused: () => its.focused,
    on: (event: string, run: () => void) => hears.set(event, [...(hears.get(event) ?? []), run]),
    hookWindowMessage: (message: number, run: () => void) => messages.set(message, run),
    setContentProtection: (on: boolean) => said.push(on ? 'protected' : 'open'),
    setAlwaysOnTop: (on: boolean) => said.push(on ? 'on top' : 'a step down'),
    moveTop: () => said.push('in front'),
    blur: () => said.push('keyboard given back'),
    show: () => {
      said.push('SHOWN');
      its.visible = true;
      tell('show');
    },
    hide: () => {
      said.push('HIDDEN');
      its.visible = false;
      tell('hide');
    },
  };
  const unseen = new Unseen(window as unknown as BrowserWindow, (covered) =>
    said.push(covered ? 'nothing to see' : 'its own shape'),
  );
  /** What was done since the last time. */
  const done = () => said.splice(0);
  return { done, its, messages, tell, unseen, window };
}

describe('kept out of shared screens, on Windows', () => {
  beforeEach(() => platform('win32'));

  test('it is protected before it opens, and opens as it is', () => {
    const { done, unseen } = fake();
    expect(done()).toEqual(['protected']);
    expect(unseen.hidden).toBe(true);
    unseen.show();
    vi.runAllTimers();
    expect(done()).toEqual(['SHOWN']);
    expect(unseen.hidden).toBe(false);
  });

  test('taken away and back it is never hidden, which would leave a black box in a share', () => {
    const { done, unseen } = fake();
    unseen.show();
    done();
    for (let i = 0; i < 3; i += 1) {
      unseen.hide();
      expect(unseen.hidden).toBe(true);
      expect(done()).toEqual(['nothing to see']);
      unseen.hide();
      expect(done(), 'it is away already').toEqual([]);
      unseen.show();
      expect(unseen.hidden).toBe(false);
      expect(done(), 'and it takes no keyboard').toEqual(['on top', 'in front', 'its own shape']);
    }
  });

  test('taken away while it has the keyboard, it gives it to the window behind', () => {
    const { done, its, unseen } = fake();
    unseen.show();
    its.focused = true;
    done();
    unseen.hide();
    expect(done()).toEqual(['nothing to see', 'a step down', 'keyboard given back']);
  });

  test('protected anew, it has nothing to see until Windows has drawn that', () => {
    const { done, messages, unseen, window } = fake();
    unseen.show();
    done();
    expect([...messages.keys()]).toEqual([0x031e, 0x0347]);
    for (const again of [...messages.values(), () => window.show()]) {
      again();
      expect(done().filter((what) => what !== 'SHOWN')).toEqual([
        'nothing to see',
        'open',
        'protected',
      ]);
      vi.advanceTimersByTime(40);
      expect(done()).toEqual([]);
      vi.advanceTimersByTime(40);
      expect(done()).toEqual(['its own shape']);
    }
  });

  test('in an interview of the free trial it is part of a share, and left out again after it', () => {
    const { done, tell, unseen } = fake();
    unseen.show();
    done();
    unseen.share(true);
    expect(done(), 'nothing flickers').toEqual(['open']);
    unseen.share(true);
    expect(done(), 'it is already').toEqual([]);
    tell('restore');
    expect(done(), 'what protects it anew leaves it in').toEqual(['open']);
    unseen.hide();
    unseen.show();
    expect(done()).toEqual(['nothing to see', 'on top', 'in front', 'its own shape']);
    unseen.share(false);
    expect(done()).toEqual(['nothing to see', 'open', 'protected']);
    vi.runAllTimers();
    expect(done(), 'nobody sees it before Windows has drawn that').toEqual(['its own shape']);
  });

  test('left out again while it is away, it stays away', () => {
    const { done, unseen } = fake();
    unseen.show();
    unseen.share(true);
    unseen.hide();
    done();
    unseen.share(false);
    vi.runAllTimers();
    expect(done()).toEqual(['nothing to see', 'open', 'protected']);
    expect(unseen.hidden).toBe(true);
  });

  test('taken away or back meanwhile, it neither comes back nor comes too early', () => {
    const { done, unseen } = fake();
    unseen.show();
    unseen.renew();
    unseen.hide();
    done();
    vi.runAllTimers();
    expect(done(), 'it stays away').toEqual([]);
    unseen.renew();
    unseen.show();
    expect(done()).not.toContain('its own shape');
    vi.runAllTimers();
    expect(done()).toEqual(['its own shape']);
  });

  test('a closed window is left alone', () => {
    const { done, its, tell, unseen } = fake();
    unseen.show();
    unseen.renew();
    done();
    its.gone = true;
    tell('closed');
    vi.runAllTimers();
    unseen.renew();
    expect(done()).toEqual([]);
  });
});

test('on a Mac it is hidden and shown as usual, and protected each time', () => {
  platform('darwin');
  const { done, messages, unseen } = fake();
  unseen.show();
  unseen.hide();
  expect(unseen.hidden).toBe(true);
  unseen.show();
  expect(done()).toEqual(['protected', 'SHOWN', 'HIDDEN', 'SHOWN', 'protected']);
  expect(messages.size).toBe(0);
});

test('what others have of it when the whole screen is shared', () => {
  const on = (name: string, release: string, session = 'Console') => {
    platform(name);
    vi.spyOn(os, 'release').mockReturnValue(release);
    vi.stubEnv('SESSIONNAME', session);
    return inShares();
  };
  expect(on('win32', '10.0.26200'), 'Windows 11').toBe('nothing');
  expect(on('win32', '10.0.19045'), 'Windows 10, the last version').toBe('nothing');
  expect(on('win32', '10.0.19041'), 'Windows 10, version 2004').toBe('nothing');
  expect(on('win32', '10.0.18363'), 'Windows 10, version 1909').toBe('box');
  expect(on('win32', '10.0.19045', 'RDP-Tcp#3'), 'inside a remote desktop').toBe('window');
  expect(on('darwin', '25.1.0'), 'a Mac').toBe('window');
});
