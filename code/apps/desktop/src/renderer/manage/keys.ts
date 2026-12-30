import type {
  AcedApi,
  AiSlot,
  AiSlotEntry,
  KeyField,
  KeyFieldResult,
  KeysSaveResult,
  KeysStatus,
} from '@aced/core';
import { answerPrice, modelName } from '@aced/core/ai';
import { byId } from '../shared/dom';
import { createDropdown, type Dropdown } from '../shared/dropdown';

/**
 * The Keys page: the Deepgram key, an AI key, and a backup AI key. Keys are tested with the
 * company they belong to before they are saved, so a bad paste is caught here and not in the
 * middle of an interview.
 */
type Tone = '' | 'ok' | 'warn' | 'bad';
const SLOTS: AiSlot[] = ['main', 'backup'];
const FIELDS: KeyField[] = ['deepgram', 'main', 'backup'];
const AUTO = 'auto';
const NAMES: Record<KeyField, string> = {
  deepgram: 'Deepgram',
  main: 'AI key',
  backup: 'Backup AI key',
};

interface SlotControls {
  url: HTMLInputElement;
  modelName: HTMLInputElement;
  vendor: Dropdown;
  model: Dropdown;
  /** Whether the user changed a menu since the page last showed what is saved. */
  vendorTouched: boolean;
  modelTouched: boolean;
}

const input = (field: KeyField) => byId<HTMLInputElement>(`key-${field}`);

/** A model's name, short enough for its place. */
export function shortModel(id: string): string {
  const name = modelName(id);
  return name.length > 34 ? `${name.slice(0, 33)}…` : name;
}
/** About what one answer costs with it, where that is known. */
const priceOf = (id: string) => {
  const price = answerPrice(id);
  return price === null ? {} : { detail: `$${price}` };
};

