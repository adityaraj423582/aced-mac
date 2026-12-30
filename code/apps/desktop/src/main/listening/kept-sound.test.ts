import { expect, test } from 'vitest';
import { KeptSound } from './kept-sound';

const FRAME_MS = 20;
/** Twenty milliseconds of sound, which the number tells apart from the others. */
const spoken = (id: number, level = 1000) => {
  const samples = new Int16Array(320).fill(level);
  samples[0] = id;
  return samples.buffer;
};
const silent = () => new Int16Array(320).buffer;
const id = (bytes: ArrayBuffer) => new Int16Array(bytes)[0]!;

/** A call, frame by frame, on a clock of its own. */
function call() {
  const sound = new KeptSound();
  let now = 0;
  let number = 0;
  const say = (ms: number, frame: (id: number) => ArrayBuffer = spoken, connected = true) => {
    const out: number[] = [];
    let whole = true;
    for (let passed = 0; passed < ms; passed += FRAME_MS) {
      now += FRAME_MS;
      whole = sound.add(frame((number += 1)), now) && whole;
      if (connected) out.push(...sound.take(now).map(id));
    }
    return { out, whole };
  };
  return { sound, say, now: () => now, restart: () => sound.restart(now) };
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

test('with a good connection every frame goes out at once', () => {
  const { sound, say, restart } = call();
  restart();
  for (const number of range(1, 50)) expect(say(FRAME_MS).out).toEqual([number]);
  expect(sound.isBehind).toBe(false);
});

test('after a break it begins with the first word that was not final, and nothing is missing', () => {
  const { sound, say, restart } = call();
  restart();
  say(2000);
  // The first second is final.
  sound.heard(1000);
  expect(sound.hasUnheard).toBe(true);
  say(1000, spoken, false);
  expect(restart()).toBe(true);
  expect(sound.isBehind).toBe(true);
  // Two seconds behind, of which 0.4 go out at once: a quarter of a second is made up in each.
  const { out } = say(6200);
  expect(sound.isBehind).toBe(true);
  out.push(...say(400).out);
  expect(sound.isBehind).toBe(false);
  expect(out).toEqual(range(51, 480));
});

test('it never sends faster than Deepgram takes it', () => {
  const { sound, say, restart, now } = call();
  restart();
  say(15_000, spoken, false);
  restart();
  const openedAt = now();
  let sent = 0;
  while (sound.isBehind) {
    sent += say(FRAME_MS).out.length * FRAME_MS;
    if (sound.isBehind) expect(sent).toBeLessThanOrEqual((now() - openedAt) * 1.25 + 400);
  }
  expect(now() - openedAt).toBeGreaterThan(57_000);
  expect(now() - openedAt).toBeLessThan(60_000);
});

test('a silence is cut short while it catches up, but not to less than ends a question', () => {
  const { sound, say, restart, now } = call();
  restart();
  say(400);
  say(30_000, silent, false);
  say(400, spoken, false);
  restart();
  const ids: number[] = [];
  const openedAt = now();
  while (sound.isBehind) ids.push(...say(FRAME_MS, silent).out);
  // Without the cut it would have taken two minutes.
  expect(now() - openedAt).toBeLessThan(6_000);
  expect(ids.filter((n) => n > 0)).toEqual([...range(1, 20), ...range(1521, 1540)]);
  const between = ids.lastIndexOf(20);
  const pause = (ids.indexOf(1521) - between - 1) * FRAME_MS;
  expect(pause).toBeGreaterThanOrEqual(1_200);
  expect(pause).toBeLessThanOrEqual(1_500);
});

test('in a call that is turned down, quiet speech is still speech', () => {
  const { sound, say, restart } = call();
  restart();
  const low = (n: number) => spoken(n, 25);
  say(3000, (n) => spoken(n, 400));
  sound.heard(3000);
  expect(sound.hasUnheard).toBe(false);
  say(1000, low, false);
  expect(sound.hasUnheard).toBe(true);
  // The noise of an empty line, on the other hand, is none.
  sound.heard(3000);
  restart();
  sound.take(1e9);
  sound.heard(1e9);
  say(1000, (n) => spoken(n % 2, 12), false);
  expect(sound.hasUnheard).toBe(false);
});

test('what is too old is let go, and it says so only if something was said', () => {
  const { sound, say, restart } = call();
  restart();
  say(2000);
  expect(say(70_000, silent, false).whole).toBe(true);
  // What was sent may still be on its way: that is not lost.
  expect(sound.hasUnheard).toBe(false);
  say(2000, spoken, false);
  expect(say(58_000, silent, false).whole).toBe(true);
  expect(say(5_000, silent, false).whole).toBe(false);
});

test('it never makes up for more than twenty seconds of speech', () => {
  const { sound, say, restart } = call();
  restart();
  say(30_000, spoken, false);
  expect(restart()).toBe(false);
  const { out } = say(FRAME_MS);
  // The last twenty seconds of the thirty.
  expect(out[0]).toBe(501);
  expect(sound.isBehind).toBe(true);
});

test('it knows when a word was played, also after a break', () => {
  const { sound, say, restart } = call();
  restart();
  say(1000);
  expect(sound.playedAt(500)).toBe(500);
  expect(sound.playedAt(5000)).toBeUndefined();
  sound.heard(1000);
  say(5000, silent, false);
  say(200, spoken, false);
  restart();
  while (sound.isBehind) say(FRAME_MS, silent);
  // The five seconds of silence are only 1.4 long in this stream.
  expect(sound.playedAt(1500)).toBe(6100);
});
