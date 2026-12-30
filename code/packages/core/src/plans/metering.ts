/** Pure design arithmetic. Server transactions and leases belong to Phase 2. */
function seconds(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid seconds');
}
export function reserve(available: number, requested: number): number {
  seconds(available);
  seconds(requested);
  if (requested === 0 || requested > available) throw new Error('Insufficient allowance');
  return available - requested;
}
export function settle(reserved: number, startedAt: number, endedAt: number) {
  seconds(reserved);
  seconds(startedAt);
  seconds(endedAt);
  if (endedAt < startedAt) throw new Error('Clock moved backwards');
  const charged = Math.min(reserved, endedAt - startedAt);
  return { charged, refund: reserved - charged };
}
