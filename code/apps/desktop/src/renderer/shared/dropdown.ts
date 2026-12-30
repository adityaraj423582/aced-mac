/**
 * An in-page dropdown that replaces the native <select>.
 *
 * Windows content protection is applied per WINDOW, and the overlay only owns one. A native
 * <select> popup is drawn by the OS as a separate top-level window that is NOT covered, so an open
 * list is visible in a screen share even though the overlay is not. This draws the list as ordinary
 * DOM inside the protected window.
 */
export interface DropdownOption {
  value: string;
  label: string;
  /** Stands at the end of its line, quietly. */
  detail?: string;
}
export interface Dropdown {
  /** Replaces the option list, keeping the current value if it still exists. `details`: what the
   * ends of the lines are about. */
  setOptions: (options: DropdownOption[], details?: string) => void;
  getValue: () => string;
  setValue: (value: string) => void;
  setDisabled: (disabled: boolean) => void;
  /** Fires only on a real user choice, never on setValue(). */
  onChange: (handler: (value: string) => void) => void;
}

/** Every open dropdown, so opening one closes the others. */
const open = new Set<() => void>();

export function createDropdown(root: HTMLElement, name: string): Dropdown {
  let options: DropdownOption[] = [];
  let caption = '';
  let value = '';
  let handler: ((value: string) => void) | null = null;

  root.classList.add('dd');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dd-btn';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  const list = document.createElement('div');
  list.className = 'dd-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', name);
  list.hidden = true;
  root.replaceChildren(button, list);

  const render = (): void => {
    const label = options.find((option) => option.value === value)?.label ?? value;
    button.textContent = label;
    button.setAttribute('aria-label', `${name}: ${label}`);
    const heading = document.createElement('p');
    heading.className = 'dd-details';
    heading.textContent = caption;
    list.replaceChildren(
      ...(caption ? [heading] : []),
      ...options.map((option) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'dd-item';
        const name = document.createElement('span');
        name.textContent = option.label;
        item.append(name);
        if (option.detail) {
          const detail = document.createElement('small');
          detail.textContent = option.detail;
          item.append(detail);
        }
        item.dataset.value = option.value;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(option.value === value));
        item.addEventListener('click', () => {
          close();
          button.focus();
          if (option.value === value) return;
          value = option.value;
          render();
          handler?.(value);
        });
        return item;
      }),
    );
  };
  function close(): void {
    if (list.hidden) return;
    list.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    open.delete(close);
  }
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!list.hidden) return close();
    for (const closeOther of [...open]) closeOther();
    list.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    open.add(close);
    list.scrollIntoView({ block: 'nearest' });
  });
  document.addEventListener('click', close);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  render();

  return {
    setOptions: (next, details = '') => {
      options = next;
      caption = details;
      if (!options.some((option) => option.value === value)) value = options[0]?.value ?? '';
      render();
    },
    getValue: () => value,
    setValue: (next) => {
      value = next;
      render();
    },
    setDisabled: (disabled) => {
      button.disabled = disabled;
      if (disabled) close();
    },
    onChange: (next) => {
      handler = next;
    },
  };
}
