import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({ packaged: false, status: 'denied', asked: 0, opened: '' }));
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.packaged;
    },
  },
  desktopCapturer: {
    getSources: async () => {
      state.asked += 1;
      return [];
    },
  },
  shell: {
    openExternal: async (url: string) => {
      state.opened = url;
    },
  },
  systemPreferences: { getMediaAccessStatus: () => state.status },
  Menu: {},
  screen: {},
}));
const { accessStatus, macCanHear, requireCaptureAccess } =
  await import('./listening/capture-access');
const { Updates } = await import('./updates');

const platform = (name: string) => {
  Object.defineProperty(process, 'platform', { value: name, configurable: true });
};
const real = process.platform;
const mac = (version: string) => {
  platform('darwin');
  (process as { getSystemVersion?: () => string }).getSystemVersion = () => version;
};
afterEach(() => {
  platform(real);
  delete (process as { getSystemVersion?: () => string }).getSystemVersion;
  Object.assign(state, { packaged: false, status: 'denied', asked: 0, opened: '' });
});

describe('keys to the computer’s sound', () => {
  test('a Mac can give an app the meeting’s sound from 14.2', () => {
    for (const version of ['14.2', '14.2.1', '14.10', '15.0', '26.1'])
      expect(macCanHear(version), version).toBe(true);
    for (const version of ['14.1.2', '14.0', '13.6', '12', ''])
      expect(macCanHear(version), version).toBe(false);
  });
  test('Windows needs no permission, and other systems are told they are not supported', async () => {
    platform('win32');
    await expect(requireCaptureAccess('system')).resolves.toBeUndefined();
    platform('linux');
    await expect(requireCaptureAccess('system')).rejects.toThrow('Windows 10/11 and macOS');
  });
});

describe('what the guided setup shows', () => {
  test('Windows has nothing to allow', () => {
    platform('win32');
    expect(accessStatus()).toEqual({ sound: 'granted' });
  });
  test('a Mac shows where the permission stands without asking for it', () => {
    mac('15.1');
    state.packaged = true;
    expect(accessStatus()).toEqual({ sound: 'needed' });
    state.status = 'granted';
    expect(accessStatus()).toEqual({ sound: 'granted' });
    expect(state.asked).toBe(0);
    expect(state.opened).toBe('');
  });
  test('a Mac that cannot hear at all says why', () => {
    mac('14.1');
    state.packaged = true;
    expect(accessStatus().problem).toContain('macOS 14.2');
    mac('15.1');
    state.packaged = false;
    expect(accessStatus().problem).toContain('Aced.app');
  });
  test('asking on a Mac lets macOS ask, then opens the right settings page', async () => {
    mac('15.1');
    state.packaged = true;
    await expect(requireCaptureAccess('system')).rejects.toThrow('Screen & System Audio Recording');
    expect(state.asked).toBe(1);
    expect(state.opened).toContain('Privacy_ScreenCapture');
    state.status = 'granted';
    await expect(requireCaptureAccess('system')).resolves.toBeUndefined();
  });
  test('a copy started from Terminal cannot hear, but it can read the screen', async () => {
    mac('15.1');
    state.status = 'granted';
    await expect(requireCaptureAccess('system')).rejects.toThrow('Aced.app');
    await expect(requireCaptureAccess('screen')).resolves.toBeUndefined();
  });
});

describe('updates', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  function setup() {
    const handlers: Record<string, (value: { version: string } & Error) => void> = {};
    const updater = {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      on: (event: string, handler: (typeof handlers)[string]) => {
        handlers[event] = handler;
      },
      checkForUpdates: vi.fn(async (): Promise<unknown> => null),
      quitAndInstall: vi.fn(),
    };
    const busy = { value: false };
    const report = vi.fn();
    const diagnostic = vi.fn();
    const updates = new Updates(updater as never, () => busy.value, report, diagnostic);
    return { updates, updater, handlers, busy, report, diagnostic };
  }
  test('checks shortly after start, then every six hours, and never during an interview', async () => {
    const { updates, updater, busy } = setup();
    updates.start();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    busy.value = true;
    await vi.advanceTimersByTimeAsync(6 * 3600 * 1000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    busy.value = false;
    await vi.advanceTimersByTimeAsync(6 * 3600 * 1000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });
  test('a download does not run during an interview, and is made up for afterwards', async () => {
    const { updates, updater, handlers, busy, report } = setup();
    const cancel = vi.fn();
    const downloadPromise = new Promise(() => {});
    updater.checkForUpdates.mockImplementation(async () => {
      handlers['update-available']!({ version: '1.2.3' } as never);
      return updater.autoDownload ? { downloadPromise, cancellationToken: { cancel } } : {};
    });
    // Running when an interview begins.
    await updates.check();
    expect(report).toHaveBeenCalledWith('downloading', '1.2.3');
    updates.pause();
    expect(cancel).toHaveBeenCalledOnce();
    updates.resume();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    // Found out about during one: not even begun.
    updater.checkForUpdates.mockImplementationOnce(async () => {
      busy.value = true;
      handlers['update-available']!({ version: '1.2.4' } as never);
      expect(updater.autoDownload).toBe(false);
      return {};
    });
    await updates.check();
    expect(report).not.toHaveBeenCalledWith('downloading', '1.2.4');
    busy.value = false;
    updates.resume();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(4);
    expect(updater.autoDownload).toBe(true);
    // Nothing had to wait: an ordinary interview asks for nothing.
    updates.resume();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(4);
  });
  test('a downloaded version is announced, installed on request, and not while interviewing', () => {
    const { updates, updater, handlers, busy, report } = setup();
    expect(() => updates.install()).toThrow('No update');
    handlers['update-downloaded']!({ version: '1.2.3' } as never);
    expect(report).toHaveBeenCalledWith('ready', '1.2.3');
    busy.value = true;
    expect(() => updates.install()).toThrow('Stop the interview');
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    busy.value = false;
    updates.install();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
    expect(updater.autoInstallOnAppQuit).toBe(true);
  });
  test('being offline is nobody’s problem: logged, never shown', async () => {
    const { updates, updater, handlers, report, diagnostic } = setup();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'));
    await updates.check();
    handlers.error!(new Error('offline') as never);
    expect(report).not.toHaveBeenCalled();
    expect(diagnostic).toHaveBeenCalledWith('update-error', { message: 'offline' });
  });
});
