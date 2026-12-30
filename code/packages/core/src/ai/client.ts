import type { TextKind } from '../index';
import {
  AiError,
  classifyHttp,
  explain,
  forLog,
  retryAfterMs,
  shortLabel,
  toAiError,
} from './errors';
import type { ModelUse, Usage } from './prices';
import { readReply, type StreamOutcome } from './stream';
import { thinksLong, type Effort, type Extra, type Vendor } from './vendors';

/** One AI key the user has given us, with the models that were proven to work with it. */
export interface AiAccount {
  slot: 'main' | 'backup';
  vendor: Vendor;
  key: string;
  baseUrl: string;
  /** Best first; the later ones are used when the first is rate-limited, retired or down. */
  models: { answer: string[]; fast: string[]; vision: string[] };
  /**
   * Kept for the day when the others are out of order: it is asked only once they have failed, and
   * never beside one that is merely slow.
   */
  lastResort?: boolean;
}

/** What to ask a model, independent of which company it belongs to. */
export interface ChatRequest {
  system?: string;
  user: string;
  /** Pictures as data URLs, in order. */
  images?: string[];
  /** Room for the visible answer AND any thinking the model does first. */
  maxTokens: number;
  temperature: number;
  effort: Effort;
  /** What the reply is, which decides what is cleaned out of it. */
  kind?: TextKind;
}

/** Who hears of a request besides the one who asked. */
export interface Watch {
  /** Called for every request that was paid for, including those that lost the race. */
  onUse?: (use: ModelUse) => void;
  /** What went wrong and what was done about it. Keys and questions are never passed to it. */
  log?: (message: string) => void;
}

// --- Request shapes ------------------------------------------------------------------

/**
 * How one model wants its request spelled. Companies disagree (max_tokens or
 * max_completion_tokens, temperature allowed or refused, which thinking levels exist) and change
 * their minds, so a refusal is read, the shape is adjusted and the request resent, and what was
 * learned is remembered for every later request to that model.
 */
interface Shape {
  maxKey: 'max_tokens' | 'max_completion_tokens';
  temperature: boolean;
  /** Position on each effort ladder below. */
  effortStep: number;
  /** A lower output limit the model insisted on. */
  maxCap?: number;
  /** Another Claude model may take over when a safety check stops this one. */
  standIn: boolean;
  /** The reply may be asked to say what it used. */
  usage: boolean;
}

const shapes = new Map<string, Shape>();

/** Settings tried in turn; null sends none and leaves the model at its default. */
const EFFORT_LADDER: Record<Effort, Array<string | null>> = {
  none: ['none', 'minimal', 'low', null],
  low: ['low', null],
  medium: ['medium', null],
  high: ['high', null],
};

const CLAUDE_LADDER: Record<Effort, Array<Record<string, unknown>>> = {
  // Thinking off where the model allows it, otherwise the least it accepts.
  none: [
    { thinking: { type: 'disabled' }, output_config: { effort: 'low' } },
    { thinking: { type: 'between_tools' }, output_config: { effort: 'low' } },
    { output_config: { effort: 'low' } },
    {},
  ],
  low: [{ output_config: { effort: 'low' } }, {}],
  medium: [{ output_config: { effort: 'medium' } }, {}],
  high: [{ output_config: { effort: 'high' } }, {}],
};

/** Claude models that cannot stop thinking; asking them to would only cost a refused request. */
const ALWAYS_THINKS = /^claude-((fable|mythos)-|opus-5-[5-9]|sonnet-5-[6-9])/;
const THINKS_BETWEEN = /^claude-sonnet-5-5/;
/** Never without a little thinking either, which it calls "low". */
const LOW_AT_LEAST = /gpt-oss/;
/**
 * Claude models with safety checks that now and then stop an ordinary question. Another model of
 * theirs then answers within the same request, instead of the user getting nothing.
 */
const HAS_STAND_IN = /^claude-((fable|mythos|opus)-5|sonnet-5-[5-9])/;
/** The least freedom for a model that thinks badly without any. */
const WARM = 0.6;
/** Models that think first are silent for long; this makes them start writing sooner. */
const START_NOW = '\n\nLatency-sensitive; begin your visible answer immediately.';

