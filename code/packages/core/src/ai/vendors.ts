/**
 * Every AI company whose key can be pasted into the Keys panel.
 *
 * Nothing here is hard-wired to one model name: companies rename and retire models every few
 * months, and a pinned name then fails every request. Instead each vendor lists FAMILIES in order
 * of preference, the live model list is fetched with the user's own key, and the newest member of
 * the best family wins. `fallback` is only used when that list cannot be read.
 */

export const VENDOR_IDS = [
  'openai',
  'anthropic',
  'gemini',
  'xai',
  'groq',
  'mistral',
  'deepseek',
  'openrouter',
  'cerebras',
  'together',
  'custom',
] as const;

export type VendorId = (typeof VENDOR_IDS)[number];

/** What a model is needed for. */
export type ModelRole = 'answer' | 'fast' | 'vision';

/** How hard a model may think before writing. */
export type Effort = 'none' | 'low' | 'medium' | 'high';

/** Settings of one company's own that ride along with a request. */
export interface Extra {
  models: RegExp;
  fields: Record<string, unknown>;
  /** Only while the model may think first. */
  thinking?: true;
  /** A refusal that this matches is about these settings: that key does without them from then on. */
  unless?: RegExp;
}

export interface Vendor {
  id: VendorId;
  /** The name people know it by, shown in the Keys panel. */
  label: string;
  /** Where to create a key. */
  keyPage: string;
  baseUrl: string;
  dialect: 'openai' | 'anthropic';
  /** Recognises this vendor's keys by their shape; absent when the shape is not distinctive. */
  keyPattern?: RegExp;
  families: Record<ModelRole, RegExp[]>;
  fallback: Record<ModelRole, string[]>;
  /** Which models take a reasoning setting, and how it is spelled. */
  effort?: { models: RegExp; style: 'reasoning_effort' | 'reasoning' };
  /** Models that want max_completion_tokens and refuse temperature. */
  strictParams?: RegExp;
  /** Mistral takes an image as a bare string; everyone else as { url }. */
  imageAsString?: boolean;
  /** Same-model second request if the first stalls this long; only where stalls were measured. */
  hedge?: { models: RegExp; ms: number };
  /** What else is sent to some of its models. */
  extra?: Extra[];
  /** Where a key can be asked about itself, when listing models does not need one. */
  keyCheckPath?: string;
}

