/**
 * Windows gives no picture of the screen while the PC is locked, nor to a program on a desktop that
 * is not shown (`SMOKE_NO_SCREEN=1`). A plain grey one stands in for it then, so that everything else
 * can still be checked. Returns what the report has to say about that, or null when the screen can
 * be read.
 */
export async function standInForLockedScreen(app) {
  const unseen = process.env.SMOKE_NO_SCREEN === '1';
  const locked =
    unseen ||
    (await app.evaluate(({ powerMonitor }) => powerMonitor.getSystemIdleState(60) === 'locked'));
  if (!locked) return null;
  await app.evaluate(({ desktopCapturer, nativeImage, screen }) => {
    const real = desktopCapturer.getSources.bind(desktopCapturer);
    desktopCapturer.getSources = async (wanted) => {
      const { width, height } = wanted.thumbnailSize ?? { width: 0, height: 0 };
      // Listening asks for a screen too, without a picture of it.
      if (width < 300) return real(wanted);
      const thumbnail = nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, 200), {
        width,
        height,
      });
      return screen.getAllDisplays().map((display) => ({
        id: `screen:${display.id}`,
        display_id: String(display.id),
        name: 'sample',
        thumbnail,
      }));
    };
  });
  return `a grey sample, because this ${unseen ? 'desktop is not shown' : 'PC is locked'}. Run this again ${unseen ? 'without SMOKE_NO_SCREEN' : 'unlocked'} for a real screenshot.`;
}
