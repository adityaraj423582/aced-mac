/* New Year above the prices. All of it goes with the offer. */

const land = (kind) =>
  [2000, 3000].map((wide) => `/media/eve/night-${wide}.${kind} ${wide}w`).join(', ');
// The scene keeps its size up to a very wide screen. A phone gets the smaller copy.
const sizes = '(max-width: 640px) 660px, max(2000px, 100vw)';

// Reuse the same photograph for the two distant peaks under the year.
const mountains = (name) => `<picture>
      <source type="image/avif" srcset="${land('avif')}" sizes="${sizes}" />
      <img class="${name}" src="/media/eve/night-2000.webp" srcset="${land('webp')}" sizes="${sizes}" width="2000" height="620" alt="" loading="lazy" decoding="async" />
    </picture>`;

/** `script` is where the fireworks are; the page fetches them shortly before they are seen. */
export const holiday = (
  script,
) => `<div class="eve on-offer" data-eve="${script}" aria-hidden="true">
    <canvas class="eve-fire" data-eve-fire></canvas>
    <p class="eve-year"><span>2027</span></p>
    ${mountains('ridge-left')}
    ${mountains('ridge-right')}
    ${mountains('eve-land')}
    <i></i><i></i><i></i>
  </div>
  <canvas class="snow on-offer" data-snow aria-hidden="true"></canvas>`;

export const snowPause = `<button class="round-pause snow-pause on-offer" type="button" data-snow-pause aria-label="Stop the snow and fireworks" title="Stop the snow and fireworks" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.6L12 7l2.5-2.4M9.5 19.4L12 17l2.5 2.4"/></svg></button>`;
