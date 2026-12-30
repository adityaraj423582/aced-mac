import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { AppEvent } from '@aced/core';
import type { AnswerRequest, InterviewProvider } from '@aced/core/ai';
import { InterviewSession, type AnswerStyle } from './session';
import type { DeepgramOptions } from '../listening/deepgram';
import type { Notes } from './notes';
const audio = vi.hoisted(() => ({
  event: (_value: unknown) => {
    void _value;
  },
  stopped: vi.fn(),
  finished: vi.fn(),
  behind: (_value: boolean) => {
    void _value;
  },
  gap: () => {},
  words: [] as unknown,
}));
vi.mock('../listening/deepgram', () => ({
  Deepgram: class {
    constructor(options: DeepgramOptions) {
      audio.event = options.onSpeech as typeof audio.event;
      audio.behind = options.onBehind;
      audio.gap = options.onGap;
      audio.words = options.words;
    }
    async start() {}
    send() {}
    finish() {
      audio.finished();
    }
    stop() {
      audio.stopped();
    }
  },
}));
const profile = {
  resume: 'Built a small scheduler in TypeScript and wrote its tests.',
  role: 'Engineer',
  company: 'Example',
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function setup(
  answer = vi.fn(async (options: AnswerRequest) => {
    options.onDelta('Example answer');
  }),
  over: Partial<InterviewProvider> = {},
  style?: () => AnswerStyle,
) {
  const provider = {
    early: false,
    memoryChars: () => undefined,
    preflight: vi.fn(async () => {}),
    classify: vi.fn(async () => ({ complete: true, source: 'ai' as const })),
    answer,
    code: vi.fn(),
    explain: vi.fn(),
    pseudocode: vi.fn(),
    ...over,
  } as unknown as InterviewProvider;
  const notes = {
    flush: vi.fn(async () => {}),
    newSession: vi.fn(),
    append: vi.fn(),
  } as unknown as Notes;
  const events: AppEvent[] = [];
  const session = new InterviewSession(
    () => provider,
    notes,
    (event) => events.push(event),
    vi.fn(),
    style,
  );
  return { session, answer, notes, events, provider };
}
test('final transcript reaches automatic answer and notes through the wired session', async () => {
  const { session, answer, notes, events } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  audio.event({
    type: 'transcript',
    text: 'What is the design?',
    final: false,
    speechFinal: false,
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(answer).not.toHaveBeenCalled();
  audio.event({ type: 'transcript', text: 'What is the design?', final: true, speechFinal: true });
  await vi.advanceTimersByTimeAsync(130);
  expect(answer).toHaveBeenCalledOnce();
  expect(
    events.some((event) => event.type === 'answer-delta' && event.text === 'Example answer'),
  ).toBe(true);
  expect(notes.append).toHaveBeenCalledWith('Interviewer', 'What is the design?');
  await session.stop();
});
test('a question during which the connection broke is answered as a whole', async () => {
  const { session, answer, notes } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  const hear = (text: string, speechFinal: boolean) =>
    audio.event({ type: 'transcript', text, final: true, speechFinal });
  hear('Tell me about a time you', false);
  audio.behind(true);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(answer).not.toHaveBeenCalled();
  hear('had to calm down an angry customer.', true);
  audio.behind(false);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(answer).toHaveBeenCalledOnce();
  const whole = 'Tell me about a time you had to calm down an angry customer.';
  expect(answer.mock.calls[0]![0].question).toBe(whole);
  // Half of a question of which the rest is lost is not put together with the next one.
  hear('And what would you have', false);
  audio.gap();
  hear('Why did you leave your last job?', true);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(answer.mock.lastCall![0].question).toBe('Why did you leave your last job?');
  expect(notes.append).toHaveBeenCalledWith('Audio gap', expect.stringContaining('missing'));
  await session.stop();
});
test('queues immutable follow-ups and preserves preceding answers as context', async () => {
  let finish!: () => void;
  const answer = vi.fn(
    (options: AnswerRequest) =>
      new Promise<void>((resolve) => {
        options.onDelta('First response');
        finish = resolve;
      }),
  );
  const { session } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  session.ask('First question?');
  session.ask('Why that choice?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer).toHaveBeenCalledOnce();
  answer.mockImplementationOnce(async (options) => {
    options.onDelta('Second response');
  });
  finish();
  await vi.advanceTimersByTimeAsync(0);
  expect(answer).toHaveBeenCalledTimes(2);
  expect(answer.mock.calls[1]?.[0].question).toBe('Why that choice?');
  expect(answer.mock.calls[1]?.[0].memory).toContain('Asked: First question?\nFirst response');
  await session.stop();
});
test('allowance ceiling closes capture immediately, finishes current answer and drops queued work', async () => {
  let finish!: () => void;
  const answer = vi.fn(
    (options: AnswerRequest) =>
      new Promise<void>((resolve) => {
        options.onDelta('Visible answer');
        finish = resolve;
      }),
  );
  const { session, events } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  session.ask('First question?');
  session.ask('Queued question?');
  await vi.advanceTimersByTimeAsync(0);
  const ending = session.finishCurrent();
  expect(events.some((event) => event.type === 'capture-ended')).toBe(true);
  expect(answer.mock.calls[0]![0].signal.aborted).toBe(false);
  expect(() => session.ask('Late question?')).toThrow();
  finish();
  await ending;
  expect(answer).toHaveBeenCalledOnce();
  expect(events.some((event) => event.type === 'stopped')).toBe(true);
});
test('stop cancels a stream, discards queued questions and does not leak history into next session', async () => {
  const answer = vi.fn(
    (options: AnswerRequest) =>
      new Promise<void>((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('cancel')), { once: true });
      }),
  );
  const { session } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  session.ask('Old question?');
  session.ask('Old pending?');
  await vi.advanceTimersByTimeAsync(0);
  await session.stop();
  expect(answer).toHaveBeenCalledOnce();
  answer.mockImplementationOnce(async (options) => {
    options.onDelta('Fresh answer');
  });
  await session.begin(profile, 'fixture-key', 'en');
  session.ask('New interview?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.calls[1]?.[0].memory).toBe('');
  await session.stop();
});

test('stop during the initial notes flush cannot resurrect a cancelled start', async () => {
  const { session, notes } = setup();
  let flush!: () => void;
  vi.mocked(notes.flush).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        flush = resolve;
      }),
  );
  const starting = session.begin(profile, 'fixture-key', 'en');
  const rejected = expect(starting).rejects.toThrow('Cancelled');
  await session.stop();
  flush();
  await rejected;
  expect(session.id).toBeNull();
  expect(notes.newSession).not.toHaveBeenCalled();
});