export const VENDORS: Record<VendorId, Vendor> = {
  openai: {
    id: 'openai',
    label: 'ChatGPT (OpenAI)',
    keyPage: 'platform.openai.com/api-keys',
    baseUrl: 'https://api.openai.com/v1',
    dialect: 'openai',
    keyPattern: /^sk-(proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}$/,
    families: {
      answer: [
        /^gpt-[\d.]+-terra$/,
        /^gpt-[\d.]+-luna$/,
        /^gpt-[\d.]+-sol$/,
        /^gpt-[\d.]+-mini$/,
        /^gpt-[\d.]+$/,
        /^gpt-4o$/,
        // The dearest and slowest: only when it is chosen, or when it is all there is.
        /^gpt-[\d.]+-astra$/,
      ],
      fast: [/^gpt-[\d.]+-luna$/, /^gpt-[\d.]+-nano$/, /^gpt-[\d.]+-mini$/, /^gpt-4o-mini$/],
      vision: [
        /^gpt-[\d.]+-terra$/,
        /^gpt-[\d.]+-luna$/,
        /^gpt-[\d.]+-sol$/,
        /^gpt-[\d.]+$/,
        /^gpt-4o$/,
        /^gpt-[\d.]+-astra$/,
      ],
    },
    fallback: {
      answer: ['gpt-6.1-terra', 'gpt-6-luna'],
      fast: ['gpt-6-luna'],
      vision: ['gpt-6.1-terra'],
    },
    effort: { models: /^(gpt-([5-9]|\d{2})|o\d)/, style: 'reasoning_effort' },
    strictParams: /^(gpt-([5-9]|\d{2})|o\d)/,
  },

  anthropic: {
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    keyPage: 'platform.claude.com → API keys',
    baseUrl: 'https://api.anthropic.com/v1',
    dialect: 'anthropic',
    keyPattern: /^sk-ant-/,
    families: {
      // Fable is the dearest and slowest: only when it is chosen, or when it is all there is.
      answer: [/^claude-opus-/, /^claude-sonnet-/, /^claude-haiku-/, /^claude-fable-/],
      fast: [/^claude-haiku-/, /^claude-sonnet-/],
      vision: [/^claude-opus-/, /^claude-sonnet-/, /^claude-haiku-/, /^claude-fable-/],
    },
    fallback: {
      answer: ['claude-opus-5-6', 'claude-sonnet-5-6'],
      fast: ['claude-haiku-5-5'],
      vision: ['claude-opus-5-6', 'claude-haiku-5-5'],
    },
  },

  gemini: {
    id: 'gemini',
    label: 'Gemini (Google)',
    keyPage: 'aistudio.google.com/apikey',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    dialect: 'openai',
    // Google issues both formats; "AQ." is the newer one.
    keyPattern: /^(AIza[A-Za-z0-9_-]{20,}|AQ\.[A-Za-z0-9_-]{20,})$/,
    families: {
      answer: [
        /^gemini-[\d.]+-flash$/,
        /^gemini-flash-latest$/,
        /^gemini-flash-lite-latest$/,
        /^gemini-[\d.]+-flash-lite$/,
        /^gemini-[\d.]+-(hydrogen|argon|carbon|neon)$/,
        /^gemini-pro-latest$/,
      ],
      fast: [/^gemini-flash-lite-latest$/, /^gemini-[\d.]+-flash-lite$/, /^gemini-[\d.]+-flash$/],
      vision: [
        /^gemini-[\d.]+-flash$/,
        /^gemini-flash-latest$/,
        /^gemini-flash-lite-latest$/,
        /^gemini-[\d.]+-flash-lite$/,
      ],
    },
    fallback: {
      answer: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
      fast: ['gemini-flash-lite-latest'],
      vision: ['gemini-flash-latest', 'gemini-flash-lite-latest'],
    },
    effort: { models: /^gemini-/, style: 'reasoning_effort' },
  },

  xai: {
    id: 'xai',
    label: 'Grok (xAI)',
    keyPage: 'console.x.ai',
    baseUrl: 'https://api.x.ai/v1',
    dialect: 'openai',
    keyPattern: /^xai-/,
    families: {
      answer: [/^grok-[\d.]+$/, /^grok-[\d.]+(-\d+)?-non-reasoning$/, /^grok-.*fast/, /^grok-\d/],
      fast: [/non-reasoning/, /fast/, /mini/, /^grok-[\d.]+$/],
      vision: [/^grok-[\d.]+$/, /^grok-[\d.]+(-\d+)?-non-reasoning$/],
    },
    fallback: {
      answer: ['grok-4.7'],
      fast: ['grok-4.20-0309-non-reasoning'],
      vision: ['grok-4.7'],
    },
    effort: { models: /^grok-4\.[5-9]$|^grok-[5-9]/, style: 'reasoning_effort' },
  },

  groq: {
    id: 'groq',
    label: 'Groq',
    keyPage: 'console.groq.com/keys',
    baseUrl: 'https://api.groq.com/openai/v1',
    dialect: 'openai',
    keyPattern: /^gsk_/,
    families: {
      answer: [/gpt-oss-120b$/, /gpt-oss-20b$/, /^qwen\//, /llama/],
      fast: [/gpt-oss-20b$/, /gpt-oss-120b$/],
      vision: [/^qwen\/qwen3/, /llama-4/],
    },
    fallback: {
      answer: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
      fast: ['openai/gpt-oss-20b'],
      vision: ['qwen/qwen3.8-27b', 'qwen/qwen3.6-27b'],
    },
    effort: { models: /gpt-oss|qwen/, style: 'reasoning_effort' },
    // GPT-OSS on Groq stalls 1.3-3.5s before its first token on about one request in three; the
    // delay is on their side and a fresh request usually avoids it.
    hedge: { models: /gpt-oss/, ms: 1_200 },
    // Otherwise Qwen's thoughts are sent as part of the answer. The second is its makers' advice.
    extra: [
      {
        models: /^qwen\//,
        fields: { reasoning_format: 'hidden', top_p: 0.95 },
        thinking: true,
        unless: /reasoning_format/,
      },
    ],
  },

  mistral: {
    id: 'mistral',
    label: 'Mistral',
    keyPage: 'console.mistral.ai/api-keys',
    baseUrl: 'https://api.mistral.ai/v1',
    dialect: 'openai',
    families: {
      answer: [
        /^mistral-large-latest$/,
        /^mistral-(?:[\d.]+-)?flash(?:-latest)?$/,
        /^mistral-small-latest$/,
        /^mistral-medium-latest$/,
      ],
      fast: [/^mistral-small-latest$/, /^ministral-8b-latest$/],
      vision: [/^mistral-large-latest$/, /^mistral-small-latest$/, /^mistral-medium-latest$/],
    },
    fallback: {
      answer: ['mistral-large-latest', 'mistral-small-latest'],
      fast: ['mistral-small-latest'],
      vision: ['mistral-large-latest', 'mistral-small-latest'],
    },
    imageAsString: true,
  },

  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    keyPage: 'platform.deepseek.com/api_keys',
    baseUrl: 'https://api.deepseek.com',
    dialect: 'openai',
    // Exactly 32 hex digits, which is what tells it from an OpenAI key.
    keyPattern: /^sk-[0-9a-f]{32}$/,
    families: {
      answer: [
        /^deepseek-flash$/,
        /^deepseek-v[\d.]+-flash$/,
        /^deepseek-chat$/,
        /^deepseek-v[\d.]+-pro$/,
      ],
      fast: [/^deepseek-flash$/, /^deepseek-v[\d.]+-flash$/, /^deepseek-chat$/],
      vision: [/^deepseek-flash$/],
    },
    fallback: { answer: ['deepseek-flash'], fast: ['deepseek-flash'], vision: [] },
    effort: { models: /^deepseek-/, style: 'reasoning_effort' },
  },

  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    keyPage: 'openrouter.ai/keys',
    baseUrl: 'https://openrouter.ai/api/v1',
    dialect: 'openai',
    keyPattern: /^sk-or-/,
    families: {
      answer: [
        /^openai\/gpt-[\d.]+-terra$/,
        /^google\/gemini-[\d.]+-flash$/,
        /^anthropic\/claude-sonnet-[\d.]+$/,
        /^anthropic\/claude-opus-[\d.]+$/,
        /^openrouter\/auto$/,
      ],
      fast: [
        /^openai\/gpt-[\d.]+-luna$/,
        /^anthropic\/claude-haiku-[\d.]+$/,
        /^google\/gemini-[\d.]+-flash-lite$/,
      ],
      vision: [
        /^openai\/gpt-[\d.]+-terra$/,
        /^google\/gemini-[\d.]+-flash$/,
        /^anthropic\/claude-sonnet-[\d.]+$/,
      ],
    },
    fallback: {
      answer: ['openrouter/auto'],
      fast: ['openrouter/auto'],
      vision: ['openrouter/auto'],
    },
    effort: { models: /./, style: 'reasoning' },
    keyCheckPath: '/key',
  },

  cerebras: {
    id: 'cerebras',
    label: 'Cerebras',
    keyPage: 'cloud.cerebras.ai',
    baseUrl: 'https://api.cerebras.ai/v1',
    dialect: 'openai',
    keyPattern: /^csk-/,
    families: {
      answer: [/gpt-oss-120b$/, /qwen/, /llama/, /./],
      fast: [/llama/, /gpt-oss/, /./],
      vision: [],
    },
    fallback: { answer: ['gpt-oss-120b'], fast: ['gpt-oss-120b'], vision: [] },
    effort: { models: /gpt-oss/, style: 'reasoning_effort' },
  },

  together: {
    id: 'together',
    label: 'Together AI',
    keyPage: 'api.together.ai/settings/api-keys',
    baseUrl: 'https://api.together.xyz/v1',
    dialect: 'openai',
    keyPattern: /^tgp_v1_/,
    families: {
      answer: [/gpt-oss-120b$/i, /llama.*70b.*turbo/i, /qwen/i, /./],
      fast: [/gpt-oss-20b$/i, /8b.*turbo/i, /gpt-oss-120b$/i],
      vision: [/llama-4/i, /-vl-/i],
    },
    fallback: { answer: ['openai/gpt-oss-120b'], fast: ['openai/gpt-oss-20b'], vision: [] },
    effort: { models: /gpt-oss/i, style: 'reasoning_effort' },
  },

  custom: {
    id: 'custom',
    label: 'Other (own address)',
    keyPage: 'any service with an OpenAI-compatible API',
    baseUrl: '',
    dialect: 'openai',
    families: { answer: [/./], fast: [/./], vision: [/./] },
    fallback: { answer: [], fast: [], vision: [] },
  },
};

