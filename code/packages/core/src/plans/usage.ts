import { USAGE_FILL, usageSeconds, type UsagePlan, type UsagePoints } from './billing';

/**
 * What the bar shows, from what is left of what there was after the last purchase. It is full only
 * when nothing is left, so a bar that is not full always means that another interview can start.
 */
export function usagePercent(plan: UsagePlan, left: number, total: number): number {
  if (left <= 0 || total <= 0) return 100;
  const points: UsagePoints = USAGE_FILL[plan];
  // Something left over from the purchase before makes the total larger, not the curve different.
  const used = (Math.max(0, total - left) / total) * (usageSeconds(plan) / 60);
  let from: readonly [number, number] = [0, 0];
  for (const to of points) {
    if (used <= to[0]) {
      const share = (used - from[0]) / (to[0] - from[0]);
      return Math.min(99, Math.round(from[1] + share * (to[1] - from[1])));
    }
    from = to;
  }
  return 99;
}
