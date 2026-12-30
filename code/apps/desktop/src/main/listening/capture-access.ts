import { app, desktopCapturer, Menu, shell, systemPreferences } from 'electron';
import type { AccessStatus } from '@aced/core';

/**
 * macOS asks the user before an app may hear the computer or see the screen, and fails SILENTLY
 * when they have not said yes: capture starts and no sound ever arrives. So the permission is
 * checked first and the user is told exactly what to switch on. Windows has no such step.
 */
export type CaptureKind = 'system' | 'screen';

const isMac = () => process.platform === 'darwin';

/** System sound needs the Core Audio tap Apple added in 14.2. */
export function macCanHear(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > 14 || (major === 14 && minor >= 2);
}

const SCREEN_HELP =
  'macOS is not letting Aced hear the meeting yet. In System Settings → Privacy & Security → ' +
  'Screen & System Audio Recording, turn Aced on, then quit Aced (Ctrl+Shift+Q) and open it again.';

/** Why the meeting cannot be heard on this computer, whatever the user allows. */
function soundProblem(): string | undefined {
  if (process.platform === 'win32') return undefined;
  if (!isMac()) return 'Aced runs on Windows 10/11 and macOS 14.2 or later.';
  const version = process.getSystemVersion();
  if (!macCanHear(version))
    return `Hearing the meeting needs macOS 14.2 or later (this is ${version}).`;
  if (!app.isPackaged)
    return 'On a Mac, use the built Aced.app. macOS gives no meeting sound to a copy started from Terminal.';
  return undefined;
}

/** Where the permission stands, WITHOUT asking for it. */
export function accessStatus(): AccessStatus {
  const problem = soundProblem();
  const allowed = !isMac() || systemPreferences.getMediaAccessStatus('screen') === 'granted';
  return { sound: allowed ? 'granted' : 'needed', ...(problem ? { problem } : {}) };
}

/** Throws, saying what to do, when this computer will not allow the capture. */
export async function requireCaptureAccess(kind: CaptureKind): Promise<void> {
  if (process.platform === 'win32') return;
  const problem = soundProblem();
  // A copy started from Terminal cannot hear, but it can still read the screen.
  if (problem && (kind === 'system' || !isMac())) throw new Error(problem);
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return;
  // Asking for a source is what makes macOS show its own question the first time.
  await desktopCapturer
    .getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
    .catch(() => undefined);
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return;
  void shell.openExternal(
    'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  );
  throw new Error(SCREEN_HELP);
}

/**
 * What a Mac needs for the overlay to behave as it does on Windows: a start without a Dock icon,
 * which comes only with the wide window (listing.ts), and an Edit menu, without which paste does
 * nothing anywhere in the app.
 */
export function prepareMac(): void {
  if (!isMac()) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]));
  app.setActivationPolicy('accessory');
}
