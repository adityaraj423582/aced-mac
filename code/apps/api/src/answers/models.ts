import {
  type AiAccount,
  cheapEyes,
  type Extra,
  isStrong,
  listModels,
  modelMenu,
  priceOf,
  rankModels,
  toAiError,
  type Vendor,
} from '@aced/core/ai';
import {
  ANSWERING,
  keysFor,
  vendorOf,
  type Answering,
  type Plan,
  type PlanKey,
  type SavedKeys,
} from '../keys/keys';

/** The plan of an account: the pack bought last, while it lasts. */
export function planOf(paid: boolean, packId: unknown): Plan {
  if (!paid) return 'trial';
  return typeof packId === 'string' && packId.startsWith('pro') ? 'pro' : 'starter';
}

/**
 * Which models answer for a plan, in the companies' own names, as the price cards say. The newest
 * of each is taken from what the key can reach today. Companies with none of these answer every
 * plan with their usual ones.
 */
const ANSWERS: Record<Plan, RegExp[]> = {
  trial: [
    /(^|\/)claude-haiku-[\d.-]+$/,
    /(^|\/)gpt-[\d.]+-luna$/,
    /(^|\/)gemini-[\d.]+-flash$/,
    /(^|\/)gemini-[\d.]+-flash-lite$/,
  ],
  starter: [
    /(^|\/)claude-sonnet-[\d.-]+$/,
    /(^|\/)gpt-[\d.]+-sol$/,
    /(^|\/)gemini-[\d.]+-neon$/,
    /(^|\/)claude-haiku-[\d.-]+$/,
    /(^|\/)gpt-[\d.]+-terra$/,
    /(^|\/)gemini-[\d.]+-flash$/,
  ],
  pro: [
    /(^|\/)claude-fable-[\d.-]+$/,
    /(^|\/)gpt-[\d.]+-astra$/,
    /(^|\/)gemini-[\d.]+-carbon$/,
    /(^|\/)claude-opus-[\d.-]+$/,
    /(^|\/)gpt-[\d.]+-sol$/,
    /(^|\/)gemini-[\d.]+-neon$/,
  ],
};
/** Groq has no such steps, but one model that is well ahead of its others, so every plan gets it. */
const ON_GROQ = [/^qwen\/qwen[\d.]+-\d+b$/, /gpt-oss-120b$/, /gpt-oss-20b$/];
const KNOWN_ON_GROQ = ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'];
/** Names for when a company cannot say what it has. For the others their usual ones are known. */
const KNOWN: Partial<Record<Vendor['id'], Record<Plan, string[]>>> = {
  groq: { trial: KNOWN_ON_GROQ, starter: KNOWN_ON_GROQ, pro: KNOWN_ON_GROQ },
  anthropic: {
    trial: ['claude-haiku-5-5'],
    starter: ['claude-sonnet-5-6', 'claude-haiku-5-5'],
    pro: ['claude-fable-5-2', 'claude-opus-5-6'],
  },
};

const unique = (names: string[]) => [...new Set(names)];

/** The models of one key for one plan, best first, from the list of what it can reach. */
export function modelsFor(
  { vendor, model }: { vendor: Vendor; model?: string | undefined },
  plan: Plan,
  ids: string[],
): AiAccount['models'] {
  const listed = rankModels(
    {
      ...vendor,
      families: { ...vendor.families, answer: vendor.id === 'groq' ? ON_GROQ : ANSWERS[plan] },
      fallback: { ...vendor.fallback, answer: [] },
    },
    'answer',
    ids,
  );
  const answer = unique([
    ...(model ? [model] : []),
    ...(listed.length > 0
      ? listed
      : (ids.length === 0 && KNOWN[vendor.id]?.[plan]) || rankModels(vendor, 'answer', ids)),
  ]).slice(0, 4);
  const seeing = rankModels(vendor, 'vision', ids);
  return {
    answer,
    fast: rankModels(vendor, 'fast', ids).slice(0, 2),
    // What answers looks too, if it can. Otherwise the cheapest that can, not the best there is.
    vision: unique([
      ...answer.filter((name) => isStrong(name) || seeing.includes(name)),
      ...cheapEyes(seeing),
    ]).slice(0, 4),
  };
}

/** One backup stands behind all plans, with what Starter gets: good, and not the dearest there is. */
const BACKUP_AS: Plan = 'starter';

/** The automatic OpenRouter backup handles text only. Never let model ranking or a retry
 * promote a paid model, including when the model list is unavailable. */
export const FREE_BACKUP = 'z-ai/glm-5.3:free';
const freeRoute: Extra = {
  models: /./,
  fields: {
    provider: {
      only: ['Decart'],
      allow_fallbacks: false,
      data_collection: 'deny',
      zdr: true,
      max_price: { prompt: 0, completion: 0, request: 0 },
    },
  },
};