test('concurrent stops share cleanup and a new session waits for that cleanup', async () => {
  const { session, notes } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  let flush!: () => void;
  vi.mocked(notes.flush).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        flush = resolve;
      }),
  );
  const stopping = session.stop();
  expect(session.stop()).toBe(stopping);
  await expect(session.begin(profile, 'fixture-key', 'en')).rejects.toThrow('Wait');
  await Promise.resolve();
  flush();
  await stopping;
  await session.begin(profile, 'fixture-key', 'en');
  expect(session.id).not.toBeNull();
  await session.stop();
});

const heard = (text: string, speechFinal = true) =>
  audio.event({ type: 'transcript', text, final: true, speechFinal });
const shown = (events: AppEvent[]) =>
  events.flatMap((event) => (event.type === 'answer-delta' ? [event.text] : [])).join('');

test('an early answer is written out of sight and shown only when the question is over', async () => {
  const answer = vi.fn(async (options: AnswerRequest) => {
    options.onDelta('Early words');
  });
  const { session, events } = setup(answer, { early: true });
  await session.begin(profile, 'fixture-key', 'en');
  heard('What is a mutex?');
  await vi.advanceTimersByTimeAsync(50);
  expect(answer).toHaveBeenCalledOnce();
  expect(shown(events)).toBe('');
  expect(events.some((event) => event.type === 'answer-start')).toBe(false);
  await vi.advanceTimersByTimeAsync(80);
  expect(answer).toHaveBeenCalledOnce();
  expect(shown(events)).toBe('Early words');
  const order = events.map((event) => event.type).filter((type) => type.startsWith('answer'));
  expect(order).toEqual(['answer-start', 'answer-delta', 'answer-end']);
  await session.stop();
});
test('an early answer is cancelled, and nothing of it shown, when the speaker carries on', async () => {
  const signals: AbortSignal[] = [];
  const answer = vi.fn(async (options: AnswerRequest) => {
    signals.push(options.signal);
    options.onDelta(`Answer to: ${options.question}`);
  });
  const { session, events } = setup(answer, { early: true });
  await session.begin(profile, 'fixture-key', 'en');
  heard('What is a mutex?');
  await vi.advanceTimersByTimeAsync(50);
  heard('And a semaphore?');
  await vi.advanceTimersByTimeAsync(130);
  expect(signals[0]?.aborted).toBe(true);
  expect(shown(events)).toBe('Answer to: What is a mutex? And a semaphore?');
  await session.stop();
});
test('an early answer that fails is reported once it is asked for, and the next one works', async () => {
  const answer = vi
    .fn(async (options: AnswerRequest) => options.onDelta('fine'))
    .mockRejectedValueOnce(new Error('no credit left'));
  const { session, events } = setup(answer, { early: true });
  await session.begin(profile, 'fixture-key', 'en');
  heard('What is a mutex?');
  await vi.advanceTimersByTimeAsync(200);
  expect(events).toContainEqual({ type: 'error', message: 'no credit left' });
  heard('What is a lock?');
  await vi.advanceTimersByTimeAsync(200);
  expect(shown(events)).toBe('fine');
  await session.stop();
});
test('a locked answer is never overwritten, and unlocking answers again', async () => {
  const { session, answer, events } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  session.setLocked(true);
  heard('What is a mutex?');
  await vi.advanceTimersByTimeAsync(200);
  expect(answer).not.toHaveBeenCalled();
  expect(() => session.ask('Typed?')).toThrow('locked');
  session.setLocked(false);
  heard('What is a lock?');
  await vi.advanceTimersByTimeAsync(200);
  expect(shown(events)).toBe('Example answer');
  await session.stop();
});
test('a restarted answer is remembered as it ended, not as it began', async () => {
  const answer = vi.fn(async (options: AnswerRequest) => {
    options.onDelta('Half an ans');
    options.onRestart();
    options.onDelta('Whole answer');
    options.onServed({ slot: 'backup', label: 'BackupCo', model: 'm', reason: 'MainCo: busy' });
  });
  const { session, events } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  session.ask('First?');
  await vi.advanceTimersByTimeAsync(0);
  session.ask('Second?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.calls[1]?.[0].memory).toContain('First?\nWhole answer');
  expect(answer.mock.calls[1]?.[0].memory).not.toContain('Half an ans');
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'served', slot: 'backup', reason: 'MainCo: busy' }),
  );
  await session.stop();
});
test('a solution is remembered whole with its problem, and its pseudo code can be asked for', async () => {
  const code = vi.fn<InterviewProvider['code']>(async (options) => {
    options.onProblem?.('Two Sum');
    options.onDelta('(Corrected after a second check - use this version.)\n\nApproach: one pass.');
  });
  const pseudocode = vi.fn<InterviewProvider['pseudocode']>(async (options) =>
    options.onDelta('FOR EACH'),
  );
  const { session, answer } = setup(undefined, { code, pseudocode });
  await session.begin(profile, 'fixture-key', 'en');
  expect(() => session.pseudocode()).toThrow('Code first');
  session.code(['data:image/jpeg;base64,AAAA']);
  await vi.advanceTimersByTimeAsync(0);
  session.ask('Why this approach?');
  await vi.advanceTimersByTimeAsync(0);
  const memory = answer.mock.calls[0]?.[0].memory ?? '';
  expect(memory).toContain('PROBLEM ON SCREEN:\nTwo Sum');
  expect(memory).toContain('Approach: one pass.');
  expect(memory).not.toContain('Corrected after');
  session.pseudocode();
  await vi.advanceTimersByTimeAsync(0);
  expect(pseudocode.mock.calls[0]?.[0].memory).toContain('Two Sum');
  session.clear();
  expect(() => session.pseudocode()).toThrow('Code first');
  await session.stop();
});
/** An answer whose check goes on after it is written, until the test says how it ends. */
function checked() {
  const checks: { request: AnswerRequest; end: (fixed?: string) => void }[] = [];
  const answer = vi.fn(async (request: AnswerRequest) => {
    request.onDelta(`• Draft of **${request.question}**`);
    request.onWritten?.();
    await new Promise<void>((resolve) => {
      checks.push({
        request,
        end: (fixed) => {
          if (fixed) request.onFixed?.(fixed);
          resolve();
        },
      });
      request.signal.addEventListener('abort', () => resolve());
    });
  });
  return { answer, checks };
}
test('a correction that comes after the answer reaches the screen, the memory and the notes', async () => {
  const { answer, checks } = checked();
  const { session, events, notes } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  session.ask('One?');
  await vi.advanceTimersByTimeAsync(0);
  expect(events.at(-1)).toMatchObject({ type: 'answer-end', status: 'complete' });
  const written = () =>
    vi.mocked(notes.append).mock.calls.filter(([title]) => /^Answer/.test(title));
  expect(written()).toEqual([]);
  checks[0]!.end('• Corrected: it is **391**.');
  await vi.advanceTimersByTimeAsync(0);
  expect(events.at(-1)).toMatchObject({
    type: 'answer-fixed',
    text: '• Corrected: it is **391**.',
  });
  // In words, without the marks of the overlay, and once.
  expect(written().map(([, text]) => text)).toEqual(['• Corrected: it is 391.']);
  session.ask('Two?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.lastCall?.[0].memory).toContain('it is 391.');
  expect(answer.mock.lastCall?.[0].memory).not.toContain('Draft');
  await session.stop();
});
test('the next question does not wait for a check, and ends it', async () => {
  const { answer, checks } = checked();
  const { session, events, notes } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  session.ask('One?');
  await vi.advanceTimersByTimeAsync(0);
  session.ask('Two?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer).toHaveBeenCalledTimes(2);
  expect(answer.mock.lastCall?.[0].memory).toContain('Draft of One?');
  expect(checks[0]!.request.signal.aborted).toBe(true);
  expect(checks[1]!.request.signal.aborted).toBe(false);
  checks[0]!.request.onFixed?.('too late');
  // Stopping ends the last check too, and both answers are in the notes, in order.
  await session.stop();
  expect(events.some((event) => event.type === 'answer-fixed')).toBe(false);
  expect(
    vi
      .mocked(notes.append)
      .mock.calls.filter(([title]) => /^Answer/.test(title))
      .map(([, text]) => text),
  ).toEqual(['• Draft of One?', '• Draft of Two?']);
});
test('a solution goes on being checked while the next question is answered', async () => {
  let fix!: (text: string) => void;
  const code = vi.fn<InterviewProvider['code']>(async (request) => {
    request.onProblem?.('Two Sum');
    request.onDelta('Say: one pass.');
    request.onWritten?.();
    await new Promise<void>(
      (resolve) =>
        (fix = (text) => {
          request.onFixed?.(text);
          resolve();
        }),
    );
  });
  const { session, answer, events } = setup(undefined, { code });
  await session.begin(profile, 'fixture-key', 'en');
  session.code(['data:image/jpeg;base64,AAAA']);
  await vi.advanceTimersByTimeAsync(0);
  session.ask('Why one pass?');
  await vi.advanceTimersByTimeAsync(0);
  fix('Say: two passes.');
  await vi.advanceTimersByTimeAsync(0);
  expect(events.at(-1)).toMatchObject({ type: 'answer-fixed', text: 'Say: two passes.' });
  session.ask('And now?');
  await vi.advanceTimersByTimeAsync(0);
  const memory = answer.mock.lastCall?.[0].memory ?? '';
  expect(memory).toContain('Two Sum');
  expect(memory).toContain('two passes');
  expect(memory).not.toContain('one pass.');
  await session.stop();
});
test('what was just heard goes with the question, and the memory is cut to what the key allows', async () => {
  const { session, answer } = setup(undefined, { memoryChars: () => 400 });
  await session.begin(profile, 'fixture-key', 'en');
  for (let n = 1; n <= 8; n++) {
    session.ask(`Question ${n}?`);
    await vi.advanceTimersByTimeAsync(0);
  }
  heard('We have two queues.', false);
  heard('Which one is better?');
  await vi.advanceTimersByTimeAsync(200);
  const last = answer.mock.lastCall?.[0];
  expect(last?.question).toBe('We have two queues. Which one is better?');
  expect(last?.transcript).toBe('Them: We have two queues.\nThem: Which one is better?');
  expect(last?.memory.length).toBeLessThanOrEqual(600);
  expect(last?.memory).toContain('Question 8?');
  await session.stop();
});

test('practice answers without listening, and leaves no trace in notes or memory', async () => {
  const { session, answer, notes, events } = setup();
  await session.practice(profile, 'Tell me about yourself.');
  expect(shown(events)).toBe('Example answer');
  expect(events.map((event) => event.type)).toEqual(['answer-start', 'answer-delta', 'answer-end']);
  expect(notes.append).not.toHaveBeenCalled();
  expect(session.id).toBeNull();
  await session.begin(profile, 'fixture-key', 'en');
  await expect(session.practice(profile, 'Again?')).rejects.toThrow('Stop the interview');
  session.ask('First?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.lastCall?.[0].memory).toBe('');
  await session.stop();
});
test('a practice answer that fails says why; stopping cancels it quietly, and it can be tried again', async () => {
  const answer = vi
    .fn(async (options: AnswerRequest) => options.onDelta('fine'))
    .mockRejectedValueOnce(new Error('no credit left'))
    .mockImplementationOnce(
      (options) =>
        new Promise((_resolve, reject) =>
          options.signal.addEventListener('abort', () => reject(new Error('cancel'))),
        ),
    );
  const { session, events } = setup(answer);
  await expect(session.practice(profile, 'One?')).rejects.toThrow('no credit left');
  const second = session.practice(profile, 'Two?');
  await session.stop();
  await second;
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'answer-end', status: 'cancelled' }),
  );
  await session.practice(profile, 'Three?');
  expect(shown(events)).toBe('fine');
});
test('call housekeeping is not answered, and Ctrl+Enter answers it anyway', async () => {
  const { session, answer, events } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  audio.event({
    type: 'transcript',
    text: 'Can you see my screen?',
    final: true,
    speechFinal: true,
  });
  await vi.advanceTimersByTimeAsync(2000);
  expect(answer).not.toHaveBeenCalled();
  expect(events).toContainEqual(
    expect.objectContaining({ type: 'status', value: expect.stringContaining('Ctrl+Enter') }),
  );
  session.ask();
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.calls[0]?.[0].question).toBe('Can you see my screen?');
  await session.stop();
});
test('Answer now takes the question asked while ACED did not answer by itself', async () => {
  const code = vi.fn(async (options: { onDelta: (text: string) => void }) => {
    options.onDelta('```python\npass\n```');
  });
  const { session, answer } = setup(undefined, { code } as unknown as Partial<InterviewProvider>);
  const asked = async () => {
    session.ask();
    await vi.advanceTimersByTimeAsync(0);
    return answer.mock.lastCall?.[0].question;
  };
  await session.begin(profile, 'fixture-key', 'en');
  await say('Tell me about yourself.');
  expect(answer).toHaveBeenCalledOnce();
  // Code stops the automatic answers. A remark after a question does not take its place.
  session.code(['data:image/jpeg;base64,AAAA']);
  await vi.advanceTimersByTimeAsync(0);
  await say('What is the time complexity?');
  await say('Take your time.');
  await say('I will wait here.');
  expect(answer).toHaveBeenCalledOnce();
  expect(await asked()).toBe('What is the time complexity?');
  await say('Explain how you would test it.');
  expect(await asked()).toBe('Explain how you would test it.');
  // Nothing new was said: the same one is answered again.
  expect(await asked()).toBe('Explain how you would test it.');
  // Held, and released.
  session.setLocked(true);
  await say('Why did you leave your last job?');
  session.setLocked(false);
  expect(await asked()).toBe('Why did you leave your last job?');
  await session.stop();
});
test('what is being said when Code is pressed is not lost', async () => {
  const code = vi.fn(async () => {});
  const { session, answer } = setup(undefined, { code } as unknown as Partial<InterviewProvider>);
  await session.begin(profile, 'fixture-key', 'en');
  audio.event({ type: 'transcript', text: 'So how would you', final: true, speechFinal: false });
  session.code(['data:image/jpeg;base64,AAAA']);
  await say('find the longest path?');
  session.ask();
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.lastCall?.[0].question).toBe('So how would you find the longest path?');
  await session.stop();
});
test('Answer now in the middle of the last words waits for them, and not for long', async () => {
  const { session, answer } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  await say('Tell me about yourself.');
  const guess = (text: string) =>
    audio.event({ type: 'transcript', text, final: false, speechFinal: false });
  guess('How do you handle a late');
  session.ask();
  session.ask();
  await vi.advanceTimersByTimeAsync(100);
  expect(audio.finished).toHaveBeenCalledOnce();
  expect(answer).toHaveBeenCalledOnce();
  audio.event({
    type: 'transcript',
    text: 'How do you handle a late project?',
    final: true,
    speechFinal: false,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.lastCall?.[0].question).toBe('How do you handle a late project?');
  // The last words do not come: what was understood so far has to do.
  guess('And how do you plan');
  session.ask();
  await vi.advanceTimersByTimeAsync(700);
  expect(answer.mock.lastCall?.[0].question).toBe('And how do you plan');
  // A guess from long ago is over.
  guess('Hm');
  await vi.advanceTimersByTimeAsync(2100);
  session.ask();
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.lastCall?.[0].question).toBe('And how do you plan');
  expect(answer).toHaveBeenCalledTimes(4);
  await session.stop();
});
test('a typed question and the one being spoken are both answered', async () => {
  const { session, answer } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  audio.event({
    type: 'transcript',
    text: 'Which database would',
    final: true,
    speechFinal: false,
  });
  session.ask('What is a B-tree?');
  await say('you choose for this?');
  expect(answer.mock.calls.map(([request]) => request.question)).toEqual([
    'What is a B-tree?',
    'Which database would you choose for this?',
  ]);
  await session.stop();
});
test('the answer length and the names are used for every answer, and heard from the start', async () => {
  const style = { length: 'short' as const, words: ['Kubernetes', 'Priya'] };
  const { session, answer } = setup(undefined, {}, () => style);
  await session.begin(profile, 'fixture-key', 'en');
  expect(audio.words).toEqual(['Kubernetes', 'Priya']);
  session.ask('What is a pod?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.calls[0]?.[0]).toMatchObject(style);
  await session.stop();
  // Names that are only listened for are not put before the AI, which would bring them up.
  await session.begin(profile, 'fixture-key', 'en', undefined, ['Kubernetes', 'Priya', 'Zyvotek']);
  expect(audio.words).toEqual(['Kubernetes', 'Priya', 'Zyvotek']);
  session.ask('What is a pod?');
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.lastCall?.[0]).toMatchObject(style);
  await session.stop();
});
test('Code reads every screenshot it was given, in order', async () => {
  const code = vi.fn<InterviewProvider['code']>(async (options) => {
    options.onDelta('Approach.');
  });
  const { session } = setup(undefined, { code });
  await session.begin(profile, 'fixture-key', 'en');
  expect(() => session.code([])).toThrow('nothing on screen');
  session.code(['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,BBBB']);
  await vi.advanceTimersByTimeAsync(0);
  expect(code.mock.calls[0]?.[0].images).toEqual([
    'data:image/jpeg;base64,AAAA',
    'data:image/jpeg;base64,BBBB',
  ]);
  await session.stop();
});
test('a summary is written after the interview, and resolves to what it wrote', async () => {
  const summary = vi.fn<InterviewProvider['summary']>(async (options) => {
    options.onDelta('IN SHORT\n');
    options.onDelta('• An interview.');
  });
  const { session, events, notes } = setup(undefined, { summary });
  expect(await session.summarize('Them: Hello.', profile)).toBe('IN SHORT\n• An interview.');
  expect(summary.mock.calls[0]?.[0]).toMatchObject({
    record: 'Them: Hello.',
    role: 'Engineer',
    company: 'Example',
  });
  expect(events[0]).toMatchObject({ type: 'answer-start', kind: 'summary' });
  expect(notes.append).not.toHaveBeenCalled();
  await session.begin(profile, 'fixture-key', 'en');
  await expect(session.summarize('Them: Hello.', profile)).rejects.toThrow('Stop the interview');
  await session.stop();
});

