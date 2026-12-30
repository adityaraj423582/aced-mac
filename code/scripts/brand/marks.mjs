// The marks of other companies that ACED draws: the ways to sign in, and the menu bar of a Mac. They
// belong to those companies and are shown as they give them, in their own colours.
const mark = (box, drawing) => ({ box, drawing });

/**
 * The ways to sign in besides email, as the app and the browser page offer them. Only what is turned
 * on in Firebase may stand here when a version goes out (docs/server.md): taking one out takes its
 * buttons away in both.
 */
export const ALL_WAYS = {
  google: {
    name: 'Google',
    ...mark(
      '0 0 48 48',
      '<path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>',
    ),
  },
  microsoft: {
    name: 'Microsoft',
    ...mark(
      '0 0 21 21',
      '<path fill="#f25022" d="M0 0h10v10H0z"/><path fill="#7fba00" d="M11 0h10v10H11z"/><path fill="#00a4ef" d="M0 11h10v10H0z"/><path fill="#ffb900" d="M11 11h10v10H11z"/>',
    ),
  },
  github: {
    name: 'GitHub',
    ...mark(
      '0 0 16 16',
      '<path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/>',
    ),
  },
};
// Only registered providers ship. The local emulator exercises every integration.
export const WAYS = { google: ALL_WAYS.google };
const ON =
  '<svg class="way-on" viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6.5 5.5 5.5-5.5 5.5"/></svg>';
/** The button of one: a row of the card they stand in (styles/ways.css). */
export const wayButton = (way) => {
  const { name, box, drawing } = ALL_WAYS[way];
  return `<button class="way" type="button" data-way="${way}"><svg class="way-mark" viewBox="${box}" aria-hidden="true">${drawing}</svg>Continue with ${name}${ON}</button>`;
};
/** The last row, for an email: in the app it is a field, and in the browser it opens the form. */
export const LETTER =
  '<svg class="way-mark way-letter" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.75" y="4.75" width="18.5" height="14.5" rx="3.6"/><path d="m3.6 7.6 6.7 5a2.8 2.8 0 0 0 3.4 0l6.7-5"/></svg>';
export const emailButton = `<button class="way way-apart" type="button" data-go="email">${LETTER}Continue with email${ON}</button>`;

export const APPLE = mark(
  '0 0 256 315',
  '<path d="M213.803 167.03c.442 47.58 41.74 63.413 42.197 63.615c-.35 1.116-6.599 22.563-21.757 44.716c-13.104 19.153-26.705 38.235-48.13 38.63c-21.05.388-27.82-12.483-51.888-12.483c-24.061 0-31.582 12.088-51.51 12.871c-20.68.783-36.428-20.71-49.64-39.793c-27-39.033-47.633-110.3-19.928-158.406c13.763-23.89 38.36-39.017 65.056-39.405c20.307-.387 39.475 13.662 51.889 13.662c12.406 0 35.699-16.895 60.186-14.414c10.25.427 39.026 4.14 57.503 31.186c-1.49.923-34.335 20.044-33.978 59.822M174.24 50.199c10.98-13.29 18.369-31.79 16.353-50.199c-15.826.636-34.962 10.546-46.314 23.828c-10.173 11.763-19.082 30.589-16.678 48.633c17.64 1.365 35.66-8.964 46.64-22.262"/>',
);