/** Managed interviews may not use the free Google project. Personal keys are separate. */
export function disabledForService(entry: PlanKey): boolean {
  return vendorOf(entry).id === 'gemini';
}

/** Keep the dashboard settings intact. Only eligible accounts take part in managed
 * interviews, including model discovery, readiness checks and all retries. */
export function interviewKeys(saved: SavedKeys): SavedKeys {
  const active = { ...saved };
  for (const place of ANSWERING) {
    const entry = active[place];
    if (entry && (disabledForService(entry) || vendorOf(entry).id === 'openrouter'))
      delete active[place];
  }
  return active;
}

/** What the owner can pick from in one place: what would be taken there by itself, then the rest. */
export function menuFor(vendor: Vendor, place: Answering, ids: string[]): string[] {
  const { answer } = modelsFor({ vendor }, place === 'backup' ? BACKUP_AS : place, ids);
  return unique([...answer.filter((id) => ids.includes(id)), ...modelMenu(vendor, ids)]);
}

const LIST_FRESH_MS = 3_600_000;
const LIST_RETRY_MS = 60_000;
/** The first answer of an instance waits no longer than this to learn what the keys can reach. */
const LIST_WAIT_MS = 1_200;

/** What the service asks for with every request, beyond what an app with its user's own key does. */
const OURS: Partial<Record<Vendor['id'], Extra[]>> = {
  // With the minute's allowance used up, a paid account may go on wherever Groq has room.
  groq: [{ models: /./, fields: { service_tier: 'auto' }, unless: /service_tier/ }],
  // Only with those who keep nothing and train on nothing, and of them the one that answers soonest.
  openrouter: [{ models: /./, fields: { provider: { data_collection: 'deny', sort: 'latency' } } }],
};

interface Listed {
  ids: string[];
  failed?: string;
}
type List = { at: number; result: Promise<Listed>; done?: Listed };
const NO_MODELS: AiAccount['models'] = { answer: [], fast: [], vision: [] };
/** A key that failed like this when it was last asked what it can reach will not answer either. */
const OUT_OF_ORDER = ['auth', 'billing', 'network', 'overloaded', 'timeout'];

/** One of the service's keys as the engine takes it, and the place it was saved in. */
export type ServiceAccount = AiAccount & { from: Answering };

/** The service's own AI keys, with the models each plan gets from them. */
export class ServiceKeys {
  private lists = new Map<string, List>();

  constructor(
    private saved: () => Promise<SavedKeys>,
    /** Where stand-ins for the companies answer, in tests. */
    private standIns?: string,
  ) {}

  private async available(): Promise<SavedKeys> {
    const allowed = { ...(await this.saved()) };
    for (const place of ANSWERING) {
      const entry = allowed[place];
      if (entry && disabledForService(entry)) delete allowed[place];
    }
    return allowed;
  }

  account(entry: PlanKey, models: AiAccount['models'] = NO_MODELS): AiAccount {
    const vendor = vendorOf(entry);
    const baseUrl = this.standIns
      ? `${this.standIns}/${vendor.id}`
      : (entry.url ?? vendor.baseUrl).replace(/\/+$/, '');
    const extra = [...(vendor.extra ?? []), ...(OURS[vendor.id] ?? [])];
    return { slot: 'main', vendor: { ...vendor, extra }, key: entry.key, baseUrl, models };
  }

  private list(entry: PlanKey, freshMs: number): List {
    const known = this.lists.get(entry.key);
    const keep = known?.done?.failed ? Math.min(LIST_RETRY_MS, freshMs) : freshMs;
    if (known && Date.now() - known.at < keep) return known;
    const result = listModels(this.account(entry)).then(
      (ids): Listed => ({ ids }),
      // What it could reach before is a better guess than nothing.
      (error): Listed => ({ ids: known?.done?.ids ?? [], failed: toAiError(error).kind }),
    );
    const list: List = { at: Date.now(), result, ...(known?.done ? { done: known.done } : {}) };
    void result.then((listed) => (list.done = listed));
    this.lists.set(entry.key, list);
    return list;
  }

  /** What a key can reach, asked now. */
  reach(entry: PlanKey): Promise<Listed> {
    return this.list(entry, 0).result;
  }

  private async soon(entry: PlanKey): Promise<string[]> {
    const list = this.list(entry, LIST_FRESH_MS);
    if (list.done) return list.done.ids;
    const late = new Promise<Listed>((resolve) =>
      setTimeout(() => resolve({ ids: [] }), LIST_WAIT_MS).unref(),
    );
    return (await Promise.race([list.result, late])).ids;
  }