// --- When they asked for nothing ----------------------------------------------------------

/** Says it and waits until ACED takes the turn for finished. */
async function say(text: string) {
  audio.event({ type: 'transcript', text, final: true, speechFinal: true });
  await vi.advanceTimersByTimeAsync(1_100);
}
/** An AI whose answers are written and ended by hand. */
function byHand() {
  const runs: {
    question: string;
    memory: string;
    signal: AbortSignal;
    write: (text: string) => void;
    end: () => Promise<void>;
    fail: (error: Error) => Promise<void>;
  }[] = [];
  const answer = vi.fn(
    (options: AnswerRequest) =>
      new Promise<void>((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted')));
        const settle = async (action: () => void) => {
          action();
          await vi.advanceTimersByTimeAsync(0);
        };
        runs.push({
          question: options.question,
          memory: options.memory,
          signal: options.signal,
          write: options.onDelta,
          end: () => settle(resolve),
          fail: (error) => settle(() => reject(error)),
        });
      }),
  );
  return { answer, runs };
}
const REMARK = 'We are a team of about ten people, mostly remote.';

test('a remark leaves the answer on screen alone, and its reply stands beside it once it is whole', async () => {
  const { answer, runs } = byHand();
  const { session, events, notes } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  await say('How do you review code?');
  runs[0]!.write('• In small steps.');
  await runs[0]!.end();
  await say(REMARK);
  expect(runs[1]!.question).toBe(REMARK);
  // One line needs only the last answer, not all of the session.
  expect(runs[1]!.memory).toContain('Asked: How do you review code?\n• In small steps.');
  runs[1]!.write('• That is a good size ');
  await vi.advanceTimersByTimeAsync(0);
  expect(events.filter((event) => event.type === 'beside')).toEqual([]);
  runs[1]!.write('for a team.');
  await runs[1]!.end();
  expect(events.filter((event) => event.type === 'answer-start')).toHaveLength(1);
  expect(events.at(-1)).toEqual({
    type: 'beside',
    id: expect.any(String),
    question: REMARK,
    text: '• That is a good size for a team.',
  });
  const labels = vi.mocked(notes.append).mock.calls.map(([label]) => label.split(' ')[0]);
  expect(labels).toEqual(['Interviewer', 'Question', 'Answer', 'Interviewer', 'Reply']);
  await say('Why would you join us?');
  expect(runs[2]!.memory).toContain(`- ${REMARK} -> I could say: That is a good size for a team.`);
  await session.stop();
});

