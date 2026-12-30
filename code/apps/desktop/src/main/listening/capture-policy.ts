import { desktopCapturer } from 'electron';
import type { BrowserWindow } from 'electron';

export interface CaptureAdmission {
  currentId(): string | null;
  allowed(): boolean;
  consume(): void;
}
/** A single approved system-audio request; ordinary device capture is always denied. */
export function configureCapturePolicy(window: BrowserWindow, admission: CaptureAdmission) {
  const targetSession = window.webContents.session;
  targetSession.setPermissionCheckHandler(
    (contents, permission) =>
      contents === window.webContents &&
      permission === 'display-capture' &&
      Boolean(admission.currentId()),
  );
  targetSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    // Electron 44 requests display capture as `media` with NO device mediaTypes.
    // Real microphone/camera requests contain audio/video and must always fail.
    const displayOnly =
      permission === 'display-capture' ||
      (permission === 'media' &&
        'mediaTypes' in details &&
        Array.isArray(details.mediaTypes) &&
        details.mediaTypes.length === 0);
    callback(
      contents === window.webContents &&
        details.isMainFrame &&
        details.requestingUrl === window.webContents.getURL() &&
        displayOnly &&
        admission.allowed() &&
        Boolean(admission.currentId()),
    );
  });
  targetSession.setDisplayMediaRequestHandler((request, callback) => {
    const id = admission.currentId();
    if (
      !admission.allowed() ||
      !['win32', 'darwin'].includes(process.platform) ||
      !id ||
      request.frame !== window.webContents.mainFrame ||
      !request.audioRequested ||
      !request.videoRequested
    ) {
      callback({});
      return;
    }
    admission.consume();
    void desktopCapturer
      .getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      })
      .then((sources) => {
        if (!sources[0] || admission.currentId() !== id) callback({});
        else callback({ video: sources[0], audio: 'loopback' });
      })
      .catch(() => callback({}));
  });
}
