export interface CreditBalance {
  remainingSeconds: number;
  reservedSeconds: number;
  activeSessionId: string | null;
  trialSeconds: number;
  paidSeconds: number;
  paidSessions: number;
  paidGeneration: number;
  revokedReservedPaid: number;
  /** Paid time after the last purchase of a plan with a usage bar; 0 without one. */
  usageTotal: number;
  /** What the running interview holds of the paid time, and whether it holds an interview. */
  reservedPaid: number;
  reservedSession: boolean;
  /** When the hour of the last interview with a plan is over. */
  openUntil: number;
  /** Until when the interview that used up a plan can still be summed up. */
  summaryUntil: number;
}
// Phase 2 had trial-only balances. Migrate on read without minting any new allowance.
export function credits(data: Record<string, unknown>): CreditBalance {
  return {
    ...data,
    trialSeconds: data.trialSeconds ?? data.remainingSeconds ?? 0,
    paidSeconds: data.paidSeconds ?? 0,
    paidSessions: data.paidSessions ?? 0,
    paidGeneration: data.paidGeneration ?? 0,
    revokedReservedPaid: data.revokedReservedPaid ?? 0,
    usageTotal: data.usageTotal ?? 0,
    reservedPaid: data.reservedPaid ?? 0,
    reservedSession: data.reservedSession ?? false,
    openUntil: data.openUntil ?? 0,
    summaryUntil: data.summaryUntil ?? 0,
  } as CreditBalance;
}
