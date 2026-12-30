/** Small choices about the window, kept on this computer: how see-through, the text size. */
const PREFIX = 'aced.';

export function pref<T>(name: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(PREFIX + name);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function setPref(name: string, value: unknown) {
  try {
    window.localStorage.setItem(PREFIX + name, JSON.stringify(value));
  } catch {
    // Storage is unavailable: the choice holds until the app closes.
  }
}