function shapeKey(account: AiAccount, model: string, effort: Effort): string {
  return `${account.vendor.id}|${account.baseUrl}|${model}|${effort}`;
}

function shapeFor(account: AiAccount, model: string, effort: Effort): Shape {
  const key = shapeKey(account, model, effort);
  const known = shapes.get(key);
  if (known) return known;
  const strict = account.vendor.strictParams?.test(model) ?? false;
  const claude = account.vendor.dialect === 'anthropic';
  const shape: Shape = {
    maxKey: strict ? 'max_completion_tokens' : 'max_tokens',
    temperature: !strict && !claude,
    effortStep:
      effort !== 'none'
        ? 0
        : (claude ? ALWAYS_THINKS : LOW_AT_LEAST).test(model)
          ? 2
          : claude && THINKS_BETWEEN.test(model)
            ? 1
            : 0,
    standIn: claude && HAS_STAND_IN.test(model),
    usage: true,
  };
  shapes.set(key, shape);
  return shape;
}

function effortLadder(
  account: AiAccount,
  model: string,
  effort: Effort,
): Array<Record<string, unknown>> {
  if (account.vendor.dialect === 'anthropic') return CLAUDE_LADDER[effort];
  const setting = account.vendor.effort;
  if (!setting?.models.test(model)) return [{}];
  return EFFORT_LADDER[effort].map((level) => {
    if (level === null) return {};
    return setting.style === 'reasoning'
      ? { reasoning: { effort: level } }
      : { reasoning_effort: level };
  });
}

/**
 * Adjusts the shape after a refusal. Returns false when there is nothing left to try.
 *
 * Refusals do not always name the setting (Google answers a bad thinking level with only "invalid
 * argument"), so an unexplained one drops the optional settings one at a time.
 */
function adapt(shape: Shape, message: string, effortSteps: number): boolean {
  const text = message.toLowerCase();
  if (/fallback/.test(text) && shape.standIn) {
    shape.standIn = false;
    return true;
  }
  if (/stream_options|include_usage/.test(text) && shape.usage) {
    shape.usage = false;
    return true;
  }
  const cap = /max(?:imum)?[_ ](?:completion_)?(?:output_)?tokens?.{0,120}?(\d{3,6})/.exec(text);
  if (
    cap &&
    /less than|at most|exceed|maximum|too (large|high|many)|<=/.test(text) &&
    !shape.maxCap
  ) {
    shape.maxCap = Number(cap[1]);
    return true;
  }
  if (/max_completion_tokens/.test(text) && shape.maxKey === 'max_tokens') {
    shape.maxKey = 'max_completion_tokens';
    return true;
  }
  if (
    /max_completion_tokens/.test(text) &&
    /unknown|unrecognized|unexpected|extra|not permitted/.test(text)
  ) {
    if (shape.maxKey === 'max_completion_tokens') {
      shape.maxKey = 'max_tokens';
      return true;
    }
  }
  if (/temperature|top_p|sampling/.test(text) && shape.temperature) {
    shape.temperature = false;
    return true;
  }
  if (shape.effortStep < effortSteps - 1) {
    shape.effortStep += 1;
    return true;
  }
  if (shape.temperature) {
    shape.temperature = false;
    return true;
  }
  return false;
}