export function isVendorId(value: unknown): value is VendorId {
  return typeof value === 'string' && (VENDOR_IDS as readonly string[]).includes(value);
}

/**
 * Which company a pasted key belongs to, or null when its shape does not say.
 *
 * Decided from the text alone. Trying the key against each company until one accepts it would
 * also work, and would hand the user's secret to every company on the list.
 */
export function detectVendor(key: string): VendorId | null {
  // Most specific first: every one of these also starts with OpenAI's "sk-".
  const order: VendorId[] = ['anthropic', 'openrouter', 'deepseek', 'openai'];
  for (const id of [...order, ...VENDOR_IDS.filter((v) => !order.includes(v))]) {
    if (VENDORS[id].keyPattern?.test(key)) return id;
  }
  return null;
}

/** Deepgram keys are 40 hex digits: caught so one pasted into the wrong box is explained. */
export function looksLikeDeepgram(key: string): boolean {
  return /^[0-9a-f]{40}$/.test(key);
}

/** Models that cannot hold a text conversation, or would be wrong for a spoken answer. */
const NOT_CHAT =
  /whisper|tts|speech|audio|transcri|realtime|live|embed|moderation|image|imagine|dall-e|sora|veo|lyria|video|guard|safeguard|rerank|ocr|aqa|robotics|computer-use|deep-research|antigravity|codex|cyber|search|vision-exp|multi-agent|:batch|gpt-[\d.]+(-\w+)?-pro|nano-banana|genie|omni|native|orpheus|allam|prompt/i;