export function createKeysPage(
  api: AcedApi,
  /** Rebuilds everything that depends on which keys are set, and returns them. */
  refresh: () => Promise<KeysStatus>,
  showError: (error: unknown) => void,
) {
  let status: KeysStatus | null = null;
  let busy = false;
  const slots = {} as Record<AiSlot, SlotControls>;

  for (const slot of SLOTS) {
    const controls: SlotControls = {
      url: byId<HTMLInputElement>(`url-${slot}`),
      modelName: byId<HTMLInputElement>(`modelname-${slot}`),
      vendor: createDropdown(byId(`vendor-${slot}`), `${NAMES[slot]} company`),
      model: createDropdown(byId(`model-${slot}`), `${NAMES[slot]} model`),
      vendorTouched: false,
      modelTouched: false,
    };
    slots[slot] = controls;
    controls.vendor.onChange(() => {
      controls.vendorTouched = true;
      // A model belongs to its company: a new company means choosing again.
      controls.modelTouched = true;
      showCustomFields(slot);
      showModels(slot);
      chosen();
    });
    controls.model.onChange(() => {
      controls.modelTouched = true;
      chosen();
    });
    controls.modelName.addEventListener('input', () => (controls.modelTouched = true));
  }
  for (const field of FIELDS) {
    input(field).addEventListener('input', () => {
      if (input(field).value.trim()) setStatus(field, '', '');
    });
    byId(`copied-${field}`).addEventListener('click', () => {
      const choice = field === 'deepgram' ? {} : entryFor(field, true);
      void run({ [field]: true }, () => api.storeCopiedKey(field, choice));
    });
    byId(`remove-${field}`).addEventListener('click', () => {
      void run({}, async () => {
        await api.removeKey(field);
        return {};
      });
    });
  }

  /** A menu is no field of the form: setup's button follows what is typed and chosen in it. */
  const chosen = () => byId('keys-form').dispatchEvent(new Event('input'));

  /** A line under a key: what a test found, or, in setup, that it is saved. */
  function setStatus(
    field: KeyField,
    text: string,
    tone: Tone,
    kind: 'saved' | 'result' = 'result',
  ) {
    const element = byId(`status-${field}`);
    element.textContent = text;
    element.dataset.tone = tone;
    element.dataset.kind = kind;
  }
  function setMessage(text: string, tone: Tone = '') {
    byId('keys-message').textContent = text;
    byId('keys-message').dataset.tone = tone;
  }
  function showCustomFields(slot: AiSlot) {
    const custom = slots[slot].vendor.getValue() === 'custom';
    slots[slot].url.hidden = !custom;
    slots[slot].modelName.hidden = !custom;
    byId(`model-${slot}`).hidden = custom;
  }
  function showModels(slot: AiSlot) {
    const saved = status?.[slot];
    const same = saved?.set === true && slots[slot].vendor.getValue() === saved.vendor;
    const automatic =
      same && !saved.model && saved.using ? `Auto: ${shortModel(saved.using)}` : 'Model: auto';
    const models = same ? saved.models : [];
    slots[slot].model.setOptions(
      [
        { value: '', label: automatic, ...(same && !saved.model ? priceOf(saved.using) : {}) },
        ...models.map((id) => ({ value: id, label: shortModel(id), ...priceOf(id) })),
      ],
      models.some((id) => answerPrice(id) !== null) ? 'One answer costs about' : '',
    );
    slots[slot].model.setValue(same ? saved.model : '');
    slots[slot].model.setDisabled(!same);
  }

  /** Shows what is already saved, so coming back never looks like keys were lost. */
  function render(next: KeysStatus) {
    status = next;
    const vendors = [
      { value: AUTO, label: 'Company: auto' },
      ...next.vendors.map((vendor) => ({ value: vendor.id, label: vendor.label })),
    ];
    for (const slot of SLOTS) {
      // A key that is typed but not saved yet keeps the company and model chosen for it.
      if (input(slot).value.trim()) continue;
      const saved = next[slot];
      const controls = slots[slot];
      controls.vendor.setOptions(vendors);
      controls.vendor.setValue(saved.set ? saved.vendor : AUTO);
      controls.vendorTouched = false;
      controls.modelTouched = false;
      controls.url.value = saved.baseUrl;
      controls.modelName.value = saved.vendor === 'custom' ? saved.model : '';
      showCustomFields(slot);
      showModels(slot);
    }
    for (const field of FIELDS) {
      const saved = next[field];
      input(field).placeholder = saved.set ? `•••• •••• ${saved.hint}` : 'Paste your key';
      byId(`remove-${field}`).hidden = !saved.set;
      setStatus(field, saved.set ? 'Saved' : '', saved.set ? 'ok' : '', 'saved');
      const state = byId(`state-${field}`);
      state.textContent = saved.set ? 'Saved' : 'Not set';
      state.dataset.set = String(saved.set);
    }
  }

  /** What to save for a key, if anything: the one typed, or the one that is copied. */
  function entryFor(slot: AiSlot): AiSlotEntry | undefined;
  function entryFor(slot: AiSlot, copied: true): AiSlotEntry;
  function entryFor(slot: AiSlot, copied = false): AiSlotEntry | undefined {
    const controls = slots[slot];
    const saved = status?.[slot];
    const key = copied ? '' : input(slot).value.trim();
    const fresh = copied || !!key;
    const vendor = controls.vendor.getValue();
    const custom = vendor === 'custom';
    const url = controls.url.value.trim();
    const urlChanged = custom && url !== (saved?.baseUrl ?? '');
    if (!fresh && !controls.vendorTouched && !controls.modelTouched && !urlChanged)
      return undefined;
    if (!fresh && !saved?.set) return undefined;
    return {
      ...(key ? { key } : {}),
      // A freshly pasted key is recognised again unless the user chose the company.
      vendor: fresh && !controls.vendorTouched ? AUTO : vendor,
      ...(controls.modelTouched
        ? { model: custom ? controls.modelName.value.trim() : controls.model.getValue() }
        : {}),
      ...(custom ? { baseUrl: url } : {}),
    };
  }

  function showResult(field: KeyField, { verdict, message }: KeyFieldResult) {
    setStatus(
      field,
      message,
      verdict === 'valid' ? 'ok' : verdict === 'unverified' ? 'warn' : 'bad',
    );
  }

  async function run(
    checking: Partial<Record<KeyField, boolean>>,
    save: () => Promise<KeysSaveResult>,
  ) {
    if (busy) return;
    busy = true;
    const clear = () => {
      for (const field of FIELDS) if (checking[field]) input(field).value = '';
    };
    const buttons = byId('keys-form').querySelectorAll<HTMLButtonElement>('button');
    buttons.forEach((button) => (button.disabled = true));
    setMessage(Object.keys(checking).length ? 'Testing…' : '');
    for (const field of FIELDS) if (checking[field]) setStatus(field, 'Testing…', '');
    try {
      const results = await save();
      // Cleared whatever the outcome: a key that was tested is not left sitting in the window.
      clear();
      const keys = await refresh();
      buttons.forEach((button) => (button.disabled = false));
      render(keys);
      for (const field of FIELDS) if (results[field]) showResult(field, results[field]);
      const rejected = Object.values(results).some((result) => result.verdict === 'invalid');
      setMessage(
        rejected
          ? 'The key in red was not saved.'
          : pending()
            ? 'Press Save for what is not saved yet.'
            : !keys.deepgram.set
              ? 'Add the Deepgram key to start.'
              : keys.main.set || keys.backup.set
                ? 'All set.'
                : 'Add an AI key to start.',
        rejected ? 'bad' : '',
      );
    } catch (error) {
      clear();
      setMessage('');
      if (status) render(status);
      showError(error);
    } finally {
      buttons.forEach((button) => (button.disabled = false));
      if (status) for (const slot of SLOTS) showModels(slot);
      busy = false;
    }
  }

  byId('keys-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const main = entryFor('main');
    const backup = entryFor('backup');
    const deepgram = input('deepgram').value.trim();
    if (!main && !backup && !deepgram) {
      setMessage('Paste a key first.', 'bad');
      return;
    }
    void run({ main: !!main, backup: !!backup, deepgram: !!deepgram }, () =>
      api.saveKeys({
        ...(main ? { main } : {}),
        ...(backup ? { backup } : {}),
        ...(deepgram ? { deepgram } : {}),
      }),
    );
  });
  /** Whether anything on the page is not saved yet: a typed key, another company or model. */
  function pending() {
    return !!input('deepgram').value.trim() || SLOTS.some((slot) => !!entryFor(slot));
  }
  return { render, pending };
}