function buildBody(
  account: AiAccount,
  model: string,
  request: ChatRequest,
  shape: Shape,
  counted: boolean,
): Record<string, unknown> {
  const effort = effortLadder(account, model, request.effort)[shape.effortStep] ?? {};
  const { maxTokens } = request;

  const pictures = request.images ?? [];
  if (account.vendor.dialect === 'anthropic') {
    const blocks = pictures.flatMap((picture) => {
      const image = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(picture);
      return image
        ? [{ type: 'image', source: { type: 'base64', media_type: image[1], data: image[2] } }]
        : [];
    });
    const hurry = request.kind === 'answer' && request.effort === 'low' ? START_NOW : '';
    return {
      model,
      max_tokens: maxTokens,
      stream: true,
      // The system prompt is the same for every question, so it is cached and read back faster.
      ...(request.system
        ? {
            system: [
              {
                type: 'text',
                text: request.system + hurry,
                cache_control: { type: 'ephemeral' },
              },
            ],
          }
        : {}),
      messages: [
        {
          role: 'user',
          content: blocks.length ? [...blocks, { type: 'text', text: request.user }] : request.user,
        },
      ],
      ...(shape.standIn ? { fallbacks: 'default' } : {}),
      ...effort,
    };
  }

  const user = pictures.length
    ? [
        { type: 'text', text: request.user },
        ...pictures.map((url) => ({
          type: 'image_url',
          image_url: account.vendor.imageAsString ? url : { url },
        })),
      ]
    : request.user;
  const warm = thinksLong(model) && request.effort !== 'none';
  const temperature = warm ? Math.max(WARM, request.temperature) : request.temperature;
  return {
    model,
    messages: [
      ...(request.system ? [{ role: 'system', content: request.system }] : []),
      { role: 'user', content: user },
    ],
    stream: true,
    ...(counted && shape.usage ? { stream_options: { include_usage: true } } : {}),
    [shape.maxKey]: maxTokens,
    ...(shape.temperature ? { temperature } : {}),
    ...effort,
    ...Object.assign({}, ...extras(account, model, request.effort).map(({ fields }) => fields)),
  };
}

export function authHeaders(account: Pick<AiAccount, 'vendor' | 'key'>): Record<string, string> {
  if (account.vendor.dialect === 'anthropic') {
    return { 'x-api-key': account.key, 'anthropic-version': '2026-10-21' };
  }
  return { Authorization: `Bearer ${account.key}` };
}

/** Output limits that a key's own allowance has set. Another key of the same company has its own. */
const keyCaps = new Map<string, number>();
/** Settings that an account may not have, by its key. */
const refusedExtras = new Set<string>();
const extraKey = (account: AiAccount, { fields }: Extra): string =>
  `${accountKey(account)}|${Object.keys(fields).join()}`;

/** The company's own settings that go along with a request to this model. */
const extras = (account: AiAccount, model: string, effort: Effort): Extra[] =>
  (account.vendor.extra ?? []).filter(
    (extra) =>
      extra.models.test(model) &&
      !(extra.thinking && effort === 'none') &&
      !refusedExtras.has(extraKey(account, extra)),
  );

/** Below this a reply is too short to be worth asking for. */
const MIN_OUTPUT_TOKENS = 200;

/**
 * Reads a refusal such as Groq's "Request too large ... on output tokens per minute (OTPM): Limit
 * 1000, Requested 2600 ... reduce max_tokens" and returns the output limit to retry with, or null
 * when the refusal is about something else. A free key's only model that can read a screenshot is
 * limited like this, and without the retry Code mode can never work on it.
 *
 * "Requested" is the company's own estimate, not the limit that was sent, so the new limit is
 * scaled by the same ratio, with a little to spare.
 */
export function smallerOutput(body: string, sent: number): number | null {
  if (!/output tokens|reduce max_tokens|max_tokens/i.test(body) || !/too large|exceed/i.test(body))
    return null;
  const numbers = /limit:?\s*(\d+)\D{1,40}requested:?\s*(\d+)/i.exec(body);
  if (!numbers) return null;
  const limit = Number(numbers[1]);
  const requested = Number(numbers[2]);
  if (!(limit > 0) || !(requested > limit)) return null;
  const cap = Math.floor(sent * (limit / requested) * 0.9);
  return cap >= MIN_OUTPUT_TOKENS && cap < sent ? cap : null;
}

/** Enough to walk past every optional setting on the longest ladder. */
const MAX_SHAPE_TRIES = 6;

/** What a picture counts at most, whichever company looks at it. */
const PICTURE_TOKENS = 3_000;
/** Thinking a cancelled request may have done before anything was seen of it. */
const UNSEEN_TOKENS = 300;

/** A careful guess at what a request used whose company did not say. */
function guessUsage(request: ChatRequest, written: number): Usage {
  const sent = (request.system ?? '').length + request.user.length;
  return {
    input: Math.ceil(sent / 3) + (request.images?.length ?? 0) * PICTURE_TOKENS,
    output: Math.ceil(written / 3) + (request.effort === 'none' ? 0 : UNSEEN_TOKENS),
  };
}

/** Why a reply ended although there was more to say. */
const RAN_OUT = /^(length|max_tokens|max_output_tokens|model_context_window_exceeded)$/i;

