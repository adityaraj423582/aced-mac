import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SpeechEvent, SpeechPass } from './deepgram';
import { Deepgram, decodeSpeech, finalUntil } from './deepgram';

/** A connection that the test opens, answers on and breaks. */
const net = vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');
  class Connection extends EventEmitter {
    static OPEN = 1;
    static all: Connection[] = [];
    /** What a new one meets; without it nothing happens until the test says so. */
    static meets: (connection: Connection) => void = () => {};
    readyState = 0;
    bufferedAmount = 0;
    answersPings = true;
    sound: number[] = [];
    said: string[] = [];
    constructor(
      readonly url: URL,
      readonly options: { headers: { Authorization: string } },
    ) {
      super();
      Connection.all.push(this);
      Connection.meets(this);
    }
    open() {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.emit('open');
    }
    refuse(statusCode: number) {
      this.readyState = 3;
      this.emit('unexpected-response', { destroy: () => {} }, { statusCode });
    }
    send(data: Buffer | string) {
      if (typeof data === 'string') this.said.push(JSON.parse(data).type);
      else this.sound.push(data.readInt16LE(0));
    }
    ping() {
      if (this.answersPings) this.emit('pong');
    }
    tell(message: object) {
      if (this.readyState === 1) this.emit('message', Buffer.from(JSON.stringify(message)));
    }
    close() {
      this.terminate();
    }
    /** Without a word from the other side, which counts as 1006, or closed by it. */
    terminate(code = 1006) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close', code);
    }
  }
  return { Connection };
});
vi.mock('ws', async () => ({ default: (await net).Connection }));
const { Connection } = await net;
type Connection = InstanceType<typeof Connection>;

beforeEach(() => {
  vi.useFakeTimers();
  Connection.all = [];
  Connection.meets = (connection) => void setTimeout(() => connection.open(), 100);
});
afterEach(() => vi.useRealTimers());

const FRAME_MS = 20;
/** Speech, numbered so that the test knows it again; 0 is silence. */
const frame = (id: number) => {
  const samples = new Int16Array(320).fill(id ? 1000 : 0);
  samples[0] = id;
  return samples.buffer;
};
const results = (text: string, start: number, duration: number, final = true) => ({
  type: 'Results',
  channel_index: [0, 1],
  channel: { alternatives: [{ transcript: text, words: [{ end: start + duration }] }] },
  is_final: final,
  speech_final: false,
  start,
  duration,
});

async function listening(over: { credential?: SpeechPass; words?: string[] } = {}) {
  const heard: SpeechEvent[] = [];
  const statuses: string[] = [];
  const behind: boolean[] = [];
  const lost = vi.fn();
  const fatal = vi.fn();
  const speech = new Deepgram({
    key: 'fixture-key',
    language: 'en',
    ...over,
    onSpeech: (event) => heard.push(event),
    onStatus: (text, hearing) => statuses.push(hearing ? `${hearing}: ${text}` : text),
    onBehind: (value) => behind.push(value),
    onGap: lost,
    onFatal: fatal,
  });
  const started = speech.start(new AbortController().signal);
  await vi.advanceTimersByTimeAsync(100);
  await started;
  let number = 0;
  /** Lets time pass in which something is said, or nothing. */
  const pass = async (ms: number, silent = false) => {
    for (let passed = 0; passed < ms; passed += FRAME_MS) {
      await vi.advanceTimersByTimeAsync(FRAME_MS);
      speech.send(frame(silent ? 0 : (number += 1)));
    }
  };
  return { speech, heard, statuses, behind, lost, fatal, pass };
}
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);
const last = () => Connection.all.at(-1)!;

