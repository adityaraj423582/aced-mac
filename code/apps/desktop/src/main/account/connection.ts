/**
 * Node closes a connection that was not used for four seconds, so nearly every answer would begin
 * with a new one, a tenth of a second late. Kept for longer than the 30 seconds between two
 * heartbeats, one stays open for the whole interview, and a broken one is noticed by a heartbeat
 * and not by an answer.
 */
const KEEP_MS = 55_000;
/** Where Node keeps what sends its requests, for every copy of the library behind `fetch`. */
const SHARED = Symbol.for('undici.globalDispatcher.1');

type Kept = { dispatcher?: object };
let kept: Kept | undefined;

/** What to add to a request so that its connection is kept. Nothing, if Node works differently. */
export function keptOpen(): Kept {
  if (kept) return kept;
  const usual = (globalThis as Record<symbol, unknown>)[SHARED] as
    | { constructor: new (options: object) => object }
    | undefined;
  if (!usual) return {};
  try {
    return (kept = { dispatcher: new usual.constructor({ keepAliveTimeout: KEEP_MS }) });
  } catch {
    return (kept = {});
  }
}
