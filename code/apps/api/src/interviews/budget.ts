/** New interviews start only while less than this much of the day's money is gone, so that those
 * that are running can be finished with the rest. */
export const NEW_UNTIL = 0.8;
/** What the free trial may take of the day's money when `config/pilot` does not say. */
const TRIAL_SHARE = 0.5;

type Doc = Record<string, unknown> | undefined;

/**
 * What a day may cost and what is gone of it, in millionths of a dollar. `dailyBudgetMicro` is all
 * there is, and the free trial has only its own share of it: however many people try ACED, the rest
 * stays for those who have paid.
 */
export function dayMoney(control: Doc, spend: Doc) {
  const of = (name: string) => Number(spend?.[name] ?? 0);
  const all = Number(control?.dailyBudgetMicro);
  return {
    all,
    // What Deepgram has counted includes the interviews that are running, and so does what is
    // reserved for them: together they would count twice.
    gone: Math.max(
      of('spentMicro') + of('reservedMicro'),
      of('providerObservedMicro') + of('llmSpentMicro'),
    ),
    trial: Math.min(all, Number(control?.trialDailyBudgetMicro ?? all * TRIAL_SHARE)),
    trialGone: of('trialSpentMicro') + of('trialReservedMicro'),
  };
}