test('mono finality and turn signals use their correct fields', () => {
  const payload = {
    type: 'Results',
    channel_index: [0, 1],
    channel: { alternatives: [{ transcript: 'Why this design?' }] },
    is_final: false,
    speech_final: true,
  };
  expect(decodeSpeech(payload)).toEqual({
    type: 'transcript',
    text: 'Why this design?',
    final: false,
    speechFinal: false,
  });
  expect(decodeSpeech({ ...payload, is_final: true })).toMatchObject({
    final: true,
    speechFinal: true,
  });
  expect(decodeSpeech({ ...payload, channel_index: [1, 2] })).toBeNull();
  expect(decodeSpeech({ type: 'UtteranceEnd', channel: [0, 1], last_word_end: -1 })).toEqual({
    type: 'end',
    lastWordEnd: -1,
  });
  expect(decodeSpeech({ type: 'SpeechStarted', channel: [0, 1] })).toEqual({ type: 'activity' });
  // The end of speech can arrive on an empty final, after the words themselves.
  const empty = { ...payload, channel: { alternatives: [{ transcript: '' }] }, is_final: true };
  expect(decodeSpeech(empty)).toEqual({ type: 'end' });
  expect(decodeSpeech({ ...empty, speech_final: false })).toBeNull();
});
test('only a final result settles the sound it covers, also when nothing was said in it', () => {
  expect(finalUntil(results('Why this design?', 2, 1.5))).toBe(3.5);
  expect(finalUntil(results('', 2, 1.5))).toBe(3.5);
  expect(finalUntil(results('Why this', 2, 1.5, false))).toBeUndefined();
  expect(finalUntil({ type: 'UtteranceEnd', channel: [0, 1], last_word_end: 3 })).toBeUndefined();
});
test('the names and terms go to Deepgram as key terms', async () => {
  const { speech } = await listening({ words: ['Priya', 'Kubernetes'] });
  const { url, options } = last();
  expect(url.origin + url.pathname).toBe('wss://api.deepgram.com/v1/listen');
  expect(url.searchParams.getAll('keyterm')).toEqual(['Priya', 'Kubernetes']);
  expect(url.searchParams.get('model')).toBe('nova-3');
  expect(options.headers.Authorization).toBe('Token fixture-key');
  speech.stop();
  expect(last().said).toEqual(['CloseStream']);
});

test('a question during which the connection breaks is heard as a whole', async () => {
  const { speech, statuses, behind, lost, pass } = await listening();
  await pass(2000);
  // Its first second is final, the rest was only guessed at so far.
  last().tell(results('Tell me about a time', 0, 1));
  last().tell(results('you had', 1, 0.8, false));
  Connection.meets = (connection) => void setTimeout(() => connection.open(), 1500);
  last().terminate();
  expect(behind).toEqual([true]);
  expect(statuses.at(-1)).toContain('ACED catches up as soon as it is back');
  await pass(1600);
  expect(Connection.all).toHaveLength(2);
  expect(statuses.at(-1)).toBe('listening: Catching up on what was said.');
  await pass(3000);
  expect(behind).toEqual([true]);
  await pass(8000);
  // Everything from the first word that was not final, once and in order.
  expect(last().sound).toEqual(range(51, 730));
  expect(behind).toEqual([true, false]);
  expect(statuses.at(-1)).toBe('');
  expect(lost).not.toHaveBeenCalled();
  speech.stop();
});
test('what cannot be made up for is said on screen, not only in the notes', async () => {
  const { speech, statuses, lost, pass } = await listening();
  await pass(1000);
  const back = performance.now() + 25_000;
  Connection.meets = (connection) =>
    void setTimeout(
      () => (performance.now() < back ? connection.terminate() : connection.open()),
      50,
    );
  last().terminate();
  await pass(60_000);
  expect(last().readyState).toBe(1);
  expect(lost).toHaveBeenCalledOnce();
  expect(statuses.at(-1)).toContain('Part of the call is missing');
  speech.stop();
});
test('a connection that breaks in a silence is made anew without a word', async () => {
  const { speech, statuses, behind, pass } = await listening();
  await pass(1000);
  last().tell(results('What do you do?', 0, 1));
  await pass(1000, true);
  last().terminate();
  await pass(2000, true);
  expect(Connection.all).toHaveLength(2);
  expect(behind).toEqual([]);
  expect(statuses.at(-1)).toBe('');
  speech.stop();
});
test('a network that goes dead without a word is noticed within seconds', async () => {
  const { speech, pass } = await listening();
  await pass(10_000);
  expect(Connection.all).toHaveLength(1);
  last().answersPings = false;
  await pass(3_000);
  expect(Connection.all).toHaveLength(1);
  await pass(4_000);
  expect(Connection.all).toHaveLength(2);
  speech.stop();
});
test('a server that never answers a ping is not taken for dead', async () => {
  Connection.meets = (connection) => {
    connection.answersPings = false;
    setTimeout(() => connection.open(), 100);
  };
  const { speech, pass } = await listening();
  await pass(30_000);
  expect(Connection.all).toHaveLength(1);
  speech.stop();
});
test('a pass that was refused is not used again', async () => {
  const credential = vi.fn(async (refused: boolean) => ({
    key: refused ? 'new' : 'old',
    scheme: 'Bearer' as const,
  }));
  const { speech, pass } = await listening({ credential });
  await pass(200);
  Connection.meets = (connection) =>
    void setTimeout(() => {
      if (connection.options.headers.Authorization === 'Bearer old') connection.refuse(401);
      else connection.open();
    }, 50);
  last().terminate();
  await pass(1500);
  expect(credential.mock.calls).toEqual([[false], [false], [true]]);
  expect(last().readyState).toBe(1);
  // The next break starts with a clean slate.
  last().terminate();
  await pass(1040);
  expect(credential.mock.calls[3]).toEqual([false]);
  speech.stop();
});
test('an account that has nothing left, is full or shows us out is left for another one', async () => {
  for (const turnsAway of [
    (connection: Connection) => connection.refuse(402),
    (connection: Connection) => connection.refuse(429),
    (connection: Connection) => {
      connection.open();
      setTimeout(() => connection.terminate(1008), 300);
    },
  ]) {
    Connection.all = [];
    const credential = vi.fn(async (refused: boolean) => ({
      key: refused ? 'backup' : 'main',
      scheme: 'Bearer' as const,
    }));
    const { speech, fatal, pass } = await listening({ credential });
    await pass(200);
    Connection.meets = (connection) =>
      void setTimeout(() => {
        if (connection.options.headers.Authorization === 'Bearer main') turnsAway(connection);
        else connection.open();
      }, 50);
    last().terminate();
    await pass(3000);
    expect(credential.mock.calls.slice(0, 3)).toEqual([[false], [false], [true]]);
    expect(last().options.headers.Authorization).toBe('Bearer backup');
    expect(last().readyState).toBe(1);
    expect(fatal).not.toHaveBeenCalled();
    speech.stop();
    Connection.meets = (connection) => void setTimeout(() => connection.open(), 100);
  }
});
test('one that lasted, or that got lost on the way, says nothing about the account', async () => {
  const credential = vi.fn(async () => ({ key: 'main', scheme: 'Bearer' as const }));
  const { speech, pass } = await listening({ credential });
  await pass(11_000);
  last().terminate(1011);
  await pass(300);
  last().terminate();
  await pass(800);
  expect(credential.mock.calls).toEqual([[false], [false], [false]]);
  expect(last().readyState).toBe(1);
  speech.stop();
});
test('it is tried for two minutes, and what was lost is told once', async () => {
  const { speech, statuses, lost, fatal, pass } = await listening();
  await pass(1000);
  Connection.meets = (connection) => void setTimeout(() => connection.terminate(), 50);
  last().terminate();
  await pass(110_000);
  expect(fatal).not.toHaveBeenCalled();
  expect(lost).toHaveBeenCalledOnce();
  await pass(14_000);
  expect(fatal).toHaveBeenCalledOnce();
  expect(statuses.at(-1)).toBe('The connection was lost. Start the interview again.');
  speech.stop();
});
test('own keys that Deepgram no longer takes end it at once', async () => {
  const { statuses, fatal, pass } = await listening();
  await pass(200);
  Connection.meets = (connection) => void setTimeout(() => connection.refuse(402), 50);
  last().terminate();
  await pass(200);
  expect(fatal).toHaveBeenCalledOnce();
  expect(statuses.at(-1)).toBe('Your Deepgram account has no credit left.');
});