test('a reply that becomes a real answer takes the screen from its first word', async () => {
  const { answer, runs } = byHand();
  const { session, events } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  await say(REMARK);
  runs[0]!.write('• First of all this.\n• ');
  await vi.advanceTimersByTimeAsync(0);
  expect(events.some((event) => event.type === 'answer-start')).toBe(false);
  runs[0]!.write('And then that.');
  await vi.advanceTimersByTimeAsync(0);
  expect(events.filter((event) => event.type.startsWith('answer-'))).toMatchObject([
    { type: 'answer-start', question: REMARK },
    { type: 'answer-delta', text: '• First of all this.\n• ' },
    { type: 'answer-delta', text: 'And then that.' },
  ]);
  await runs[0]!.end();
  expect(events.at(-1)).toMatchObject({ type: 'answer-end', status: 'complete' });
  expect(events.some((event) => event.type === 'beside')).toBe(false);
  await say('Why would you join us?');
  expect(runs[1]!.memory).toContain(`Asked: ${REMARK}\n• First of all this.`);
  expect(runs[1]!.memory).not.toContain('I could say');
  await session.stop();
});

test('a question never waits for the reply to a remark, and only the newest remark gets one', async () => {
  const { answer, runs } = byHand();
  const { session, events } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  await say(REMARK);
  await say('How do you review code?');
  expect(runs[0]!.signal.aborted).toBe(true);
  expect(runs[1]!.question).toBe('How do you review code?');
  // Both are said while the answer is being written.
  await say('We had a similar problem last year.');
  await say('It took us a long time to get there.');
  expect(runs).toHaveLength(2);
  await runs[1]!.end();
  expect(runs.map(({ question }) => question).slice(2)).toEqual([
    'It took us a long time to get there.',
  ]);
  expect(events.some((event) => event.type === 'error')).toBe(false);
  await session.stop();
});