  /** Who answers for each plan, first choice first, and the backup by itself. */
  async accounts(): Promise<Record<Answering, ServiceAccount[]>> {
    const saved = await this.available();
    const reach = new Map<string, string[]>();
    await Promise.all(
      ANSWERING.map(async (place) => {
        const entry = saved[place];
        if (entry) reach.set(entry.key, await this.soon(entry));
      }),
    );
    const answering = (from: Answering, entry: PlanKey, plan: Plan): ServiceAccount => {
      const ids = reach.get(entry.key) ?? [];
      const spare = from === 'backup';
      if (
        spare &&
        vendorOf(entry).id === 'openrouter' &&
        (!entry.model || entry.model.endsWith(':free'))
      ) {
        const account = this.account(entry, { answer: [FREE_BACKUP], fast: [], vision: [] });
        return { ...account, vendor: { ...account.vendor, extra: [freeRoute] }, from };
      }
      const model = pickedModel(spare ? entry : saved[plan], entry, ids);
      const models = modelsFor({ vendor: vendorOf(entry), model }, spare ? BACKUP_AS : plan, ids);
      return { ...this.account(entry, models), from };
    };
    const broken = ({ key }: AiAccount) =>
      OUT_OF_ORDER.includes(this.lists.get(key)?.done?.failed ?? '');
    const forPlan = (plan: Plan) => {
      const all = keysFor(saved, plan).map(({ from, entry }) => answering(from, entry, plan));
      const inTurn = [...all.filter((account) => !broken(account)), ...all.filter(broken)];
      return inTurn.map(
        (account, i): ServiceAccount => ({
          ...account,
          slot: i === 0 ? 'main' : 'backup',
          // Another company sees a question only when the first one is out of order, as the privacy
          // notice says. One that is only slow is helped by a key of its own company.
          ...(account.vendor.id !== inTurn[0]?.vendor.id ? { lastResort: true } : {}),
        }),
      );
    };
    return {
      trial: forPlan('trial'),
      starter: forPlan('starter'),
      pro: forPlan('pro'),
      backup: saved.backup ? [answering('backup', saved.backup, BACKUP_AS)] : [],
    };
  }

  /** Whether a plan can answer now. It asks the companies, which is free, and says which key fails. */
  async check(plan: Plan): Promise<{ ready: boolean; failed: { company: string; why: string }[] }> {
    const state = await Promise.all(
      keysFor(await this.available(), plan).map(async ({ entry }) => {
        const { failed } = await this.list(entry, LIST_RETRY_MS).result;
        const company = vendorOf(entry).id;
        // An own address need not have a list of its models.
        const counts = company !== 'custom' || ['auth', 'billing'].includes(failed ?? '');
        return { company, why: counts ? failed : undefined };
      }),
    );
    return {
      ready: state.some(({ why }) => !why),
      failed: state.flatMap(({ company, why }) => (why ? [{ company, why }] : [])),
    };
  }
}

/** The model the owner picked in one place, as far as the key of this one can answer with it. */
function pickedModel(picked: PlanKey | undefined, entry: PlanKey, ids: string[]) {
  if (vendorOf(entry).id === 'custom') return entry.model;
  const model = picked?.model;
  if (!model || ids.includes(model)) return model;
  return ids.length === 0 && entry === picked ? model : undefined;
}

/**
 * Whether an answer may be begun while the speaker might still carry on. Some of them are thrown
 * away, which is worth it with a model that costs little.
 */
export function mayStartEarly(accounts: AiAccount[]): boolean {
  const first = accounts[0]?.models.answer[0];
  return first !== undefined && !isStrong(first);
}

export type Task = 'answer' | 'classify' | 'code';
/** What a model is likely to write at most for each, thinking included. */
const WRITES: Record<Task, number> = { classify: 300, answer: 2_500, code: 8_000 };
const PICTURE_TOKENS = 3_000;
const READING_TOKENS = 4_000;

/**
 * What a task may cost, in millionths of a dollar. This much is held back from the day's budget
 * until the real cost is known, so it leans to the high side.
 */
export function mayCost(accounts: AiAccount[], task: Task, sentTokens: number, pictures = 0) {
  const { answer = [], fast = [], vision = [] } = accounts[0]?.models ?? {};
  const cost = (model: string | undefined, input: number, output: number) => {
    const price = priceOf(model ?? '', accounts[0]?.vendor.id);
    return input * price.input + output * price.output;
  };
  if (task === 'classify') return Math.ceil(cost(fast[0], sentTokens, WRITES.classify));
  const [first] = answer;
  const seen = pictures * PICTURE_TOKENS;
  const once = cost(first, sentTokens + seen, WRITES[task]);
  if (first && isStrong(first)) return Math.ceil(once);
  // The others have their work looked at a second time, and the screen read to them.
  return Math.ceil(once * 2 + (pictures ? cost(vision[0], seen, pictures * READING_TOKENS) : 0));
}
