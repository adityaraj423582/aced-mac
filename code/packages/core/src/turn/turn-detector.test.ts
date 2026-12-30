import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  FAST_SETTLE_MS,
  MAX_WAIT_MS,
  QUIET_FALLBACK_MS,
  SETTLE_MS,
  STATEMENT_SETTLE_MS,
  TurnDetector,
  VOICE_GRACE_MS,
} from './turn-detector';
import { createCompletenessGate, heuristicVerdict } from './completeness-gate';

describe('ported turn detector', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const setup = (gate = vi.fn(async () => 'COMPLETE' as const)) => {
    const fire = vi.fn();
    return { fire, detector: new TurnDetector({ gate, onFire: fire }) };
  };
  test('runs settle and classifier concurrently; question mark takes fast path', async () => {
    const gate = vi.fn(
      () => new Promise<'COMPLETE'>((resolve) => setTimeout(() => resolve('COMPLETE'), 100)),
    );
    const { detector, fire } = setup(gate);
    detector.handleThemFinal('How do you validate?', true);
    await vi.advanceTimersByTimeAsync(FAST_SETTLE_MS - 1);
    expect(fire).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fire).toHaveBeenCalledExactlyOnceWith('How do you validate?');
  });
  test('accumulates multiple final fragments before end', async () => {
    const { detector, fire } = setup();
    detector.handleThemFinal('Please explain the', false);
    await vi.advanceTimersByTimeAsync(QUIET_FALLBACK_MS - 1);
    expect(fire).not.toHaveBeenCalled();
    detector.handleThemFinal('tradeoffs in your design', false);
    detector.handleThemUtteranceEnd(4);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(fire).toHaveBeenCalledExactlyOnceWith('Please explain the tradeoffs in your design');
  });
  test('half a question waits for the rest while the connection is gone', async () => {
    const { detector, fire } = setup();
    detector.handleThemFinal('Tell me about a time you', false);
    detector.hold();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fire).not.toHaveBeenCalled();
    detector.handleThemFinal('had to calm down an angry customer.', true);
    detector.release();
    await vi.advanceTimersByTimeAsync(STATEMENT_SETTLE_MS);
    expect(fire).toHaveBeenCalledExactlyOnceWith(
      'Tell me about a time you had to calm down an angry customer.',
    );
  });
  test('when nothing more comes of it, the silence counts from then on', async () => {
    const early = { onEarly: vi.fn(), onEarlyCancel: vi.fn() };
    const fire = vi.fn();
    const detector = new TurnDetector({ gate: async () => 'COMPLETE', onFire: fire, ...early });
    detector.handleThemFinal('Tell me about your last project.', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(early.onEarly).toHaveBeenCalledOnce();
    detector.hold();
    expect(early.onEarlyCancel).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fire).not.toHaveBeenCalled();
    detector.release();
    await vi.advanceTimersByTimeAsync(QUIET_FALLBACK_MS + STATEMENT_SETTLE_MS);
    expect(fire).toHaveBeenCalledExactlyOnceWith('Tell me about your last project.');
    // With nothing heard there is nothing to wait for.
    detector.hold();
    detector.release();
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS * 2);
    expect(fire).toHaveBeenCalledOnce();
  });
  test('explicit incomplete cannot be overruled by maximum wait', async () => {
    const fire = vi.fn();
    const detector = new TurnDetector({ gate: async () => 'INCOMPLETE', onFire: fire });
    detector.handleThemFinal('I was thinking about the', true);
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS * 2);
    expect(fire).not.toHaveBeenCalled();
    detector.forceFire();
    expect(fire).toHaveBeenCalledOnce();
  });
  test('unresolved gate eventually fails open', async () => {
    const { detector, fire } = setup(vi.fn(() => new Promise(() => {})));
    detector.handleThemFinal('Explain your validation approach', true);
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(fire).toHaveBeenCalledOnce();
  });
  test('ignores stale classifier after final continuation or reset', async () => {
    let resolve!: (value: 'COMPLETE') => void;
    const { detector, fire } = setup(
      vi.fn(
        () =>
          new Promise((r) => {
            resolve = r;
          }),
      ),
    );
    detector.handleThemFinal('Explain this first part', true);
    detector.handleThemFinal('and the second', false);
    resolve('COMPLETE');
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(fire).not.toHaveBeenCalled();
    detector.reset();
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(fire).not.toHaveBeenCalled();
  });
  test('interim speech cancels settling and the old silence deadline', async () => {
    const { detector, fire } = setup();
    detector.handleThemFinal('Explain the first part.', true);
    await vi.advanceTimersByTimeAsync(80);
    // Eight seconds of someone still talking: past the old deadline, and nothing may fire.
    for (let spoken = 0; spoken < 8000; spoken += 500) {
      detector.handleSpeechActivity();
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(fire).not.toHaveBeenCalled();
    detector.handleThemFinal('Also compare the alternative?', true);
    await vi.advanceTimersByTimeAsync(FAST_SETTLE_MS);
    expect(fire).toHaveBeenCalledExactlyOnceWith(
      'Explain the first part. Also compare the alternative?',
    );
  });
  test('duplicate and stale end signals never duplicate a fire', async () => {
    const { detector, fire } = setup();
    detector.handleThemFinal('What is the tradeoff?', true);
    detector.handleThemUtteranceEnd(-1);
    detector.handleThemUtteranceEnd(2);
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    detector.handleThemUtteranceEnd(2);
    expect(fire).toHaveBeenCalledOnce();
  });
  test('gate errors fail open and manual override cancels old timers', async () => {
    const { detector, fire } = setup(
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    detector.handleThemFinal('What is your approach?', true);
    detector.forceFire();
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(fire).toHaveBeenCalledOnce();
  });
});
describe('patience, lost signals and early answers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const setup = (gate: () => Promise<'COMPLETE' | 'INCOMPLETE'> = async () => 'COMPLETE') => {
    const events: string[] = [];
    const detector = new TurnDetector({
      gate,
      onFire: (text) => events.push(`fire:${text}`),
      onEarly: (text) => events.push(`early:${text}`),
      onEarlyCancel: () => events.push('cancel'),
    });
    return { detector, events };
  };
  test('a plain statement is given longer, because a question usually follows it', async () => {
    const { detector, events } = setup();
    detector.handleThemFinal('Your model looks great in the backtest.', true);
    await vi.advanceTimersByTimeAsync(STATEMENT_SETTLE_MS - 1);
    expect(events).not.toContain('fire:Your model looks great in the backtest.');
    await vi.advanceTimersByTimeAsync(1);
    expect(events).toContain('fire:Your model looks great in the backtest.');
  });
  test('an instruction without a question mark is not made to wait', async () => {
    const { detector, events } = setup();
    detector.handleThemFinal('So walk me through your approach.', true);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(events).toContain('fire:So walk me through your approach.');
  });
  test('a lost end-of-speech signal still ends in an answer', async () => {
    const { detector, events } = setup();
    detector.handleThemFinal('Why did you choose that design?', false);
    await vi.advanceTimersByTimeAsync(QUIET_FALLBACK_MS + FAST_SETTLE_MS);
    expect(events).toContain('fire:Why did you choose that design?');
  });
  test('a noise after the question delays it, and never loses it', async () => {
    const { detector, events } = setup();
    detector.handleThemFinal('Why did you choose that design?', true);
    await vi.advanceTimersByTimeAsync(60);
    detector.handleSpeechActivity(false);
    await vi.advanceTimersByTimeAsync(VOICE_GRACE_MS - 1);
    expect(events.some((event) => event.startsWith('fire'))).toBe(false);
    await vi.advanceTimersByTimeAsync(1 + FAST_SETTLE_MS);
    expect(events.filter((event) => event.startsWith('fire'))).toEqual([
      'fire:Why did you choose that design?',
    ]);
  });
  test('a noise with nothing pending changes nothing', async () => {
    const { detector, events } = setup();
    detector.handleSpeechActivity(false);
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(events).toEqual([]);
  });
  test('a finished question starts early and fires once the window closes', async () => {
    const { detector, events } = setup();
    detector.handleThemFinal('What is a mutex?', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toEqual(['early:What is a mutex?']);
    await vi.advanceTimersByTimeAsync(FAST_SETTLE_MS);
    expect(events).toEqual(['early:What is a mutex?', 'fire:What is a mutex?']);
  });
  test('more words drop the early answer and make a longer one', async () => {
    const { detector, events } = setup();
    detector.handleThemFinal('What is a mutex?', true);
    await vi.advanceTimersByTimeAsync(20);
    detector.handleThemFinal('And a semaphore?', true);
    await vi.advanceTimersByTimeAsync(FAST_SETTLE_MS);
    expect(events).toEqual([
      'early:What is a mutex?',
      'cancel',
      'early:What is a mutex? And a semaphore?',
      'fire:What is a mutex? And a semaphore?',
    ]);
  });
  test('an unfinished sentence starts nothing, and stopping drops what was started', async () => {
    const unfinished = setup(async () => 'INCOMPLETE');
    unfinished.detector.handleThemFinal('So what I wanted to', true);
    await vi.advanceTimersByTimeAsync(FAST_SETTLE_MS);
    expect(unfinished.events).toEqual([]);
    const { detector, events } = setup();
    detector.handleThemFinal('What is a mutex?', true);
    await vi.advanceTimersByTimeAsync(0);
    detector.reset();
    await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
    expect(events).toEqual(['early:What is a mutex?', 'cancel']);
  });
  test('a manual override takes over the early answer instead of cancelling it', async () => {
    const { detector, events } = setup();
    detector.handleThemFinal('What is a mutex?', true);
    await vi.advanceTimersByTimeAsync(0);
    detector.forceFire();
    expect(events).toEqual(['early:What is a mutex?', 'fire:What is a mutex?']);
  });
});
describe('faithful heuristic and classifier gate', () => {
  test.each([
    ['', 'INCOMPLETE'],
    ['okay', 'INCOMPLETE'],
    ['What?', 'COMPLETE'],
    ['Explain this and.', 'INCOMPLETE'],
    ['This is enough.', 'COMPLETE'],
    ['explain how this works', 'AMBIGUOUS'],
    ['it was you know', 'INCOMPLETE'],
  ])('%s → %s', (text, verdict) => expect(heuristicVerdict(text)).toBe(verdict));
  test('does not call classifier for clear cases and caches ambiguous results', async () => {
    const classify = vi.fn(async () => ({ complete: false, source: 'ai' as const }));
    const gate = createCompletenessGate({ classify });
    expect(await gate('Why?')).toBe('COMPLETE');
    expect(classify).not.toHaveBeenCalled();
    expect(await gate('some ambiguous words')).toBe('INCOMPLETE');
    await gate('some ambiguous words');
    expect(classify).toHaveBeenCalledOnce();
  });
});
