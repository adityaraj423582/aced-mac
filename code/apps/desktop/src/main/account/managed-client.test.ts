import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { ManagedClient } from './managed-client';
import { ManagedAuth } from './managed-auth';
import {
  ANSWERS_HEADER,
  ANSWERS_VERSION,
  IN_FLIGHT,
  MANAGED_MEMORY_LIMIT,
  requireModeSwitch,
  readManagedStream,
} from '@aced/core';
const store = {
  auth: () => ({
    idToken: 'fixture',
    refreshToken: 'fixture',
    uid: 'user',
    email: 'candidate@example.test',
    expiresAt: Date.now() + 3600000,
  }),
  setAuth: vi.fn(async () => {}),
};
const response = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function setup(seconds = 1800, trial = false) {
  const notify = vi.fn(),
    expired = vi.fn();
  const client = new ManagedClient(
    new ManagedAuth(
      { base: 'https://example.test', apiKey: 'public', emulator: false },
      store,
      vi.fn(),
    ),
    notify,
    expired,
  );
  vi.mocked(fetch).mockImplementation(async (url) => {
    if (String(url).endsWith('/beginSession'))
      return response({
        sessionId: 'session',
        lease: 'signed',
        maxEnd: 1000 + seconds,
        leaseExpiry: 1090,
        reservedSeconds: seconds,
        serverTime: 1000,
        ...(trial ? { trial } : {}),
      });
    if (String(url).endsWith('/heartbeat'))
      return response({
        sessionId: 'session',
        lease: 'renewed',
        maxEnd: 1000 + seconds,
        leaseExpiry: 1120,
        reservedSeconds: seconds,
        serverTime: 1030,
        ...(trial ? { trial } : {}),
      });
    return response({});
  });
  return { client, notify, expired };
}
test('a session whose answer got lost is found again under the same name', async () => {
  const { client } = setup();
  const usual = vi.mocked(fetch).getMockImplementation()!;
  const asked: Array<{ requestId: string; purpose?: string }> = [];
  let reply: () => Promise<Response> = () => Promise.reject(new TypeError('fetch failed'));
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (!String(url).endsWith('/beginSession')) return usual(url, init);
    asked.push(JSON.parse(String(init?.body)));
    return reply();
  });
  const begun = () => usual('https://example.test/beginSession');
  const refused = (status: number) => async () =>
    new Response(JSON.stringify({ error: 'Not now.' }), { status });
  await expect(client.begin()).rejects.toThrow('No connection to ACED. Check your internet');
  // For something else it is asked for anew, and then the first name is given up.
  reply = refused(503);
  await expect(client.begin('summary')).rejects.toThrow('Not now.');
  reply = () => Promise.reject(new DOMException('late', 'TimeoutError'));
  await expect(client.begin()).rejects.toThrow('No connection to ACED');
  reply = begun;
  await client.begin();
  expect(new Set(asked.slice(0, 3).map((each) => each.requestId)).size).toBe(3);
  expect(asked[3]!.requestId).toBe(asked[2]!.requestId);
  // It may have been open for a while: its time is renewed at once.
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('/heartbeat'))).toBe(
    true,
  );
  await client.end();
  // If that one is over by now, a new one is asked for in the same breath.
  reply = () => Promise.reject(new TypeError('fetch failed'));
  await expect(client.begin()).rejects.toThrow();
  reply = async () => {
    reply = begun;
    return refused(409)();
  };
  await client.begin();
  expect(asked).toHaveLength(7);
  expect(asked[5]!.requestId).toBe(asked[4]!.requestId);
  expect(asked[6]!.requestId).not.toBe(asked[5]!.requestId);
  await client.end();
});
test('Start does not wait for ever, and says it when there is no connection', async () => {
  const { client } = setup();
  vi.useRealTimers();
  const never = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const abort = new AbortController();
    queueMicrotask(() => abort.abort(new DOMException('late', 'TimeoutError')));
    return abort.signal;
  });
  vi.mocked(fetch).mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        const { signal } = init as { signal: AbortSignal };
        const stop = () => reject(signal.reason);
        if (signal.aborted) stop();
        else signal.addEventListener('abort', stop);
      }),
  );
  try {
    await expect(client.preflight(new AbortController().signal)).rejects.toThrow(
      'No connection to ACED. Check your internet and try again.',
    );
  } finally {
    never.mockRestore();
  }
});
test('Managed renews every 30 seconds with monotonic sequence and settles once on Stop', async () => {
  const { client } = setup();
  await client.begin();
  await vi.advanceTimersByTimeAsync(60000);
  const heartbeats = vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).endsWith('/heartbeat'))
    .map(([, init]) => JSON.parse(String(init?.body)).sequence);
  expect(heartbeats).toEqual([1, 2]);
  await client.end();
  await client.end();
  await vi.advanceTimersByTimeAsync(60000);
  expect(
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/endSession')),
  ).toHaveLength(1);
});
test('quota warns at five and one minute, then asks to finish current answer once', async () => {
  const { client, notify, expired } = setup(301);
  await client.begin();
  await vi.advanceTimersByTimeAsync(301000);
  expect(notify.mock.calls.flat().some((text) => text.startsWith('5 minutes'))).toBe(true);
  expect(notify.mock.calls.flat().some((text) => text.startsWith('1 minute'))).toBe(true);
  expect(expired).toHaveBeenCalledOnce();
  await client.end();
});
test('the free trial says in time that it ends, and stops an interview with its last second', async () => {
  const { client, notify, expired } = setup(200, true);
  await client.begin();
  await vi.advanceTimersByTimeAsync(199000);
  expect(expired).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(expired).toHaveBeenCalledOnce();
  // Less than five minutes were left from the start, and that is what it says.
  expect(notify.mock.calls.flat()).toEqual([
    '4 minutes left in your free trial. Then ACED stops.',
    '1 minute left in your free trial. Then ACED stops.',
    'Your free trial is used up. Finishing the current answer, then stopping.',
  ]);
  await client.end();
  // With less than a minute one of them is enough.
  const last = setup(40, true);
  await last.client.begin();
  await vi.advanceTimersByTimeAsync(39000);
  expect(last.notify.mock.calls.flat()).toEqual([
    '1 minute left in your free trial. Then ACED stops.',
  ]);
  await last.client.end();
});
test('when the server is a moment ahead, the time is up and no connection is lost', async () => {
  const { client, notify, expired } = setup(31, true);
  await client.begin();
  const usual = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, init) =>
    String(url).endsWith('/heartbeat')
      ? new Response(JSON.stringify({ error: 'Session is no longer admitted' }), { status: 409 })
      : usual(url, init),
  );
  await vi.advanceTimersByTimeAsync(35000);
  expect(expired).toHaveBeenCalledOnce();
  expect(notify.mock.calls.flat().at(-1)).toBe(
    'Your free trial is used up. Finishing the current answer, then stopping.',
  );
  await client.end();
});
test('a short network drop is retried within the lease and the interview continues', async () => {
  const { client, expired, notify } = setup();
  await client.begin();
  const ok = vi.mocked(fetch).getMockImplementation()!;
  let drops = 2;
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (String(url).endsWith('/heartbeat') && drops-- > 0) throw new TypeError('fetch failed');
    return ok(url, init);
  });
  await vi.advanceTimersByTimeAsync(100000);
  expect(expired).not.toHaveBeenCalled();
  expect(notify.mock.calls.flat()).toEqual([
    'Connection to ACED interrupted. Reconnecting; your interview continues.',
    'Reconnected to ACED.',
  ]);
  const sequences = vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).endsWith('/heartbeat'))
    .map(([, init]) => JSON.parse(String(init?.body)).sequence);
  expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
  expect(new Set(sequences).size).toBe(sequences.length);
  await client.end();
});
test('a heartbeat outage ends the interview once, before the lease runs out, without a retry storm', async () => {
  const { client, expired, notify } = setup();
  await client.begin();
  vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));
  await vi.advanceTimersByTimeAsync(80000);
  // Lease is 90 s from begin: retries stop with 15 s to spare.
  expect(expired).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(120000);
  expect(expired).toHaveBeenCalledOnce();
  const heartbeats = vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).endsWith('/heartbeat'));
  expect(heartbeats.length).toBeGreaterThan(1);
  expect(heartbeats.length).toBeLessThanOrEqual(5);
  expect(notify.mock.calls.flat().at(-1)).toBe(
    'Connection to ACED lost. Finishing the current answer and stopping; your text and notes are kept.',
  );
  await client.end();
});
test('a session the server has ended stops at once with no retries', async () => {
  const { client, expired } = setup();
  await client.begin();
  vi.mocked(fetch).mockImplementation(
    async () =>
      new Response(JSON.stringify({ error: 'Session is no longer admitted' }), { status: 409 }),
  );
  await vi.advanceTimersByTimeAsync(60000);
  expect(expired).toHaveBeenCalledOnce();
  expect(
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/heartbeat')),
  ).toHaveLength(1);
  await client.end();
});
test('mode changes require stopped state and preserve account-free BYOK', () => {
  expect(() => requireModeSwitch(false)).toThrow('Stop');
  expect(() => requireModeSwitch(true)).not.toThrow();
});
test('an account refresh completing after sign-out cannot restore cached identity', async () => {
  const { client } = setup();
  const identity = vi
    .spyOn(client.auth, 'identity')
    .mockReturnValue({ uid: 'user', email: 'candidate@example.test' });
  let resolve!: (value: Response) => void;
  vi.mocked(fetch).mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const pending = client.refreshAccount();
  await Promise.resolve();
  identity.mockReturnValue(null);
  resolve(response({ uid: 'user', tier: 'trial', remainingSeconds: 1800 }));
  await pending;
  expect(client.account).toBeNull();
});
test('managed SSE preserves partial output but rejects premature EOF or explicit errors', async () => {
  const text: unknown[] = [];
  await expect(
    readManagedStream(new Response('data: {"text":"partial"}\n\n'), (data) => text.push(data.text)),
  ).rejects.toThrow('interrupted');
  expect(text).toEqual(['partial']);
  await expect(
    readManagedStream(new Response('event: error\ndata: {"error":"quota"}\n\n'), () => {}),
  ).rejects.toThrow('quota');
});
test('a delayed pre-payment account response cannot overwrite confirmed billing credit', async () => {
  const { client } = setup();
  vi.spyOn(client.auth, 'identity').mockReturnValue({
    uid: 'user',
    email: 'candidate@example.test',
  });
  let resolve!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const old = client.refreshAccount();
  await Promise.resolve();
  vi.mocked(fetch).mockResolvedValueOnce(
    response({
      uid: 'user',
      tier: 'paid',
      paidSeconds: 36000,
      remainingSeconds: 37800,
      billingRevision: 1,
    }),
  );
  await client.refreshAccount();
  resolve(response({ uid: 'user', tier: 'trial', remainingSeconds: 1800, billingRevision: 0 }));
  await old;
  expect(client.account).toMatchObject({
    paidSeconds: 36000,
    remainingSeconds: 37800,
    billingRevision: 1,
  });
});