/** The version numbers in a model name, ignoring dates and sizes ("120b"). */
function versionOf(id: string): number[] {
  return (id.replace(/\d+b\b/gi, '').match(/\d+/g) ?? []).map(Number).filter((n) => n < 1_000);
}

function newestFirst(a: string, b: string): number {
  const left = versionOf(a);
  const right = versionOf(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (right[i] ?? -1) - (left[i] ?? -1);
    if (diff !== 0) return diff;
  }
  // Same version: the plain name before a dated or suffixed variant of it.
  return a.length - b.length || a.localeCompare(b);
}

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A model's name the way people say it: "claude-fable-5-2" is "Fable 5.2". Its company always stands
 * beside it. What is not one of these patterns keeps the name its company gave it.
 */
export function modelName(id: string): string {
  const name = id.split('/').at(-1) ?? id;
  const claude = /^claude-([a-z]+)-(\d+)(?:[-.](\d{1,2}))?(?:-\d{8})?$/.exec(name);
  if (claude) return `${capital(claude[1]!)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ''}`;
  const open = /^(qwen|gpt-oss)-?(?:(\d[\d.]*)-)?(\d+b)$/.exec(name);
  if (open) {
    const [, maker, version, size] = open;
    return [maker === 'qwen' ? 'Qwen' : 'GPT-OSS', version, size!.toUpperCase()]
      .filter(Boolean)
      .join(' ');
  }
  const other = /^(gpt|gemini)-(\d[\d.]*)((?:-[a-z]+)*)$/.exec(name);
  if (!other) return name;
  const [, maker, version, rest] = other;
  const kind = rest!.split('-').filter(Boolean).map(capital);
  return [maker === 'gpt' ? `GPT-${version}` : `Gemini ${version}`, ...kind].join(' ');
}

