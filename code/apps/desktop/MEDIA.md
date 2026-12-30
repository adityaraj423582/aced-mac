# Where the app's pictures come from

`src/renderer/media` holds copies of files the website uses. Where each one comes from, and what may
be done with it, stands in [the website's list](../web/MEDIA.md).

| Files                                                   | What they are                                           |
| ------------------------------------------------------- | ------------------------------------------------------- |
| `interview.mp4`, `interview.webp`                       | The website's hiring manager, [Pexels 7643308][asks]    |
| `field.webp`, `field-page.webp`                         | The snow behind all light screens, and in a browser     |
| `macbook.webp`, `macbook-wall.webp`                     | The MacBook Pro beside the first screens, its wallpaper |
| `macbook-live.webp`                                     | The same with ACED on it, for the browser's pages       |
| `kanchenjunga.webp`, `everest.webp`                     | Two of the website's mountains, from public height maps |
| `ai-*.svg` (the small marks), `maker-*.svg` (the logos) | The AI companies' own logos. They belong to them        |

- She is a real person in stock footage. She does not endorse ACED, so nothing here may say or suggest
  that she does. The licence does not allow selling the clip on its own.
- `src/renderer/setup/film.ts` knows when she only listens. A new film needs new times there.
- The MacBook is drawn for ACED by computer, from nothing: no photo of Apple's is in it. It shows where
  ACED runs and does not say that Apple has a part in it. What is on its screen in the app is ACED's own
  interview window (`src/renderer/setup/macbook.ts`), and at the end of setup the interviewer's film with that
  window over it. `macbook-live.webp` is a picture of it, so take it again when the window changes.
- The snow, around the MacBook and on its screen, is drawn by computer as well: no photo and no height
  map of a real place is in it, so it needs no notice. The grains in the wind are `src/renderer/setup/snow.ts`.
- The marks of Google, Microsoft and GitHub on the ways to sign in are theirs (`scripts/brand/marks.mjs`).
- The height maps ask for a notice wherever the mountains show. In the app it is the last line of
  Settings. In the browser it stands on the page after a payment (`scripts/brand/browser-page.mjs`).
- The Windows and macOS windows in the setup are drawn in HTML. They are not screenshots.
- The fonts are Geist and Geist Mono, under the licence in `src/renderer/fonts/OFL.txt`.
- The app icon (`build/icon.png`) is drawn by `pnpm make:icon` from `scripts/brand/logo.mjs`.

[asks]: https://www.pexels.com/video/7643308/