/** One request to one model, adjusting its spelling until it is accepted. Throws AiError. */
export async function streamOnce(
  account: AiAccount,
  model: string,
  request: ChatRequest,
  signal: AbortSignal,
  onText: (text: string) => void,
  { onUse, log }: Watch = {},
): Promise<StreamOutcome> {
  const path = account.vendor.dialect === 'anthropic' ? '/messages' : '/chat/completions';
  const steps = effortLadder(account, model, request.effort).length;
  const capKey = `${modelKey(account, model)}|${request.effort}`;
  let written = 0;
  const count = (text: string) => {
    written += text.length;
    onText(text);
  };
  const used = (usage?: Usage) =>
    onUse?.({
      vendor: account.vendor.id,
      model,
      ...(usage ?? guessUsage(request, written)),
      estimated: !usage,
    });

  for (let attempt = 1; ; attempt += 1) {
    // Copied, so two requests in flight cannot change each other's shape halfway.
    const shape = { ...shapeFor(account, model, request.effort) };
    const sent = Math.min(
      request.maxTokens,
      shape.maxCap ?? Infinity,
      keyCaps.get(capKey) ?? Infinity,
    );
    let res: Response;
    try {
      res = await fetch(account.baseUrl + path, {
        method: 'POST',
        headers: {
          ...authHeaders(account),
          'Content-Type': 'application/json',
          ...(shape.standIn ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
        },
        body: JSON.stringify(
          buildBody(account, model, { ...request, maxTokens: sent }, shape, onUse !== undefined),
        ),
        signal,
        // A redirect would resend the key to wherever it points.
        redirect: 'error',
      });
    } catch (error) {
      // Cancelled while it was being worked on: that is paid for all the same.
      if (signal.aborted) used();
      throw error;
    }
    noteAllowance(account, model, res.headers);
    if (res.ok) {
      let outcome: StreamOutcome;
      try {
        outcome = await readReply(account.vendor, res, count, request.kind);
      } catch (error) {
        used();
        throw error;
      }
      used(outcome.usage);
      if (!outcome.emitted) {
        const reason = outcome.finishReason ?? 'none';
        if (/refus|content_filter|safety/i.test(reason)) {
          throw new AiError('refused', `declined (${reason})`);
        }
        // Reasoning models can spend the whole budget thinking and say nothing.
        throw new AiError('empty', `empty reply (${reason})`);
      }
      if (RAN_OUT.test(outcome.finishReason ?? ''))
        throw new AiError('cut', `stopped at its limit (${String(outcome.finishReason)})`);
      return outcome;
    }

    const body = await res.text().catch(() => '');
    // Asked for more output than the key may have in a minute: not a busy moment to wait out but a
    // request that can never pass as it is. Ask for less, in proportion, and remember it.
    const cap = smallerOutput(body, sent);
    if (cap !== null && attempt < MAX_SHAPE_TRIES) {
      keyCaps.set(capKey, cap);
      log?.(
        `${account.vendor.id} ${model}: output limited to ${String(cap)} tokens, the key allows no more a minute`,
      );
      continue;
    }
    const unwanted =
      [400, 403, 422].includes(res.status) &&
      extras(account, model, request.effort).find(({ unless }) => unless?.test(body));
    if (unwanted) {
      refusedExtras.add(extraKey(account, unwanted));
      log?.(`${account.vendor.id}: this key does without ${Object.keys(unwanted.fields).join()}`);
      continue;
    }
    const error = classifyHttp(res.status, body, retryAfterMs(res.headers.get('retry-after')));
    const changed =
      error.kind === 'request' && attempt < MAX_SHAPE_TRIES && adapt(shape, body, steps);
    if (!changed) throw error;
    shapes.set(shapeKey(account, model, request.effort), shape);
    log?.(`${account.vendor.id} ${model}: adjusted the request after ${forLog(error)}`);
  }
}

/** The whole reply as text. */
export async function completeOnce(
  account: AiAccount,
  model: string,
  request: ChatRequest,
  signal: AbortSignal,
  watch?: Watch,
): Promise<string> {
  let text = '';
  await streamOnce(account, model, request, signal, (part) => (text += part), watch);
  return text.trim();
}

// --- Allowance ---------------------------------------------------------------------------

/**
 * What a key may still send this minute, as its company last reported it. Free and starter tiers
 * are small enough (8,000 tokens a minute is common) that the size of a request has to be chosen
 * with this in mind, not discovered through a refusal.
 */
interface Allowance {
  /** Tokens a minute. */
  limit: number;
  remaining: number;
  /** When `remaining` was reported, epoch ms. */
  at: number;
}

const allowances = new Map<string, Allowance>();

function noteAllowance(account: AiAccount, model: string, headers: Headers): void {
  const limit = Number(headers.get('x-ratelimit-limit-tokens'));
  // A missing header would read as 0, which means "nothing left" and is a different thing.
  const remaining = Number(headers.get('x-ratelimit-remaining-tokens') ?? 'NaN');
  if (!Number.isFinite(limit) || !Number.isFinite(remaining) || limit <= 0 || remaining < 0) return;
  allowances.set(modelKey(account, model), { limit, remaining, at: Date.now() });
}

/**
 * The per-minute token limit of `model` and how much of it is free now, or undefined when the
 * company has not said (nothing asked yet, or it does not report one). Limits refill steadily, so
 * what was left at the last reply has grown by the time since.
 */
export function tokenAllowance(
  account: AiAccount,
  model: string,
): { limit: number; available: number } | undefined {
  const known = allowances.get(modelKey(account, model));
  if (!known) return undefined;
  const refilled = known.remaining + (known.limit * (Date.now() - known.at)) / 60_000;
  return { limit: known.limit, available: Math.round(Math.min(known.limit, refilled)) };
}

// --- Health ----------------------------------------------------------------------------

const RATE_COOLDOWN_MS = 60_000;
const MAX_RATE_COOLDOWN_MS = 300_000;
const ACCOUNT_COOLDOWN_MS = 300_000;
const MODEL_COOLDOWN_MS = 600_000;
const TROUBLE_COOLDOWN_MS = 20_000;
/** A company that stays out of order is asked ever more rarely, down to this. */
const MAX_TROUBLE_COOLDOWN_MS = 300_000;

/** Account or model -> epoch ms until which it is tried last. */
const coolingUntil = new Map<string, number>();
/** Model -> how often in a row it was in trouble. */
const troubles = new Map<string, number>();
/** Recent times to the first line, per model, for deciding when one is unusually slow. */
const firstLineMs = new Map<string, number[]>();

/** Why each account last failed, to explain a switch to the backup. */
const lastFailure = new Map<string, AiError>();

const accountKey = (account: AiAccount): string =>
  `${account.vendor.id}|${account.baseUrl}|${account.key}`;
const modelKey = (account: AiAccount, model: string): string => `${accountKey(account)}|${model}`;

/** Forgets every failure and timing; called when keys change. */
export function resetHealth(): void {
  coolingUntil.clear();
  troubles.clear();
  allowances.clear();
  keyCaps.clear();
  refusedExtras.clear();
  firstLineMs.clear();
  lastFailure.clear();
}

function cooling(account: AiAccount, model: string): boolean {
  const now = Date.now();
  return (
    (coolingUntil.get(accountKey(account)) ?? 0) > now ||
    (coolingUntil.get(modelKey(account, model)) ?? 0) > now
  );
}

function noteFailure(account: AiAccount, model: string, error: AiError): void {
  const rest = (key: string, ms: number): void => void coolingUntil.set(key, Date.now() + ms);
  lastFailure.set(accountKey(account), error);
  switch (error.kind) {
    case 'auth':
    case 'billing':
      rest(accountKey(account), ACCOUNT_COOLDOWN_MS);
      break;
    case 'rate':
      rest(
        modelKey(account, model),
        Math.min(MAX_RATE_COOLDOWN_MS, Math.max(5_000, error.retryAfterMs ?? RATE_COOLDOWN_MS)),
      );
      break;
    case 'model':
    case 'vision':
    case 'request':
      rest(modelKey(account, model), MODEL_COOLDOWN_MS);
      break;
    case 'overloaded':
    case 'network':
    case 'timeout': {
      const key = modelKey(account, model);
      // Questions that fail side by side count once.
      if ((coolingUntil.get(key) ?? 0) > Date.now()) break;
      const before = troubles.get(key) ?? 0;
      troubles.set(key, before + 1);
      rest(key, Math.min(MAX_TROUBLE_COOLDOWN_MS, TROUBLE_COOLDOWN_MS * 2 ** before));
      break;
    }
    case 'empty':
    case 'cut':
    case 'refused':
      break; // About this question, not about the model's health.
  }
}

/** It answers: whatever was wrong is over. `ms` is null when its speed says nothing. */
function noteFirstLine(account: AiAccount, model: string, ms: number | null): void {
  const key = modelKey(account, model);
  if (ms !== null) firstLineMs.set(key, [...(firstLineMs.get(key) ?? []), ms].slice(-8));
  troubles.delete(key);
  coolingUntil.delete(key);
  coolingUntil.delete(accountKey(account));
  lastFailure.delete(accountKey(account));
}

/** A model told to think longer is silent for longer, and that is no sign of trouble. */
const THINKS_LONGER: Effort[] = ['medium', 'high'];

const BACKUP_AFTER_DEFAULT_MS = 4_000;
const BACKUP_AFTER_MIN_MS = 3_000;
const BACKUP_AFTER_MAX_MS = 8_000;

/** How long to wait for `model` before the backup is started alongside it. */
function backupAfterMs(account: AiAccount, model: string): number {
  const times = [...(firstLineMs.get(modelKey(account, model)) ?? [])].sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  if (median === undefined) return BACKUP_AFTER_DEFAULT_MS;
  return Math.min(BACKUP_AFTER_MAX_MS, Math.max(BACKUP_AFTER_MIN_MS, median * 2.5));
}

// --- The chain -------------------------------------------------------------------------

/** One model that may answer, in the order they should be tried. */
interface Contender {
  account: AiAccount;
  model: string;
  /** Started this long after the first request if nothing has been shown yet. */
  afterMs?: number;
}

/** Which model answered, and why it was not the first choice. */
export interface Winner {
  account: AiAccount;
  model: string;
  /** Set when the first choice failed or was too slow. */
  instead?: { account: AiAccount; reason: string };
}

export interface AskOptions extends Watch {
  accounts: AiAccount[];
  role: 'answer' | 'vision';
  request: ChatRequest;
  /** Budget for the FIRST words across the whole chain. */
  timeoutMs: number;
  /** Start slower contenders alongside a stalled one, instead of only after it fails. */
  hedge: boolean;
  signal: AbortSignal;
  onText: (text: string) => void;
  /** A reply broke off halfway and another model is starting again from the top. */
  onRestart?: () => void;
}

/** A finished answer may run on past the first-words budget, but not for ever. */
const HARD_LIMIT_MS = 120_000;

/** Those of a last resort behind the others, each in the order they had. */
const lastResortLast = (some: Contender[]): Contender[] => [
  ...some.filter(({ account }) => !account.lastResort),
  ...some.filter(({ account }) => account.lastResort),
];

/**
 * Main model, then the backup key's model, then each key's second model, and so on. A last resort
 * comes after all of them.
 */
function contenders(options: AskOptions): {
  wanted?: Contender;
  queue: Contender[];
  /** Without a word until then, the others are given up and the last resort gets its turn. */
  giveUpMs?: number;
} {
  const rows = options.accounts.map((account) => ({
    account,
    models: account.models[options.role].slice(0, 3),
  }));
  const depth = Math.max(0, ...rows.map((row) => row.models.length));
  const list: Contender[] = [];
  for (let level = 0; level < depth; level += 1) {
    for (const row of rows) {
      const model = row.models[level];
      if (model) list.push({ account: row.account, model });
    }
  }
  // Anything recently refused goes last rather than away: if it is all there is, it is tried.
  const ready = list.filter((c) => !cooling(c.account, c.model));
  const resting = list.filter((c) => cooling(c.account, c.model));
  const ordered = [...lastResortLast(ready), ...lastResortLast(resting)];

  const first = ordered[0];
  if (!first) return { queue: [] };
  const { hedge } = first.account.vendor;
  const sameAgain: Contender[] =
    options.hedge && hedge?.models.test(first.model) ? [{ ...first, afterMs: hedge.ms }] : [];
  // Without hedging a slow reply is expected, so only a hung one brings in the next contender.
  const patience = THINKS_LONGER.includes(options.request.effort) ? 2 : 1;
  const wait = options.hedge
    ? backupAfterMs(first.account, first.model) * patience
    : options.timeoutMs / 2;
  const keptBack = !first.account.lastResort && ordered.some((c) => c.account.lastResort);
  const giveUpMs = keptBack ? Math.min(wait * 2, options.timeoutMs / 2) : undefined;
  const joins = (c: Contender) => !c.account.lastResort && wait < (giveUpMs ?? Infinity);
  const rest = ordered
    .slice(1)
    .map((c, index) => (index === 0 && joins(c) ? { ...c, afterMs: wait } : c));
  return {
    wanted: list[0],
    queue: [first, ...sameAgain, ...rest],
    ...(giveUpMs !== undefined ? { giveUpMs } : {}),
  };
}

/** Whether `failed` failing like this means `other` is bound to fail the same way. */
function sameFate(failed: Contender, error: AiError, other: Contender): boolean {
  if (other.account !== failed.account) return false;
  if (error.kind === 'auth' || error.kind === 'billing') return true;
  if (error.kind === 'overloaded' || error.kind === 'network' || error.kind === 'timeout')
    return false;
  return other.model === failed.model;
}

/**
 * Asks the chain and streams whichever model answers first.
 *
 * Contenders start one at a time: the next one as soon as everything running has failed, or
 * earlier if the running one is unusually slow. The first to produce a line is shown and the rest
 * are cancelled, so a stalled or broken main key costs seconds, not the question. A last resort is
 * the exception: it is never started beside another, so those that stay silent are cancelled first.
 */
export function ask(options: AskOptions): Promise<Winner> {
  const { wanted, queue, giveUpMs } = contenders(options);
  if (!wanted) {
    return Promise.reject(
      new AiError(
        'request',
        options.accounts.length === 0
          ? 'No AI key yet. Click Keys and paste one.'
          : 'Neither AI key has a model that can do this. Click Keys and add one that can.',
      ),
    );
  }

  return new Promise<Winner>((resolve, reject) => {
    const started = Date.now();
    const controllers = new Set<AbortController>();
    const timers = new Set<NodeJS.Timeout>();
    const failures: Array<{ contender: Contender; error: AiError }> = [];
    let next = 0;
    const running = new Set<Contender>();
    let winner: Contender | null = null;
    let settled = false;
    let restarted = false;
    let retriedAlone = false;

    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      for (const controller of controllers) controller.abort();
      options.signal.removeEventListener('abort', onCancel);
      action();
    };
    const onCancel = (): void => finish(() => reject(options.signal.reason));
    if (options.signal.aborted) return onCancel();
    options.signal.addEventListener('abort', onCancel);

    const later = (ms: number, action: () => void): void => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        action();
      }, ms);
      timers.add(timer);
    };

    const fail = (): void => finish(() => reject(chainError(options, failures)));

    const launch = (): void => {
      const contender = queue[next];
      if (!contender || settled) return;
      next += 1;
      running.add(contender);
      const { account, model } = contender;
      const controller = new AbortController();
      controllers.add(controller);
      const from = Date.now();
      let mine = false;

      const onText = (text: string): void => {
        if (settled || controller.signal.aborted || (winner !== null && !mine)) return;
        if (!mine) {
          mine = true;
          winner = contender;
          for (const other of running) {
            if (other === contender) break;
            // Asked earlier and still silent: the next questions do not wait for it again.
            if (other.account !== account || other.model !== model)
              noteFailure(other.account, other.model, new AiError('timeout', 'overtaken'));
          }
          for (const other of controllers) if (other !== controller) other.abort();
          noteFirstLine(
            account,
            model,
            THINKS_LONGER.includes(options.request.effort) ? null : Date.now() - from,
          );
        }
        options.onText(text);
      };

      const signal = AbortSignal.any([options.signal, controller.signal]);
      streamOnce(account, model, options.request, signal, onText, options).then(
        () => {
          running.delete(contender);
          controllers.delete(controller);
          if (!mine || settled) return;
          const served: Winner = { account, model };
          if (account !== wanted.account || model !== wanted.model) {
            const label = wanted.account.vendor.label;
            const why =
              failures.find((f) => f.contender.account === wanted.account)?.error ??
              lastFailure.get(accountKey(wanted.account));
            served.instead = {
              account: wanted.account,
              reason: why ? explain(why, label) : `${shortLabel(label)}: slow`,
            };
          }
          finish(() => resolve(served));
        },
        (err: unknown) => {
          running.delete(contender);
          controllers.delete(controller);
          if (settled || controller.signal.aborted) return; // Cancelled loser.
          const error = toAiError(err);
          noteFailure(account, model, error);
          failures.push({ contender, error });
          options.log?.(`${account.slot} ${account.vendor.id} ${model}: ${forLog(error)}`);
          // Another try would end at the same place, and what is on screen is right as far as it goes.
          if (error.kind === 'cut')
            return finish(() =>
              reject(new AiError('cut', `${explain(error, account.vendor.label)}. Ask again.`)),
            );

          if (mine) {
            // Half an answer is on screen. Start again cleanly on the next model, once.
            if (restarted || !options.onRestart) return fail();
            restarted = true;
            let another = queue
              .slice(next)
              .findIndex((c) => c.account !== account || c.model !== model);
            if (another < 0) {
              queue.push({ account, model });
              another = queue.length - 1 - next;
            }
            winner = null;
            next += another;
            options.onRestart();
            return launch();
          }
          if (winner !== null || running.size > 0) return;
          while (next < queue.length && sameFate(contender, error, queue[next]!)) next += 1;
          if (next < queue.length) return launch();
          // Out of contenders. A dropped connection or a hiccup deserves one more go.
          const brief =
            error.kind === 'network' || error.kind === 'overloaded' || error.kind === 'empty';
          if (brief && !retriedAlone) {
            retriedAlone = true;
            queue.push({ account, model });
            return later(300, launch);
          }
          fail();
        },
      );
    };

    launch();
    for (const contender of queue) {
      if (contender.afterMs === undefined) continue;
      later(contender.afterMs, () => {
        if (!settled && winner === null && queue[next] === contender) launch();
      });
    }
    const silent = (): AiError =>
      new AiError('timeout', `nothing after ${String(Math.round((Date.now() - started) / 1000))}s`);
    if (giveUpMs !== undefined)
      later(giveUpMs, () => {
        const turn = queue.findIndex((c, index) => index >= next && c.account.lastResort);
        const asked = [...running].some((c) => c.account.lastResort);
        if (settled || winner !== null || asked || turn < 0) return;
        for (const contender of running) {
          const error = silent();
          noteFailure(contender.account, contender.model, error);
          failures.push({ contender, error });
          options.log?.(`${contender.account.vendor.id} ${contender.model}: given up`);
        }
        for (const controller of controllers) controller.abort();
        running.clear();
        controllers.clear();
        // What has not been asked yet stays behind it, in case it fails too.
        queue.splice(next, 0, ...queue.splice(turn, 1));
        launch();
      });
    later(options.timeoutMs, () => {
      if (winner !== null) return;
      for (const contender of running) failures.push({ contender, error: silent() });
      fail();
    });
    later(Math.max(HARD_LIMIT_MS, options.timeoutMs), fail);
  });
}

/** Says what failed on each key, in plain words. */
function chainError(
  options: AskOptions,
  failures: Array<{ contender: Contender; error: AiError }>,
): AiError {
  const lines: string[] = [];
  for (const account of options.accounts) {
    const mine = failures.filter((f) => f.contender.account === account);
    const last =
      mine.find((f) => f.error.kind === 'auth' || f.error.kind === 'billing') ?? mine.at(-1);
    if (!last) continue;
    lines.push(
      explain(last.error, account.vendor.label) + (account.slot === 'backup' ? ' (backup).' : '.'),
    );
  }
  if (options.accounts.length < 2) lines.push('Add a backup AI key in Keys.');
  const kind = failures.at(-1)?.error.kind ?? 'timeout';
  // When every refusal was a limit, the soonest any of them says it is over is when to try again.
  const waits = failures.map((f) => (f.error.kind === 'rate' ? f.error.retryAfterMs : undefined));
  const retryAfterMs =
    failures.length > 0 && waits.every((ms) => ms !== undefined)
      ? Math.min(...(waits as number[]))
      : undefined;
  return new AiError(kind, lines.join(' ') || 'No AI answered in time.', { retryAfterMs });
}
