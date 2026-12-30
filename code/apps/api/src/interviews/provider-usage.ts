import type { Firestore } from 'firebase-admin/firestore';
import type { SpeechKey } from '../keys/keys';
import { requireThat } from './lease';
/** Deepgram's count and ours never agree to the second. */
const DIFFERENCE = 1.1;
const READ_LIMIT_MS = 10_000;
/** What Deepgram counted for a day, on every account that hears for ACED. */
export async function readProviderUsage(
  base: string,
  keys: (SpeechKey | undefined)[],
  day: string,
): Promise<{ results: unknown[]; missing: number }> {
  const accounts = new Map(
    keys.flatMap((entry) => (entry?.project ? [[entry.project, entry]] : [])),
  );
  requireThat(accounts.size > 0, 503, 'Deepgram project is not configured');
  const asked = await Promise.allSettled(
    [...accounts].map(async ([project, { key }]) => {
      const url = new URL(`${base}/v1/projects/${project}/usage/breakdown`);
      url.search = new URLSearchParams({ start: day, end: day }).toString();
      const response = await fetch(url, {
        headers: { Authorization: `Token ${key}` },
        signal: AbortSignal.timeout(READ_LIMIT_MS),
      });
      requireThat(response.ok, 502, 'Provider usage reconciliation unavailable');
      const { results } = (await response.json()) as { results?: unknown };
      requireThat(Array.isArray(results), 502, 'Invalid provider usage response');
      return results as unknown[];
    }),
  );
  // An account that says nothing does not keep the other one from being counted.
  const read = asked.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []));
  if (read.length === 0) throw (asked[0] as PromiseRejectedResult).reason;
  return { results: read.flat(), missing: asked.length - read.length };
}

/**
 * Writes down what Deepgram counted for a day. `running` says that the day is not over: if it then
 * is clearly more than the day may cost and more than we know of ourselves, somebody else is using
 * our key, and nobody gets in until it has been looked at. A day that is over closes nothing.
 */
export async function reconcileProviderUsage(
  db: Firestore,
  day: string,
  data: unknown,
  running = true,
) {
  const result = data as {
    results?: {
      total_hours?: number;
      hours?: number;
      requests?: number;
      agent_hours?: number;
      tts_characters?: number;
      tokens_in?: number;
      tokens_out?: number;
    }[];
  };
  requireThat(Array.isArray(result.results), 502, 'Invalid provider usage response');
  let hours = 0,
    requests = 0,
    unexpected = false;
  for (const row of result.results) {
    const value = row.total_hours ?? row.hours ?? 0;
    requireThat(
      Number.isFinite(value) &&
        value >= 0 &&
        Number.isSafeInteger(row.requests ?? 0) &&
        (row.requests ?? 0) >= 0,
      502,
      'Invalid provider usage totals',
    );
    hours += value;
    requests += row.requests ?? 0;
    if (
      (row.agent_hours ?? 0) > 0 ||
      (row.tts_characters ?? 0) > 0 ||
      (row.tokens_in ?? 0) > 0 ||
      (row.tokens_out ?? 0) > 0
    )
      unexpected = true;
  }
  const counted = Math.ceil(hours * 3600 * 154);
  const spendRef = db.doc(`spend/${day}`),
    configRef = db.doc('config/pilot');
  return db.runTransaction(async (tx) => {
    const spend = await tx.get(spendRef),
      config = await tx.get(configRef);
    const of = (name: string) => Number(spend.data()?.[name] ?? 0);
    // What was heard stays heard, also when an account has been replaced or cannot be asked.
    const observedMicro = Math.max(counted, of('providerObservedMicro'));
    const known = Math.max(
      Number(config.data()?.dailyBudgetMicro ?? 0),
      of('spentMicro') + of('reservedMicro'),
    );
    const exceeded = observedMicro + of('llmSpentMicro') > known * DIFFERENCE;
    tx.set(spendRef, { providerObservedMicro: observedMicro }, { merge: true });
    tx.set(db.doc(`providerUsage/${day}`), {
      hours,
      requests,
      unexpected,
      observedMicro,
      observedAt: Math.floor(Date.now() / 1000),
      invoiceVerified: false,
    });
    if (running && (exceeded || unexpected))
      tx.set(
        configRef,
        {
          enabled: false,
          circuitReason: unexpected ? 'unexpected-provider-api' : 'provider-spend',
          circuitAt: Math.floor(Date.now() / 1000),
        },
        { merge: true },
      );
    return { exceeded, unexpected, hours, requests };
  });
}