test('the answer on screen goes on being checked while they only tell something', async () => {
  let fixed!: (text: string) => void;
  const answer = vi.fn(async (options: AnswerRequest) => {
    options.onDelta('• Four.');
    if (answer.mock.calls.length > 1) return;
    options.onWritten?.();
    await new Promise<void>((resolve) => {
      fixed = (text) => {
        options.onFixed?.(text);
        resolve();
      };
    });
  });
  const { session, events } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  await say('What is two plus three?');
  await say(REMARK);
  expect(answer.mock.calls[0]![0].signal.aborted).toBe(false);
  expect(events.at(-1)).toMatchObject({ type: 'beside', text: '• Four.' });
  fixed('• Five.');
  await vi.advanceTimersByTimeAsync(0);
  expect(events.at(-1)).toMatchObject({ type: 'answer-fixed', text: '• Five.' });
  await session.stop();
});

test('Ctrl+Enter after a remark gives a whole answer to it', async () => {
  const { session, answer, events } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  await say(REMARK);
  expect(events.at(-1)?.type).toBe('beside');
  session.ask();
  await vi.advanceTimersByTimeAsync(0);
  expect(answer.mock.calls[1]![0].question).toBe(`${REMARK} What do you think of that?`);
  expect(events.at(-1)).toMatchObject({ type: 'answer-end', status: 'complete' });
  expect(events.filter((event) => event.type === 'answer-start')).toMatchObject([
    { question: REMARK },
  ]);
  await session.stop();
});

