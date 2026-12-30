/** What the code of every screen uses to reach the page. */
export const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
export const button = (id: string) => byId<HTMLButtonElement>(id);

/** A new element, with its class and its text. */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** The lock on what comes with a plan, for the free trial. */
export const planLock = () => byId<HTMLTemplateElement>('plan-lock').content.cloneNode(true);

/** What went wrong, without the words Electron puts around it. */
export const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': Error: /,
    '',
  );

export const plural = (count: number, word: string) =>
  `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;