const profile = {
  resume: 'Data engineer at Northwind. Built a Kafka platform for pricing.',
  role: 'Data Engineer',
  company: 'Contoso',
};
function request(question: string, over: Record<string, unknown> = {}) {
  const shown: string[] = [];
  return {
    shown,
    options: {
      profile,
      question,
      memory: '',
      transcript: '',
      signal: new AbortController().signal,
      onDelta: (text: string) => shown.push(text),
      onRestart: vi.fn(),
      onServed: vi.fn(),
      ...over,
    },
  };
}
const streamed = (text: string) =>
  new Response(`data: ${JSON.stringify({ text })}\n\nevent: done\ndata: {}\n\n`);
const sentTo = (name: string) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([url]) => String(url).endsWith(`/${name}`))
    .map(([, init]) => JSON.parse(String(init?.body)));
/** The answers asked for, without the knock at the start that wakes the service. */
const answers = () => sentTo('answer').filter((body) => !body.wake);
async function ready() {
  const { client } = setup();
  await client.begin();
  return client;
}
test('a ready-made reply costs the Managed user nothing', async () => {
  const client = await ready();
  const { options, shown } = request('What is your expected salary?');
  await client.answer(options);
  expect(shown.join('')).toContain('full package');
  expect(answers()).toEqual([]);
  await client.end();
});
test('Managed answers are filtered and cleaned like BYOK ones, and memory is bounded', async () => {
  const client = await ready();
  vi.mocked(fetch).mockResolvedValueOnce(
    streamed('• I have run Kubernetes for years.\n• I would **start small** there.\n'),
  );
  const { options, shown } = request('Have you used Kubernetes in production?', {
    memory: 'x'.repeat(MANAGED_MEMORY_LIMIT + 500),
  });
  await client.answer(options);
  // The key word of a point stays marked: the overlay sets it apart.
  expect(shown.join('')).toContain('• I would **start small** there.');
  expect(shown.join('')).not.toContain('for years');
  const [body] = answers();
  expect(body).toMatchObject({ task: 'answer', question: options.question });
  expect(body.memory).toHaveLength(MANAGED_MEMORY_LIMIT);
  await client.end();
});
test('each Managed task is named, and only screen tasks carry a picture', async () => {
  const client = await ready();
  const { options, shown } = request('unused');
  const images = ['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,BBBB'];
  for (const run of [
    () => client.code({ ...options, images }),
    () => client.explain({ ...options, images }),
    () => client.pseudocode({ ...options, memory: 'solution' }),
    () => client.summary({ ...options, record: 'Them: Hello.', role: 'Engineer' }),
  ]) {
    vi.mocked(fetch).mockResolvedValueOnce(streamed('Approach: one pass.'));
    await run();
  }
  expect(answers().map(({ task, images: sent }) => [task, sent])).toEqual([
    ['code', images],
    ['explain', images],
    ['pseudocode', undefined],
    ['summary', undefined],
  ]);
  expect(answers()[3]).toMatchObject({ record: 'Them: Hello.', role: 'Engineer' });
  expect(shown.join('')).toBe('Approach: one pass.'.repeat(4));
  await client.end();
});
/** What the service sends an app that can change what is on screen. */
const whole = (...events: [name: string, data: unknown][]) =>
  new Response(
    [...events, ['done', {}]]
      .map(
        ([name, data]) =>
          `${name === 'text' ? '' : `event: ${name}\n`}data: ${JSON.stringify(data)}\n\n`,
      )
      .join(': still here\n\n'),
    { headers: { [ANSWERS_HEADER]: ANSWERS_VERSION } },
  );
