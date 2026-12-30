import { type AiAccount, authHeaders, completeOnce } from './client';
import { AiError, classifyHttp, explain, isCut, shortLabel, toAiError } from './errors';
import { statePrice } from './prices';
import { modelMenu, modelName, rankModels, type Vendor } from './vendors';

/** Outcome of checking one key. Only "invalid" keys are refused; the rest are saved. */
export interface KeyCheck {
  verdict: 'valid' | 'invalid' | 'unverified';
  message: string;
}

export interface AiKeyCheck extends KeyCheck {
  models: AiAccount['models'];
  /** Every chat model the key can reach, for the Model menu. */
  all: string[];
}

const LIST_TIMEOUT_MS = 9_000;
const TRY_TIMEOUT_MS = 8_000;

/** How many models of each kind are tried before giving up. */
const MAX_TRIES = 4;

/** A small real picture (a "7" on white), to prove a model can see. */
const TEST_IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAAAAADAXy3SAAAAeklEQVR42u3YwQ3AIAxD0b//0ukIBan+BckZwO/AwQlMeChQoECBDwDepkCB/4EFPQfgAHMvEH/kNIAD5PoAB8g1Gg6Q62QcYO4FlvNPBXCA3OqIA+SWXxxg7gW28k8EcIDcjYYD5K5MHCB3J+MAcy+wn9/flgIFDOABWYogFg/QDccAAAAASUVORK5CYII=';

interface TryResult {
  model: string;
  ms: number;
}

type Trial = 'answer' | 'fast' | 'vision';

/** Asks one model something tiny, exactly the way the app will use it. */
async function tryModel(
  account: AiAccount,
  model: string,
  kind: Trial,
  signal: AbortSignal,
): Promise<TryResult> {
  const from = Date.now();
  const text = await completeOnce(
    account,
    model,
    {
      system: kind === 'vision' ? undefined : 'Reply with exactly one word: YES',
      user:
        kind === 'vision'
          ? 'Which digit is in this picture? Reply with the digit only.'
          : 'Are you there?',
      images: kind === 'vision' ? [TEST_IMAGE] : undefined,
      // Room for models that think first; the visible reply is one word.
      maxTokens: 900,
      temperature: 0,
      effort: kind === 'answer' ? 'low' : 'none',
    },
    AbortSignal.any([signal, AbortSignal.timeout(TRY_TIMEOUT_MS)]),
  ).catch((error: unknown) => {
    // It says more than it was asked for, but it does answer.
    if (kind !== 'vision' && isCut(error)) return 'YES';
    throw error;
  });
  if (!text) throw new AiError('empty', 'empty reply');
  // Some take a picture without a word and answer as if there were none.
  if (kind === 'vision' && !/7|seven/i.test(text)) throw new AiError('vision', 'read it wrong');
  return { model, ms: Date.now() - from };
}

/**
 * Puts the models that really answer first. They are tried together, and the best-placed one that
 * answers is kept, so a slow or broken one costs nothing.
 *
 * Being listed is not enough. On one real key the list offered eight suitable models: four had no
 * allowance on that plan, two were overloaded, and only the last two replied.
 */
async function proven(
  account: AiAccount,
  ranked: string[],
  kind: Trial,
): Promise<{ models: string[]; best?: TryResult; error?: AiError }> {
  const shortlist = ranked.slice(0, MAX_TRIES);
  const stop = new AbortController();
  const trials = shortlist.map((model) =>
    tryModel(account, model, kind, stop.signal).then(
      (result) => ({ model, result, error: undefined }),
      (err: unknown) => ({ model, result: undefined, error: toAiError(err) }),
    ),
  );

  const later: string[] = [];
  const dead: string[] = [];
  let firstError: AiError | undefined;
  for (const [index, trial] of trials.entries()) {
    const { model, result, error } = await trial;
    if (result) {
      stop.abort();
      const rest = shortlist.slice(index + 1);
      const spare = kind === 'vision' ? [...rest, ...later] : [...rest, ...later, ...dead];
      return { models: [model, ...spare], best: result, ...(firstError && { error: firstError }) };
    }
    firstError ??= error;
    // The key or the account is the problem: no other model will fare better.
    if (error.kind === 'auth' || error.kind === 'billing' || error.kind === 'network') {
      stop.abort();
      return { models: shortlist, error };
    }
    // Busy now may be fine later; refused outright will not be.
    (['overloaded', 'timeout', 'rate'].includes(error.kind) ? later : dead).push(model);
  }
  // A model that cannot see is useless for reading the screen, so dead ones are dropped there.
  const models = kind === 'vision' ? later : [...later, ...dead];
  return { models, ...(firstError ? { error: firstError } : {}) };
}

async function getJson(account: AiAccount, path: string): Promise<unknown> {
  const res = await fetch(account.baseUrl + path, {
    headers: authHeaders(account),
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    redirect: 'error',
  });
  if (!res.ok) throw classifyHttp(res.status, await res.text().catch(() => ''));
  return res.json();
}

/**
 * What a key may still spend, in dollars. Null: it has no limit of its own, or its company does not
 * say. Throws when the key is not accepted.
 */
export async function keyCredit(account: AiAccount): Promise<number | null> {
  if (!account.vendor.keyCheckPath) return null;
  const { data } = (await getJson(account, account.vendor.keyCheckPath)) as {
    data?: { limit_remaining?: unknown };
  };
  return typeof data?.limit_remaining === 'number' ? data.limit_remaining : null;
}