test('however often it breaks, every word is heard once and in order', async () => {
  // The same call on every run: a small generator in place of chance.
  let seed = 7;
  const chance = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const words: number[] = [];
  /** Like Deepgram: final every now and then, a little later, for all that came until then. */
  const server = (connection: Connection) => {
    let done = 0;
    const settle = () => {
      const { sound } = connection;
      const from = done;
      done = sound.length;
      const text = sound.slice(from).filter(Boolean).join(' ');
      const message = results(text, (from * FRAME_MS) / 1000, ((done - from) * FRAME_MS) / 1000);
      setTimeout(() => connection.tell(message), 200);
      setTimeout(settle, 300 + chance() * 2500);
    };
    setTimeout(settle, 500);
  };
  let broken = 0;
  Connection.meets = (connection) =>
    void setTimeout(
      () => {
        if (chance() < 0.3) return connection.terminate();
        connection.open();
        server(connection);
        if (broken < 25)
          setTimeout(
            () => {
              broken += 1;
              connection.terminate();
            },
            500 + chance() * 14_000,
          );
      },
      50 + chance() * 1500,
    );
  let started = await listening().catch(() => null);
  while (!started) started = await listening().catch(() => null);
  const { speech, heard, lost, pass } = started;
  let said = 0;
  for (let turn = 0; turn < 60; turn += 1) {
    const talk = Math.ceil((500 + chance() * 6000) / FRAME_MS);
    await pass(talk * FRAME_MS);
    said += talk;
    await pass(500 + chance() * 6000, true);
  }
  await pass(20_000, true);
  for (const event of heard)
    if (event.type === 'transcript') words.push(...event.text.split(' ').map(Number));
  expect(broken).toBe(25);
  expect(lost).not.toHaveBeenCalled();
  expect(words).toEqual(range(1, said));
  speech.stop();
});