/** Every chat model the key can reach. */
export function chatModels(vendor: Vendor, ids: string[]): string[] {
  const chat = vendor.id === 'custom' ? ids : ids.filter((id) => !NOT_CHAT.test(id));
  return [...new Set(chat)].sort((a, b) => a.localeCompare(b));
}

/**
 * The models to use for `role`, best first: the newest of each family in order of preference, then
 * the second newest of each, and so on. Going round the families matters when something is wrong:
 * one company's four newest "Flash" models were all overloaded while its "Lite" answered at once.
 * Falls back to the built-in names when the live list is empty or matches nothing.
 */
export function rankModels(vendor: Vendor, role: ModelRole, ids: string[]): string[] {
  const chat = chatModels(vendor, ids);
  const families = vendor.families[role].map((family) =>
    chat.filter((id) => family.test(id)).sort(newestFirst),
  );
  const ranked: string[] = [];
  for (let depth = 0; depth < Math.max(0, ...families.map((f) => f.length)); depth += 1) {
    for (const family of families) {
      const id = family[depth];
      if (id && !ranked.includes(id)) ranked.push(id);
    }
  }
  return ranked.length > 0 ? ranked : [...vendor.fallback[role]];
}

/** For the Model menu: the newest of each family first, then everything else the key can reach. */
export function modelMenu(vendor: Vendor, ids: string[]): string[] {
  const chat = chatModels(vendor, ids);
  const best = rankModels(vendor, 'answer', ids).filter((id) => chat.includes(id));
  return [...new Set([...best, ...chat])];
}

/**
 * Models that read a picture as well as they solve what is on it, and seldom get a fact wrong. They
 * are shown the screenshot itself, and what they write is not checked a second time: that would cost
 * more than it finds.
 */
const STRONG =
  /(^|\/)(claude-(fable|mythos|opus|sonnet)-|gpt-(5\.[4-9]|[6-9][\d.]*|\d{2}[\d.]*)(-(sol|terra|astra))?$|gemini-([\d.]+-)?(carbon|neon|pro)|grok-(4\.[5-9]|[5-9]))/;

export const isStrong = (model: string): boolean => STRONG.test(model);

/**
 * Qwen thinks many times longer at its highest setting than one step below it, longer than anybody
 * waits in an interview. And with no freedom in its words it can go round in circles while it thinks,
 * which its makers warn of.
 */
export const thinksLong = (model: string): boolean => /qwen/i.test(model);

/** Cheap ones that read a picture well enough to remember what was on it. */
const CHEAP_EYES = /haiku|luna|lite|mini|nano|flash/;

/** The cheapest of the models that can see, for a text nobody is waiting for. */
export function cheapEyes(models: string[]): string[] {
  const cheap = models.filter((model) => CHEAP_EYES.test(model));
  return [...cheap, ...models.filter((model) => !cheap.includes(model))];
}
