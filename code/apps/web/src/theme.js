// Light or dark, decided before the page paints. Every visit starts light, whatever the computer is
// set to. Dark is the visitor's own pick in the menu, and it holds until they close the site.
(() => {
  const root = document.documentElement;
  // Where app.js can run (it needs IntersectionObserver), the CSS lays out the moving sections the way
  // app.js will before the first paint, so nothing jumps when it starts them. app.js always runs
  // before DOMContentLoaded; if it has not finished by then (it did not load, or stopped on an
  // error), the page goes back to the layout that works without it.
  if ('IntersectionObserver' in window) {
    root.classList.add('js');
    document.addEventListener('DOMContentLoaded', () => {
      if (!window.acedReady) root.classList.remove('js');
    });
    // Somebody who starts at the top gets the first screen at once and the layout of the parts far
    // below right after it. Whoever comes back to a place further down needs the whole page first.
    const [visit] = performance.getEntriesByType('navigation');
    if (!location.hash && visit?.type === 'navigate') root.classList.add('from-top');
  }
  const KEY = 'aced-theme';
  const picked = () => {
    try {
      return sessionStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  };
  const apply = (theme) => {
    root.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'light' ? '#f4f6fa' : '#101c31');
    document.dispatchEvent(new CustomEvent('themechange', { detail: theme }));
  };
  apply(picked());
  // Used by the menu's light/dark button (app.js).
  window.acedTheme = (theme) => {
    try {
      sessionStorage.setItem(KEY, theme);
    } catch {
      // Private windows may refuse; the pick still holds for this page.
    }
    apply(theme);
  };
})();