test('what belongs to the question before it is answered in full', async () => {
  const { session, events } = setup();
  await session.begin(profile, 'fixture-key', 'en');
  await say('Sell me this pen.');
  await say('I already have a drawer full of them.');
  session.clear();
  await say('How would you design a rate limiter?');
  await say('It has to handle a million users.');
  expect(events.filter((event) => event.type === 'answer-start')).toHaveLength(4);
  expect(events.some((event) => event.type === 'beside')).toBe(false);
  await session.stop();
});

test('a reply that fails is reported and leaves the answer alone', async () => {
  const { answer, runs } = byHand();
  const { session, events } = setup(answer);
  await session.begin(profile, 'fixture-key', 'en');
  await say(REMARK);
  await runs[0]!.fail(new Error('No connection.'));
  expect(events.at(-1)).toEqual({ type: 'error', message: 'No connection.' });
  expect(events.some((event) => event.type.startsWith('answer-'))).toBe(false);
  await say('How do you review code?');
  await runs[1]!.end();
  expect(events.at(-1)).toMatchObject({ type: 'answer-end', status: 'complete' });
  await session.stop();
});

test('an early start is for what they ask: with a plan only a sure question, never a remark', async () => {
  const started = async (early: InterviewProvider['early'], text: string) => {
    const { session, answer } = setup(undefined, { early });
    await session.begin(profile, 'fixture-key', 'en');
    audio.event({ type: 'transcript', text, final: true, speechFinal: true });
    await vi.advanceTimersByTimeAsync(50);
    const count = answer.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1_100);
    // Started early or not, it is asked for once.
    expect(answer).toHaveBeenCalledOnce();
    await session.stop();
    return count === 1;
  };
  expect(await started('questions', 'How do you review code?')).toBe(true);
  expect(await started('questions', 'So tell me about your last project.')).toBe(true);
  expect(await started('questions', 'Your biggest weakness.')).toBe(false);
  expect(await started('questions', REMARK)).toBe(false);
  expect(await started(true, 'Your biggest weakness.')).toBe(true);
  expect(await started(true, REMARK)).toBe(false);
  expect(await started(false, 'How do you review code?')).toBe(false);
});

test('an early start does not wait for the reply to a remark either', async () => {
  const { answer, runs } = byHand();
  const { session } = setup(answer, { early: 'questions' });
  await session.begin(profile, 'fixture-key', 'en');
  await say(REMARK);
  audio.event({
    type: 'transcript',
    text: 'How do you review code?',
    final: true,
    speechFinal: true,
  });
  await vi.advanceTimersByTimeAsync(50);
  expect(runs[1]!.question).toBe('How do you review code?');
  expect(runs[0]!.signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(100);
  expect(runs[0]!.signal.aborted).toBe(true);
  expect(runs).toHaveLength(2);
  await session.stop();
});