/** The models a key can reach. Free with every company, and throws when the key does not work. */
export async function listModels(account: AiAccount): Promise<string[]> {
  const [body, credit] = await Promise.all([
    getJson(account, account.vendor.dialect === 'anthropic' ? '/models?limit=100' : '/models'),
    keyCredit(account),
  ]);
  if (credit !== null && credit <= 0) throw new AiError('billing', 'nothing left on this key');
  // Together returns the array itself; everyone else wraps it in "data".
  const rows: unknown = Array.isArray(body) ? body : (body as { data?: unknown }).data;
  if (!Array.isArray(rows)) return [];
  return (rows as ListedModel[]).flatMap(({ id, pricing }) => {
    if (typeof id !== 'string' || !id) return [];
    // For one token, where a company says it with its list.
    if (pricing)
      statePrice(account.vendor.id, id, {
        input: Number(pricing.prompt ?? NaN) * 1e6,
        output: Number(pricing.completion ?? NaN) * 1e6,
      });
    return [id.replace(/^models\//, '')]; // Google's prefix.
  });
}
interface ListedModel {
  id?: unknown;
  pricing?: { prompt?: unknown; completion?: unknown } | null;
}

/**
 * Checks an AI key end to end: is it accepted, which models does it reach, and do they really
 * answer. "wanted" is a model the user picked, which is then tried first.
 */
export async function checkAiKey(
  vendor: Vendor,
  key: string,
  baseUrl: string,
  wanted?: string,
): Promise<AiKeyCheck> {
  const label = vendor.label;
  const account: AiAccount = {
    slot: 'main',
    vendor,
    key,
    baseUrl,
    models: { answer: [], fast: [], vision: [] },
  };
  const rejected = (message: string): AiKeyCheck => ({
    verdict: 'invalid',
    message,
    models: { answer: [], fast: [], vision: [] },
    all: [],
  });

  let ids: string[] = [];
  try {
    ids = await listModels(account);
  } catch (err) {
    const error = toAiError(err);
    if (error.kind === 'auth') return rejected(explain(error, label));
    // Not every service can list its models; the trial below decides.
  }

  const pick = (role: Trial): string[] => {
    const ranked = rankModels(vendor, role, ids);
    // The chosen model answers; it may also be able to see, so it is tried for that too.
    return wanted && role !== 'fast' ? [wanted, ...ranked.filter((id) => id !== wanted)] : ranked;
  };

  const answer = await proven(account, pick('answer'), 'answer');
  if (answer.error?.kind === 'auth') return rejected(explain(answer.error, label));
  if (answer.models.length === 0) {
    return rejected('No usable model found. Type the model name.');
  }

  const all = modelMenu(vendor, ids);
  if (!answer.best) {
    const error = answer.error ?? new AiError('timeout', '');
    return {
      verdict: 'unverified',
      message: `Saved, not working yet · ${explain(error, label)}`,
      models: {
        answer: answer.models,
        fast: pick('fast').slice(0, 2),
        vision: pick('vision').slice(0, 2),
      },
      all,
    };
  }

  // The helper models matter less: a key without them still answers questions.
  const works = answer.best.model;
  const [fast, vision] = await Promise.all([
    proven(account, pick('fast'), 'fast'),
    // The model that just answered is the likeliest to answer again, if it can see.
    proven(account, [works, ...pick('vision').filter((id) => id !== works)], 'vision'),
  ]);
  const seconds = (answer.best.ms / 1000).toFixed(1);
  // The chosen one is tried first, so the first thing that went wrong is why it does not answer.
  const why = answer.error && explain(answer.error, label).replace(`${shortLabel(label)}: `, '');
  const swapped =
    wanted && works !== wanted
      ? ` · ${modelName(wanted)} did not work${why ? `: ${why}` : ''}`
      : '';
  const blind = vision.best
    ? ''
    : vision.models.length > 0
      ? ' · Code: busy just now'
      : ' · Code: cannot read the screen';
  return {
    verdict: 'valid',
    message: `${shortLabel(label)} works · ${modelName(works)} · ${seconds}s${swapped}${blind}`,
    models: {
      answer: answer.models,
      fast: fast.best ? fast.models : answer.models.slice(0, 1),
      vision: vision.models,
    },
    all,
  };
}

/** Deepgram: the short-lived-token endpoint the app calls on every Start. */
export async function checkDeepgramKey(
  key: string,
  api = 'https://api.deepgram.com',
): Promise<KeyCheck> {
  try {
    const res = await fetch(`${api}/v1/auth/grant`, {
      method: 'POST',
      headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl_seconds: 30 }),
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
      redirect: 'error',
    });
    if (res.ok) return { verdict: 'valid', message: 'Works' };
    if (res.status === 403) {
      return {
        verdict: 'invalid',
        message: 'No permission · create the key with the Member role',
      };
    }
    if (res.status === 401) {
      return { verdict: 'invalid', message: 'Key not accepted' };
    }
    if (res.status === 402) {
      return { verdict: 'unverified', message: 'Saved · no credit left' };
    }
    return { verdict: 'unverified', message: `Saved, not checked · HTTP ${String(res.status)}` };
  } catch (err) {
    return {
      verdict: 'unverified',
      message: `Saved, not checked · ${explain(toAiError(err), 'Deepgram')}`,
    };
  }
}
