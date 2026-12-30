// The ACED symbol and name, drawn once for the website, the app and every icon.

/** The symbol on its grid: 59 wide, 52 high. Every edge leans one step to the side for two up, only
 * the blade's inner edge is its own.
 * Browsers look at four points of each pixel. With the symbol exactly on whole pixels, those four
 * points turn this slant into visible steps, so it always stands a hair to the right: `box` is the
 * viewBox for a drawing of the symbol alone. */
export const SYMBOL = {
  width: 59,
  height: 52,
  box: '-.15 0 59 52',
  path: 'M0 52 26 0H38L12 52ZM22 52 40.5 15 59 52H45L34.85 31.7Z',
};

/** The name: capitals 100 high. The round letters reach 1.7 over the top and under the line. */
export const NAME = {
  width: 461.42,
  height: 100,
  over: 1.7,
  path: 'M0 100 44.9 0H56.8L101.7 100H86.8L50.85 17.3 14.9 100ZM224.32 24.2C215.89 8.4 199.6 -1.69 179.74 -1.69C151.05 -1.69 129.93 20.22 129.93 50C129.93 79.78 151.05 101.69 179.74 101.69C199.6 101.69 215.89 91.6 224.32 75.8L213.52 69.14C206.66 80.93 193.72 88.95 179.03 88.95C159.14 88.95 142.76 71.36 142.76 50C142.76 28.64 159.14 11.05 179.03 11.05C193.72 11.05 206.66 19.07 213.52 30.86ZM263.38 0H332.71V11.9H276.38V43.1H326.19V55H276.38V88.1H332.71V100H263.38ZM374.62 0H408.94C439.68 0 461.42 20.71 461.42 50C461.42 79.29 439.68 100 408.94 100H374.62ZM387.62 11.9V88.1H406.82C432.31 88.1 448.26 73.43 448.26 50C448.26 26.57 432.31 11.9 406.82 11.9Z',
};

/** The soft square behind the symbol in an app icon, 896 wide in the middle of 1024. */
const TILE =
  'M960 512C960 727.59 965.23 838.78 902.01 902.01C838.78 965.23 727.59 960 512 960C296.41 960 185.22 965.23 121.99 902.01C58.77 838.78 64 727.59 64 512C64 296.41 58.77 185.22 121.99 121.99C185.22 58.77 296.41 64 512 64C727.59 64 838.78 58.77 902.01 121.99C965.23 185.22 960 296.41 960 512Z';

/** The symbol with the name beside it, 26 high in the menu. */
export const LOCKUP = { width: 103.1, height: 26 };
export const lockup = (name = 'aced-lockup') =>
  `<svg class="${name}" viewBox="0 0 ${LOCKUP.width} ${LOCKUP.height}" fill="currentColor" aria-hidden="true"><path transform="translate(.125) scale(.5)" d="${SYMBOL.path}"/><path transform="translate(38.5 6) scale(.14)" d="${NAME.path}"/></svg>`;

/** An app icon. `whole` keeps the margin macOS expects around the tile, `phone` fills the picture,
 * because phones round the corners themselves, and `tab` is drawn for 16 pixels: larger, and with
 * head and foot on whole pixels. Elsewhere the symbol sits a little high, because most of its
 * weight is at the foot. */
export const icon = (shape = 'tile') => {
  const scale = { phone: 10, tab: 560 / SYMBOL.height }[shape] ?? 8.9;
  const x = 512 - (SYMBOL.width * scale) / 2;
  const y = 512 - (SYMBOL.height * scale) / 2 - (shape === 'tab' ? 0 : 2 * scale);
  const box = shape === 'whole' || shape === 'phone' ? '0 0 1024 1024' : '64 64 896 896';
  const ground =
    shape === 'phone'
      ? '<path fill="#0b111b" d="M0 0h1024v1024H0z"/>'
      : `<path fill="#2b3749" d="${TILE}"/><path fill="#0b111b" transform="translate(12.3 12.3) scale(.976)" d="${TILE}"/>`;
  const at = `translate(${+x.toFixed(2)} ${+y.toFixed(2)}) scale(${+scale.toFixed(4)})`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="${box}">${ground}<path fill="#f7f9fc" transform="${at}" d="${SYMBOL.path}"/></svg>\n`;
};

/** The icon of the owner's dashboard: the same tile in the blue of ACED's sky, and a dial around the
 * symbol. `small` is for up to 24 pixels, where a fine line would only be a shadow. */
export const dashboardIcon = (small = false) => {
  const [radius, line, scale] = small ? [322, 92, 6.1] : [316, 60, 6.3];
  // The dial is open at the foot, and full for two thirds.
  const at = (degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return `${(512 + radius * Math.sin(angle)).toFixed(1)} ${(548 - radius * Math.cos(angle)).toFixed(1)}`;
  };
  const arc = (to, large) => `M${at(-128)}A${radius} ${radius} 0 ${large} 1 ${at(to)}`;
  const x = 512 - (SYMBOL.width * scale) / 2;
  const y = 548 - (SYMBOL.height * scale) / 2 - 2 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="64 64 896 896"><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#5791f2"/><stop offset="1" stop-color="#14408f"/></linearGradient><linearGradient id="rim" x2="0" y2="1"><stop stop-color="#8db6fa"/><stop offset="1" stop-color="#2456ac"/></linearGradient><path fill="url(#rim)" d="${TILE}"/><path fill="url(#sky)" transform="translate(12.3 12.3) scale(.976)" d="${TILE}"/><g fill="none" stroke="#fff" stroke-linecap="round" stroke-width="${line}"><path opacity=".3" d="${arc(128, 1)}"/><path d="${arc(44, 0)}"/></g><path fill="#fff" transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale})" d="${SYMBOL.path}"/></svg>`;
};