test('an answer of the service is shown as it comes, with its stages and corrections', async () => {
  const client = await ready();
  vi.mocked(fetch).mockResolvedValueOnce(
    whole(
      ['stage', { stage: 'thinking' }],
      ['text', { text: '• Draft' }],
      ['restart', {}],
      ['text', { text: '• 17 times 23 is **381**.' }],
      ['written', {}],
      ['stage', { stage: 'checking' }],
      ['fixed', { text: '• Corrected: 17 times 23 is 391.' }],
      ['stage', { stage: 'checked' }],
    ),
  );
  const log: unknown[] = [];
  const note = (name: string) => (value?: unknown) => log.push(value ? [name, value] : name);
  const { options } = request('What is 17 times 23?', {
    onDelta: note('text'),
    onRestart: note('restart'),
    onStage: note('stage'),
    onWritten: note('written'),
    onFixed: note('fixed'),
  });
  await client.answer(options);
  expect(log).toEqual([
    ['stage', 'thinking'],
    ['text', '• Draft'],
    'restart',
    ['text', '• 17 times 23 is **381**.'],
    'written',
    ['stage', 'checking'],
    ['fixed', '• Corrected: 17 times 23 is 391.'],
    ['stage', 'checked'],
  ]);
  const sent = vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/answer'))![1];
  expect(sent?.headers).toMatchObject({ [ANSWERS_HEADER]: ANSWERS_VERSION });
  await client.end();
});
test('the opening line of an experience answer comes from the service, once', async () => {
  const client = await ready();
  vi.mocked(fetch).mockResolvedValueOnce(whole(['text', { text: '• My line first.\n' }]));
  const { options, shown } = request('Have you used Kubernetes in production?');
  await client.answer(options);
  expect(shown.join('')).toBe('• My line first.\n');
  await client.end();
});
test('the problem read off the screen comes back for later questions', async () => {
  const client = await ready();
  vi.mocked(fetch).mockResolvedValueOnce(
    whole(['problem', { text: 'Two Sum' }], ['text', { text: 'Say: one pass.' }]),
  );
  const { options, shown } = request('unused');
  const onProblem = vi.fn();
  await client.code({ ...options, images: ['data:image/jpeg;base64,AAAA'], onProblem });
  expect(onProblem).toHaveBeenCalledWith('Two Sum');
  expect(shown.join('')).toBe('Say: one pass.');
  await client.end();
});
test('a connection that breaks during the check costs nothing: the answer is here', async () => {
  const client = await ready();
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response('data: {"text":"• A lock.\\n"}\n\nevent: written\ndata: {}\n\n', {
      headers: { [ANSWERS_HEADER]: ANSWERS_VERSION },
    }),
  );
  const { options, shown } = request('What is a mutex?');
  await client.answer(options);
  expect(shown.join('')).toBe('• A lock.\n');
  await client.end();
});
test('a connection that goes silent is given up on, and the answer asked for on a new one', async () => {
  const client = await ready();
  vi.mocked(fetch)
    .mockResolvedValueOnce(
      new Response(new ReadableStream(), { headers: { [ANSWERS_HEADER]: ANSWERS_VERSION } }),
    )
    .mockResolvedValueOnce(whole(['text', { text: '• A lock.\n' }]));
  const { options, shown } = request('What is a mutex?');
  const run = client.answer(options);
  await vi.advanceTimersByTimeAsync(16_000);
  await run;
  expect(shown.join('')).toBe('• A lock.\n');
  const [first, second] = answers();
  // The one that went silent must not hold the only place there is.
  expect(second).toMatchObject({ question: options.question, replaces: first.requestId });
  await client.end();
});
test('without a connection an answer is asked for again, and in the end the user is told', async () => {
  const client = await ready();
  const ok = vi.mocked(fetch).getMockImplementation()!;
  let gone = 3;
  const offline = async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).endsWith('/answer')) return ok(url, init);
    if (gone-- > 0) throw new TypeError('fetch failed');
    return whole(['text', { text: '• A lock.\n' }]);
  };
  vi.mocked(fetch).mockImplementation(offline);
  const { options, shown } = request('What is a mutex?');
  const run = client.answer(options);
  await vi.advanceTimersByTimeAsync(3_000);
  await run;
  expect(shown.join('')).toBe('• A lock.\n');
  gone = Infinity;
  const lost = expect(client.answer(options)).rejects.toThrow('Ask again');
  await vi.advanceTimersByTimeAsync(11_000);
  await lost;
  // Nobody waits for an answer that was given up.
  const abort = new AbortController();
  const dropped = expect(client.answer({ ...options, signal: abort.signal })).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(100);
  const asked = answers().length;
  abort.abort();
  await dropped;
  await vi.advanceTimersByTimeAsync(20_000);
  expect(answers()).toHaveLength(asked);
  await client.end();
});
test('an answer that was given up makes room for the next one by name', async () => {
  const client = await ready();
  const abort = new AbortController();
  vi.mocked(fetch).mockImplementationOnce(async (_url, init) => {
    await new Promise((resolve) => init!.signal!.addEventListener('abort', resolve));
    throw init!.signal!.reason;
  });
  const { options } = request('What is a mutex?');
  const early = expect(client.answer({ ...options, signal: abort.signal })).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(10);
  abort.abort();
  await early;
  vi.mocked(fetch).mockImplementation(async () => whole(['text', { text: '• A lock.\n' }]));
  await client.answer(options);
  await client.answer(options);
  const [dropped, next, last] = answers();
  expect(next.replaces).toBe(dropped.requestId);
  // One that came to its end is in nobody's way.
  expect(last.replaces).toBeUndefined();
  await client.end();
});
test('the start wakes all that an interview needs, whether or not that works', async () => {
  const { client } = setup();
  const ok = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    if (/(answer|classify|sttGrant)$/.test(String(url))) throw new TypeError('fetch failed');
    if (String(url).endsWith('/preflight')) return response({ ready: true, early: true });
    return ok(url, init);
  });
  expect(client.early).toBe(false);
  await client.begin();
  await client.preflight(new AbortController().signal);
  expect(client.early).toBe('questions');
  for (const name of ['answer', 'classify', 'sttGrant'])
    expect(sentTo(name)).toEqual([{ wake: true }]);
  expect(sentTo('preflight')).toEqual([{ wake: true }, {}]);
  expect(sentTo('beginSession')[0]).not.toHaveProperty('purpose');
  await client.end();
  await client.begin('summary');
  expect(sentTo('beginSession')[1]).toMatchObject({ purpose: 'summary' });
  await client.end();
});
test('a pass for the hearing is used again while it is good, and never after it was refused', async () => {
  const { client } = setup();
  const ok = vi.mocked(fetch).getMockImplementation()!;
  let passes = 0;
  vi.mocked(fetch).mockImplementation(async (url, init) =>
    String(url).endsWith('/sttGrant') && !String(init?.body).includes('wake')
      ? response({ token: `pass ${++passes}`, expiresIn: 60 })
      : ok(url, init),
  );
  await client.begin();
  const key = async (refused?: boolean) => (await client.credential(refused)).key;
  expect([await key(), await key()]).toEqual(['pass 1', 'pass 1']);
  expect(await key(true)).toBe('pass 2');
  // A second one in a row that is refused does not cost a third.
  expect([await key(true), await key(true)]).toEqual(['pass 2', 'pass 2']);
  await vi.advanceTimersByTimeAsync(44_000);
  expect(await key()).toBe('pass 2');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(await key()).toBe('pass 3');
  expect(await key(true)).toBe('pass 4');
  await client.end();
  await client.begin();
  expect(await key()).toBe('pass 5');
  // An older server does not say which account it is, and does not know the question.
  for (const asked of sentTo('sttGrant').slice(1)) expect(asked).not.toHaveProperty('refused');
  await client.end();
});
test('turned away by one account of the service, the app asks for the other one', async () => {
  const { client } = setup();
  const ok = vi.mocked(fetch).getMockImplementation()!;
  const asked: unknown[] = [];
  vi.mocked(fetch).mockImplementation(async (url, init) => {
    const body = String(init?.body);
    if (!String(url).endsWith('/sttGrant') || body.includes('wake')) return ok(url, init);
    const { refused } = JSON.parse(body) as { refused?: string };
    asked.push(refused);
    const account = refused === 'main' ? 'backup' : 'main';
    return response({ token: `pass of ${account}`, expiresIn: 60, account });
  });
  await client.begin();
  const key = async (refused?: boolean) => (await client.credential(refused)).key;
  expect([await key(), await key(true), await key()]).toEqual([
    'pass of main',
    'pass of backup',
    'pass of backup',
  ]);
  // It stays there for the rest of the interview, and at the next start.
  await vi.advanceTimersByTimeAsync(50_000);
  expect(await key()).toBe('pass of backup');
  await client.end();
  await client.begin();
  expect(await key()).toBe('pass of backup');
  expect(asked).toEqual([undefined, 'main', 'main', 'main']);
  // Refused there as well, it goes back when that pass has ended.
  expect(await key(true)).toBe('pass of main');
  // After a while it is tried in the usual order again.
  await vi.advanceTimersByTimeAsync(601_000);
  await key();
  expect(asked.slice(4)).toEqual(['backup', undefined]);
  await client.end();
});
test('an interview that could not be ended without a connection is ended by the next start', async () => {
  const { client } = setup();
  await client.begin();
  const ok = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));
  await client.end();
  vi.mocked(fetch).mockImplementation(ok);
  vi.mocked(fetch).mockClear();
  await client.begin();
  expect(sentTo('endSession')).toEqual([{ sessionId: 'session', lease: 'signed' }]);
  await client.end();
  await client.begin();
  // That one was ended the usual way, and is not ended twice.
  expect(sentTo('endSession')).toHaveLength(2);
  await client.end();
});
test('a broken Managed stream keeps the words that arrived', async () => {
  const client = await ready();
  vi.mocked(fetch).mockResolvedValueOnce(new Response('data: {"text":"• A mutex is a"}\n\n'));
  const { options, shown } = request('What is a mutex?');
  await expect(client.answer(options)).rejects.toThrow('interrupted');
  expect(shown.join('')).toBe('• A mutex is a');
  expect(answers()).toHaveLength(1);
  await client.end();
});
const refused = (error: string) => new Response(JSON.stringify({ error }), { status: 429 });
test('a slot still closing is waited for; any other refusal is shown at once', async () => {
  const client = await ready();
  vi.mocked(fetch)
    .mockResolvedValueOnce(refused(IN_FLIGHT))
    .mockResolvedValueOnce(refused(IN_FLIGHT))
    .mockResolvedValueOnce(streamed('• A lock.\n'));
  const { options, shown } = request('What is a mutex?');
  const run = client.answer(options);
  await vi.advanceTimersByTimeAsync(600);
  await run;
  expect(shown.join('')).toBe('• A lock.\n');
  expect(new Set(answers().map(({ requestId }) => requestId)).size).toBe(3);
  vi.mocked(fetch).mockResolvedValueOnce(refused('Per-minute token budget reached'));
  await expect(client.answer(options)).rejects.toThrow('token budget');
  expect(answers()).toHaveLength(4);
  await client.end();
});
test('a slot that never closes is given up on, and stopping ends the wait', async () => {
  const client = await ready();
  vi.mocked(fetch).mockImplementation(async (url) =>
    String(url).endsWith('/answer') ? refused(IN_FLIGHT) : response({}),
  );
  const stuck = expect(client.answer(request('What is a mutex?').options)).rejects.toThrow(
    IN_FLIGHT,
  );
  await vi.advanceTimersByTimeAsync(2000);
  await stuck;
  expect(answers()).toHaveLength(5);
  const abort = new AbortController();
  const cancelled = expect(
    client.answer(request('What is a mutex?', { signal: abort.signal }).options),
  ).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(100);
  abort.abort();
  await vi.advanceTimersByTimeAsync(1000);
  await cancelled;
  expect(answers()).toHaveLength(6);
  await client.end();
});
