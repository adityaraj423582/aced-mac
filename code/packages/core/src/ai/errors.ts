/** What went wrong with an AI request, in terms that decide what to do next. */
export type FailureKind =
  /** The company rejected the key. */
  | 'auth'
  /** The account has no credit or has hit its spending limit. */
  | 'billing'
  /** Too many requests for now, or this model has no allowance on this plan. */
  | 'rate'
  /** The model does not exist, was retired, or is not available to this key. */
  | 'model'
  /** The company's servers are overloaded or failing. */
  | 'overloaded'
  /** No connection, or the connection dropped. */
  | 'network'
  /** Nothing arrived in time. */
  | 'timeout'
  /** The model finished without writing anything. */
  | 'empty'
  /** It wrote until its room ran out: what is there is good, the rest is missing. */
  | 'cut'
  /** The model declined to answer. */
  | 'refused'
  /** The model cannot look at pictures. */
  | 'vision'
  /** The request itself was not accepted. */
  | 'request';

export class AiError extends Error {
  readonly kind: FailureKind;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;
  /** The company's short name for it, such as "rate_limit_exceeded". */
  readonly code: string | undefined;

  constructor(
    kind: FailureKind,
    message: string,
    options: { status?: number; retryAfterMs?: number; code?: string } = {},
  ) {
    super(message);
    this.name = 'AiError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.code = options.code;
  }
}

/** Whether a reply was still being written when its room ran out. */
export const isCut = (error: unknown): boolean => error instanceof AiError && error.kind === 'cut';

/** What a log may say of it. The company's own sentence stays out: it can repeat what was asked. */
export const forLog = (error: AiError): string =>
  [
    error.kind,
    error.status === undefined ? `(${error.message.slice(0, 80)})` : `HTTP ${String(error.status)}`,
    error.code,
  ]
    .filter(Boolean)
    .join(' ');

const BILLING =
  /insufficient[_ ](quota|balance|funds|credits?)|credit balance|no credits|out of credits|not enough credits|purchase credits|payment required|billing (hard )?limit|spend(ing)? limit|requires? (more )?credits|account.{0,20}(suspended|arrears)/i;
const BAD_KEY =
  /(invalid|incorrect|wrong|missing|expired|revoked|unauthori[sz]ed).{0,30}(api[ _-]?key|x-api-key|authentication|credential|token)|api[ _-]?key.{0,40}(invalid|incorrect|not valid|expired|revoked|not found)|pass a valid api key|authentication fails|no auth credentials/i;
const NO_MODEL =
  /model.{0,80}(not found|does not exist|not exist|no longer|decommission|deprecat|retired|not available|unavailable|unsupported|not supported|not have access|no access)|(unknown|invalid|no such) model|not a valid model/i;
const NO_VISION =
  /(image|vision|multimodal|image_url).{0,60}(not support|unsupported|not allowed|not accept|cannot|can't|invalid)|(not support|unsupported|does not accept|no endpoints found that support).{0,60}(image|vision|multimodal)|content must be a string/i;

/** "12", "1.5", or an HTTP date -> milliseconds. */
export function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

/**
 * Turns an HTTP failure into a kind.
 *
 * The status alone is not enough: xAI and Google answer a wrong key with 400, OpenAI reports an
 * empty balance as 429, and Google uses that same 429 wording for one model having no free quota.
 */
export function classifyHttp(status: number, body: string, retryAfter?: number): AiError {
  const text = body.replace(/\s+/g, ' ').slice(0, 600);
  const make = (kind: FailureKind): AiError =>
    new AiError(kind, `HTTP ${String(status)} ${detailOf(body)}`.trim(), {
      status,
      retryAfterMs: retryAfter,
      code: codeOf(body),
    });

  if (status === 402 || BILLING.test(text)) return make('billing');
  if (status === 401) return make('auth');
  if ((status === 400 || status === 403) && BAD_KEY.test(text)) return make('auth');
  if ([400, 404, 415, 422].includes(status) && NO_VISION.test(text)) return make('vision');
  if (
    status === 404 ||
    ((status === 400 || status === 403 || status === 410) && NO_MODEL.test(text))
  ) {
    return make('model');
  }
  if (status === 403) return make('auth');
  if (status === 429) return make('rate');
  // 498 is Groq's own: no room for it at this moment.
  if (status === 408 || status === 498 || status >= 500) return make('overloaded');
  return make('request');
}

/** The short names in an error body. Anything with a space in it is a sentence and is left out. */
function codeOf(body: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(body);
    const root = (Array.isArray(parsed) ? parsed[0] : parsed) as Record<string, unknown>;
    const inner = root.error;
    const error = typeof inner === 'object' && inner ? (inner as Record<string, unknown>) : root;
    const names = ['type', 'code', 'status', 'param']
      .map((name) => error[name])
      .filter((name): name is string => typeof name === 'string' && /^[\w.[\]-]{2,60}$/.test(name));
    return [...new Set(names)].join(' ') || undefined;
  } catch {
    return undefined;
  }
}

/** The human part of an error body, whatever shape the company uses. */
export function detailOf(body: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    const root = Array.isArray(parsed) ? (parsed[0] as unknown) : parsed;
    const message = findMessage(root);
    if (message) return message.replace(/\s+/g, ' ').slice(0, 200);
  } catch {
    // Not JSON.
  }
  return body
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

function findMessage(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  for (const name of ['message', 'detail', 'error']) {
    const found = record[name];
    if (typeof found === 'string' && found) return found;
    const nested = findMessage(found);
    if (nested) return nested;
  }
  return null;
}

/** Any thrown value as an AiError. */
export function toAiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  const message = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  if (name === 'TimeoutError' || name === 'AbortError')
    return new AiError('timeout', 'no reply in time');
  return new AiError('network', message || 'connection failed');
}

/** A few plain words for the user: "Claude: no credit left". */
export function explain(error: AiError, label: string): string {
  const words: Record<FailureKind, string> = {
    auth: 'key not accepted',
    billing: 'no credit left',
    rate: 'limit reached for now',
    model: 'model not available to this key',
    overloaded: 'busy right now',
    network: 'no connection',
    timeout: 'no reply in time',
    empty: 'empty reply',
    cut: 'the answer got too long and stops early',
    refused: 'declined to answer',
    vision: 'cannot read pictures',
    request: `request not accepted (${error.message})`,
  };
  // Claude's strongest models are only for accounts that keep their requests for 30 days.
  const why =
    ['request', 'model'].includes(error.kind) && /retention/i.test(error.message)
      ? 'this model needs 30-day data retention, which is off for this account'
      : words[error.kind];
  return `${shortLabel(label)}: ${why}`;
}

/** "Claude (Anthropic)" -> "Claude". */
export function shortLabel(label: string): string {
  return label.split(' (')[0] ?? label;
}
