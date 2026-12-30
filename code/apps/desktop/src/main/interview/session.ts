import { randomUUID } from 'node:crypto';
import {
  asksAboutCode,
  asksNothing,
  asksOutright,
  CORRECTED_NOTE,
  createCompletenessGate,
  notForMe,
  onlyTells,
  sessionMemoryText,
  TurnDetector,
  withoutKeys,
  type AnswerKind,
  type AnswerLength,
  type AppEvent,
  type Language,
  type Profile,
} from '@aced/core';
import type { InterviewProvider, StreamHooks } from '@aced/core/ai';
import { Deepgram, type SpeechEvent, type SpeechPass } from '../listening/deepgram';
import { Notes } from './notes';

/** What was asked and answered, or only told. */
interface Turn {
  question: string;
  text: string;
  told?: boolean;
}

interface Job {
  kind: AnswerKind;
  question: string;
  images?: string[];
  queuedAt: number;
  sourceEndAt?: number;
  /** They asked for nothing: the answer on screen stays, and one line stands beside it. */
  told?: Turn;
  /** Nothing was asked, but the user wants an answer to it. */
  wanted?: boolean;
}

/** One answer being written: on screen, or (when started early) not yet. */
interface Run {
  id: string;
  job: Job;
  abort: AbortController;
  /** False while it was started early and has not been asked for: nothing reaches the screen. */
  live: boolean;
  /** What happened while it was not live, replayed in order when it is asked for. */
  backlog: (() => void)[];
  answer: string;
  /** Text read off the screen, for the session memory. */
  problem: string;
  /** What the session memory holds of it, so that a correction reaches that too. */
  kept: { text: string } | null;
  /** A reply to a remark has become longer than the one line it was to be. */
  grown?: () => void;
  /** Settles when all of it is written, or when that failed. A check of it may still be running. */
  written: Promise<void>;
  /** Settles when nothing in it can change any more. */
  done: Promise<void>;
}

/** Lines of transcript sent with a question, and the most characters of them. */
const TRANSCRIPT_LINES = 12;
const TRANSCRIPT_CHARS = 3_000;
/** Every solution is sent with every later request, so this trades recall against prompt size. */
const MAX_SOLUTIONS = 6;
const MAX_SOLUTION_CHARS = 6_000;
const MAX_SOLUTIONS_CHARS = 14_000;
/** Far more than one interview; only stops an app left running all day growing without bound. */
const MAX_TURNS = 150;
/** Longer than any settle window: an early answer nobody asked for by then never will be. */
const EARLY_KEEP_MS = 5_000;
/** Words that were only guesses so far are final within this time, or taken as they are. */
const LAST_WORDS_MS = 700;
/** While somebody speaks a new guess comes every second: an older one is over. */
const GUESS_FRESH_MS = 2_000;
const MAX_ANSWER_CHARS = 32_000;
/** So many questions back, a turn can still belong to one of them. */
const ASKED_BEFORE = 8;
/** What stands beside an answer is one line of up to this many characters. */
const BESIDE_CHARS = 260;
const isOneLine = (text: string): boolean =>
  text.trim().length <= BESIDE_CHARS &&
  text.split('\n').filter((line) => /[\p{L}\d]/u.test(line)).length < 2;

const LABELS: Record<Exclude<AnswerKind, 'answer' | 'summary'>, string> = {
  code: 'Solve the problem on screen',
  explain: 'Explain the code on screen',
  pseudocode: 'Pseudocode of the last solution',
};

/** How answers are to be written, as the user set it. */
export interface AnswerStyle {
  length: AnswerLength;
  /** Names and terms to spell right. */
  words: string[];
}
const PLAIN: AnswerStyle = { length: 'normal', words: [] };

export class InterviewSession {
  private generation = 0;
  private stopping: Promise<void> | null = null;
  get isStopping() {
    return this.stopping !== null;
  }
  id: string | null = null;
  private abort = new AbortController();
  private current: Run | null = null;
  private early: Run | null = null;
  /** Written answers that are still being checked, and how each ended. */
  private checking = new Map<Run, string>();
  private earlyTimer?: ReturnType<typeof setTimeout>;
  private speech: Deepgram | null = null;
  private detector: TurnDetector | null = null;
  private turns: Turn[] = [];
  private solutions: { text: string }[] = [];
  /** The latest questions, answered or not. */
  private asked: string[] = [];
  /** Something on the screen was solved or explained. */
  private coding = false;
  private heard: string[] = [];
  private queue: Job[] = [];
  private sourceEndAt?: number;
  private lastFinalAt?: number;
  private draining = false;
  private running: Promise<void> | null = null;
  private profile: Profile | null = null;
  private paused = false;
  private locked = false;
  private manual = false;
  private lastQuestion = '';
  /** It was put by while ACED did not answer by itself, and is still to be answered. */
  private waiting = false;
  /** What is being said and not final yet. */
  private guess: { text: string; at: number } | null = null;
  /** An answer was asked for in the middle of the last words: it comes with them. */
  private withLastWords?: ReturnType<typeof setTimeout>;
  private lastPcm = 0;
  private watchdog?: ReturnType<typeof setInterval>;
  private practising: AbortController | null = null;
  private paints = new Map<
    string,
    { dispatchedAt: number; queuedAt: number; sourceEndAt?: number }
  >();
  constructor(
    private provider: () => InterviewProvider,
    private notes: Notes,
    private emit: (event: AppEvent) => void,
    private diagnostic: (event: string, data: Record<string, unknown>) => void,
    private style: () => AnswerStyle = () => PLAIN,
  ) {}

  async begin(
    profile: Profile,
    key: string,
    language: Language,
    credential?: SpeechPass,
    /** Names and terms to hear right. */
    words = this.style().words,
  ) {
    if (this.id || this.stopping) throw new Error('Wait for the previous session to stop.');
    const generation = ++this.generation;
    await this.notes.flush();
    if (generation !== this.generation) throw new Error('Cancelled');
    this.notes.newSession();
    this.id = randomUUID();
    const id = this.id;
    this.profile = profile;
    this.forget();
    this.paused = false;
    this.locked = false;
    this.draining = false;
    this.sourceEndAt = undefined;
    this.lastFinalAt = undefined;
    this.abort = new AbortController();
    this.emit({ type: 'auto', paused: false });
    const gate = createCompletenessGate({
      classify: (text) => this.provider().classify(text, this.abort.signal),
    });
    this.detector = new TurnDetector({
      gate,
      onFire: (text) => this.fired(text),
      onEarly: (text) => this.startEarly(text),
      onEarlyCancel: () => this.dropEarly('the speaker carried on'),
    });
    try {
      this.emit({ type: 'status', hearing: 'connecting', value: '' });
      await this.provider().preflight(this.abort.signal);
      if (this.id !== id) throw new Error('Cancelled');
      this.speech = new Deepgram({
        key,
        language,
        credential,
        words,
        onSpeech: (event) => this.onSpeech(event),
        onStatus: (value, hearing) => this.emit({ type: 'status', hearing, value }),
        onBehind: (behind) => (behind ? this.detector?.hold() : this.detector?.release()),
        onGap: () => {
          this.detector?.reset();
          this.notes.append(
            'Audio gap',
            'No connection for too long: some of the call is missing.',
          );
        },
        onFatal: () => void this.stop(),
      });
      await this.speech.start(this.abort.signal);
      if (this.id !== id) throw new Error('Cancelled');
      this.lastPcm = Date.now();
      this.watchdog = setInterval(() => {
        if (Date.now() - this.lastPcm > 15000) {
          this.emit({
            type: 'error',
            message:
              'The call’s sound stopped arriving. Check your playback device, then start again.',
          });
          void this.stop();
        }
      }, 5000);
      return id;
    } catch (error) {
      if (this.id === id) await this.stop();
      throw error;
    }
  }
  private onSpeech(event: SpeechEvent) {
    if (!this.id) return;
    if (event.type === 'activity') {
      this.detector?.handleSpeechActivity(false);
      return;
    }
    if (event.type === 'end') {
      this.guess = null;
      this.detector?.handleThemUtteranceEnd(event.lastWordEnd);
      return;
    }
    this.guess = event.final ? null : { text: event.text, at: performance.now() };
    this.emit({ type: 'transcript', text: event.text, final: event.final });
    if (event.final) {
      this.lastFinalAt = performance.now();
      this.sourceEndAt = this.speech?.sourceEndAt?.(event.sourceEndSeconds);
      this.diagnostic('source-final', {
        receivedAt: this.lastFinalAt,
        sourceEndAt: this.sourceEndAt,
        sourceEndSeconds: event.sourceEndSeconds,
      });
      this.heard = [...this.heard, event.text].slice(-TRANSCRIPT_LINES);
      this.notes.append('Interviewer', event.text);
      this.detector?.handleThemFinal(event.text, event.speechFinal);
      if (this.withLastWords) this.answerNow();
    } else this.detector?.handleSpeechActivity();
  }
  pcm(id: string, data: ArrayBuffer) {
    if (!this.id || id !== this.id) return;
    this.lastPcm = Date.now();
    this.speech?.send(data);
  }

  // --- What gets asked ------------------------------------------------------------------

  /** The turn detector decided the speaker has finished. */
  private fired(text: string) {
    const question = text || (this.manual ? this.lastQuestion : '');
    if (!question || ((this.paused || this.locked) && !this.manual)) {
      if (question) this.putBy(question);
      this.dropEarly('not answering');
      return;
    }
    // Call housekeeping ("can you see my screen?", "thanks") is not for the user to answer. The Ask
    // hotkey answers it anyway: it is what Ctrl+Enter now asks.
    const reason = this.manual ? null : notForMe(question);
    if (reason) {
      this.dropEarly('not for the user');
      this.lastQuestion = question;
      this.diagnostic('not-for-me', {});
      this.emit({
        type: 'status',
        value: `No answer written: ${reason}. Press Ctrl+Enter for one.`,
      });
      return;
    }
    if (this.lastFinalAt !== undefined)
      this.diagnostic('turn-fire', {
        finalToFireMs: Math.round(performance.now() - this.lastFinalAt),
        sourceEndAt: this.sourceEndAt,
      });
    const { sourceEndAt } = this;
    if (this.manual)
      return this.enqueue({
        kind: 'answer',
        question,
        sourceEndAt,
        wanted: asksNothing(question),
      });
    const told = onlyTells(question, {
      role: this.profile?.role,
      earlier: this.asked.length > 0 || this.coding,
      before: this.asked,
      coding: this.coding,
    });
    this.enqueue({
      kind: 'answer',
      question,
      sourceEndAt,
      ...(told && { told: { question, text: '', told } }),
    });
  }
  /** Heard while ACED does not answer by itself: "Answer now" is about this from now on. */
  private putBy(question: string) {
    const asks = asksOutright(question);
    // "Take your time." after a question does not take its place.
    if (notForMe(question) || (this.waiting && !asks)) return;
    this.lastQuestion = question;
    this.waiting = asks;
  }
  ask(question?: string) {
    this.requireSession();
    if (question) {
      // What is being said meanwhile is a question of its own, answered after this one.
      this.notes.append('Typed question', question);
      this.enqueue({ kind: 'answer', question });
    } else if (this.withLastWords) return;
    else if (this.guess && performance.now() - this.guess.at < GUESS_FRESH_MS) {
      // Without its last words this would be half a question, or the one before it.
      this.withLastWords = setTimeout(() => {
        if (this.guess) this.detector?.handleThemFinal(this.guess.text, false);
        this.answerNow();
      }, LAST_WORDS_MS);
      this.speech?.finish();
    } else this.answerNow();
  }
  private answerNow() {
    this.cancelLastWords();
    if (!this.id || this.locked) return;
    this.manual = true;
    this.detector?.forceFire();
    this.manual = false;
  }
  private cancelLastWords() {
    clearTimeout(this.withLastWords);
    this.withLastWords = undefined;
    this.guess = null;
  }
  /** The screenshots of one problem, in the order they were taken. */
  code(images: string[]) {
    this.requireSession();
    if (images.length === 0) throw new Error('There is nothing on screen to read.');
    this.setPaused(true);
    this.enqueue({ kind: 'code', question: LABELS.code, images });
  }
  explain(images: string[]) {
    this.requireSession();
    if (images.length === 0) throw new Error('There is nothing on screen to read.');
    this.setPaused(true);
    this.enqueue({ kind: 'explain', question: LABELS.explain, images });
  }
  pseudocode() {
    this.requireSession();
    if (this.solutions.length === 0)
      throw new Error('Solve a problem with Code first, then ask for its pseudocode.');
    this.setPaused(true);
    this.enqueue({ kind: 'pseudocode', question: LABELS.pseudocode });
  }
  private requireSession() {
    if (!this.id) throw new Error('Start a session first.');
    if (this.locked) throw new Error('The answer is locked. Unlock it first.');
  }
  setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) {
      this.queue = [];
      this.dropEarly('paused');
    }
    this.emit({ type: 'auto', paused });
  }
  /** Keeps the answer on screen: nothing new is written until it is unlocked. */
  setLocked(locked: boolean) {
    this.locked = locked;
    if (locked) this.queue = [];
  }
  clear() {
    this.current?.abort.abort();
    this.endChecks();
    this.cancelLastWords();
    this.detector?.reset();
    this.queue = [];
    this.locked = false;
    this.forget();
    this.paints.clear();
    this.notes.append('New topic', 'Answer context cleared.');
  }
  private forget() {
    this.dropEarly('cleared');
    this.turns = [];
    this.solutions = [];
    this.asked = [];
    this.coding = false;
    this.heard = [];
    this.lastQuestion = '';
    this.waiting = false;
  }
  painted(id: string) {
    const start = this.paints.get(id);
    if (start === undefined) return;
    this.paints.delete(id);
    const now = performance.now(),
      ms = Math.round(now - start.dispatchedAt);
    this.diagnostic('question-first-paint', {
      id,
      ms,
      queueMs: Math.round(start.dispatchedAt - start.queuedAt),
      sourceEndToPaintMs:
        start.sourceEndAt === undefined ? null : Math.round(now - start.sourceEndAt),
      paintedAt: now,
    });
    this.emit({ type: 'latency', id, ms });
  }

  // --- Answering ------------------------------------------------------------------------

  /**
   * The question looks finished but the settle window is still open. The wait is what stops an
   * answer to half a question, so it stays; but the model need not sit idle through it. If the
   * speaker carries on, this is thrown away and has cost one request.
   */
  private startEarly(question: string) {
    const { early } = this.provider();
    if (!early || this.paused || this.locked || this.draining) return;
    if (this.running && !this.replying) return;
    if (question.length > 4000 || notForMe(question)) return;
    // Nobody waits for a reply to a remark, and people nearly always go on after one.
    if (early === 'questions' ? !asksOutright(question) : asksNothing(question)) return;
    this.dropEarly('replaced');
    const run = this.start({ kind: 'answer', question, queuedAt: performance.now() }, false);
    this.early = run;
    // Nobody is waiting on an early answer that is dropped; its failure must not go unhandled.
    run.done.catch(() => {});
    this.earlyTimer = setTimeout(() => this.dropEarly('never asked for'), EARLY_KEEP_MS);
  }
  private dropEarly(reason: string) {
    clearTimeout(this.earlyTimer);
    const run = this.early;
    if (!run) return;
    this.early = null;
    run.abort.abort();
    this.diagnostic('early-dropped', { reason });
  }
  /** Takes over the answer already being written for this question, if there is one. */
  private takeEarly(job: Job): Run | null {
    const run = this.early;
    if (!run) return null;
    if (job.kind !== 'answer' || run.job.question !== job.question || run.abort.signal.aborted) {
      this.dropEarly('a different question was asked');
      return null;
    }
    clearTimeout(this.earlyTimer);
    this.early = null;
    this.diagnostic('early-used', {
      headStartMs: Math.round(performance.now() - run.job.queuedAt),
    });
    run.job = job;
    return run;
  }

  /** Only a reply to a remark is being written, out of sight. */
  private get replying() {
    return !!this.current?.job.told && !this.current.live;
  }

  private enqueue(request: Omit<Job, 'queuedAt'>) {
    if (this.draining) throw new Error('The admitted interview is ending.');
    if (request.question.length > 4000) {
      this.dropEarly('too long');
      this.emit({
        type: 'error',
        message: 'This turn is too long. Type the part you want answered.',
      });
      return;
    }
    if (this.queue.length >= 8) {
      this.emit({
        type: 'error',
        message: 'Too many pending questions. Clear the topic or wait for answers.',
      });
      return;
    }
    if (request.kind === 'answer') {
      this.lastQuestion = request.question;
      this.waiting = false;
    } else this.coding = true;
    // What they said before is over once they say something else.
    this.queue = this.queue.filter((job) => !job.told);
    if (request.told) this.keep(request.told);
    else {
      if (request.kind === 'answer')
        this.asked = [...this.asked, request.question].slice(-ASKED_BEFORE);
      if (this.replying) this.current?.abort.abort();
    }
    this.queue.push({ ...request, queuedAt: performance.now() });
    this.pump();
  }
  private pump() {
    if (this.running || !this.id || !this.queue.length) return;
    this.running = this.drain().finally(() => {
      this.running = null;
      this.pump();
    });
  }
  private async drain() {
    while (this.id && this.queue.length) {
      const job = this.queue.shift();
      if (!job) return;
      if (job.told) await this.beside(this.start(job, false));
      else await this.show(this.takeEarly(job) ?? this.start(job, true));
    }
  }

  /** Starts writing an answer. While it is not live its output is kept, not shown. */
  private start(job: Job, live: boolean): Run {
    const run: Run = {
      id: randomUUID(),
      job,
      abort: new AbortController(),
      live,
      backlog: [],
      answer: '',
      problem: '',
      kept: null,
      written: Promise.resolve(),
      done: Promise.resolve(),
    };
    const written = new Promise<void>((resolve) => (run.done = this.write(run, resolve)));
    run.written = Promise.race([written, run.done]);
    // An answer started early may fail before anybody waits for it; it is reported when it is asked for.
    run.written.catch(() => {});
    return run;
  }

  private async write(run: Run, onWritten: () => void) {
    const { job, abort } = run;
    const profile = this.profile;
    if (!profile) return;
    // Read off now: an answer that finishes meanwhile must not change what this one was given.
    const alsoSent = job.kind === 'answer' ? profile.resume.length : 0;
    const aboutCode = job.kind !== 'answer' || asksAboutCode(job.question);
    const memory = job.told ? this.lastAnswer() : this.memory(alsoSent, aboutCode);
    const transcript = this.heard
      .map((line) => `Them: ${line}`)
      .join('\n')
      .slice(-TRANSCRIPT_CHARS);
    // Let the caller announce the answer before its first words arrive.
    await Promise.resolve();
    const signal = AbortSignal.any([this.abort.signal, abort.signal]);
    signal.throwIfAborted();
    const provider = this.provider();
    const emit = (action: () => void) => {
      if (signal.aborted) return;
      if (run.live) action();
      else run.backlog.push(action);
    };
    const hooks: StreamHooks = {
      signal,
      onDelta: (text) => {
        if (signal.aborted) return;
        if (run.answer.length + text.length > MAX_ANSWER_CHARS)
          throw new Error('Answer too large.');
        run.answer += text;
        emit(() => this.emit({ type: 'answer-delta', id: run.id, text }));
        if (job.told && !isOneLine(run.answer)) run.grown?.();
      },
      onRestart: () => {
        run.answer = '';
        emit(() => this.emit({ type: 'answer-restart', id: run.id }));
      },
      onServed: (served) => emit(() => this.emit({ type: 'served', id: run.id, ...served })),
      onStage: (stage) => emit(() => this.emit({ type: 'answer-stage', id: run.id, stage })),
      onWritten,
      onFixed: (text) => {
        if (signal.aborted) return;
        run.answer = text;
        if (run.kept) run.kept.text = this.toKeep(run);
        emit(() => this.emit({ type: 'answer-fixed', id: run.id, text }));
      },
    };
    switch (job.kind) {
      case 'answer':
        return provider.answer({
          profile,
          question: job.wanted ? `${job.question} What do you think of that?` : job.question,
          memory,
          transcript,
          ...this.style(),
          ...hooks,
        });
      case 'code':
        return provider.code({
          images: job.images ?? [],
          memory,
          transcript,
          onProblem: (problem) => {
            run.problem = problem;
            if (run.kept) run.kept.text = this.toKeep(run);
          },
          ...hooks,
        });
      case 'explain':
        return provider.explain({ images: job.images ?? [], memory, transcript, ...hooks });
      case 'summary':
        return;
      case 'pseudocode':
        // Only the newest solution: it is what gets converted, and it must survive any cutting down.
        return provider.pseudocode({
          memory: sessionMemoryText(
            this.solutions.slice(-1).map((solution) => solution.text),
            [],
          ),
          ...hooks,
        });
    }
  }

  /**
   * They asked for nothing. The answer on screen stays there and goes on being checked; the reply is
   * kept out of sight until it is whole, and then stands under it as one line. If it turns out to be
   * more than that, something was asked after all: then it takes the screen like any other answer.
   */
  private async beside(run: Run) {
    const { id, job, abort } = run;
    this.current = run;
    const cancelled = () => abort.signal.aborted || this.abort.signal.aborted;
    const grown = new Promise<boolean>((resolve) => {
      run.grown = () => resolve(true);
    });
    try {
      if (await Promise.race([grown, run.written.then(() => false)])) {
        this.turns = this.turns.filter((turn) => turn !== job.told);
        this.asked = [...this.asked, job.question].slice(-ASKED_BEFORE);
        this.diagnostic('told-has-grown', { id });
        return await this.show(run);
      }
      if (cancelled() || !run.answer.trim()) return;
      this.remember(run);
      this.checking.set(run, 'complete');
      this.emit({ type: 'beside', id, question: job.question, text: run.answer });
    } catch (error) {
      if (!cancelled()) this.failed(error);
    } finally {
      const settled = () => this.settle(run);
      run.done.then(settled, settled);
      if (this.current === run) this.current = null;
    }
  }
  private failed(error: unknown) {
    this.emit({
      type: 'error',
      message: error instanceof Error ? error.message : 'Answer failed.',
    });
  }

  /** Puts an answer on screen and sees it through until it is written. */
  private async show(run: Run) {
    const { id, job, abort } = run;
    this.current = run;
    // The answer before has been said by now; only a solution is still worth putting right.
    this.endChecks((earlier) => earlier.job.kind !== 'code');
    const dispatchedAt = performance.now();
    this.diagnostic('answer-dispatch', {
      id,
      kind: job.kind,
      queueMs: Math.round(dispatchedAt - job.queuedAt),
      sourceEndAt: job.sourceEndAt,
      dispatchedAt,
    });
    this.paints.set(id, { dispatchedAt, queuedAt: job.queuedAt, sourceEndAt: job.sourceEndAt });
    this.emit({ type: 'answer-start', id, question: job.question, kind: job.kind });
    this.notes.append(`Question ${id}`, job.question);
    // What was written while it was out of sight, then everything as it arrives.
    run.live = true;
    for (const action of run.backlog.splice(0)) action();
    let status: 'complete' | 'partial' | 'cancelled' = 'complete';
    const cancelled = () => abort.signal.aborted || this.abort.signal.aborted;
    try {
      await run.written;
      if (cancelled()) status = 'cancelled';
      else this.remember(run);
    } catch (error) {
      status = cancelled() ? 'cancelled' : 'partial';
      if (!cancelled()) this.failed(error);
    } finally {
      this.checking.set(run, status);
      const settled = () => this.settle(run);
      run.done.then(settled, settled);
      this.emit({ type: 'answer-end', id, status });
      if (!run.answer) this.paints.delete(id);
      while (this.paints.size > 16) this.paints.delete(this.paints.keys().next().value!);
      if (this.current === run) this.current = null;
    }
  }

  /** Nothing in this answer changes any more: it goes into the notes. */
  private settle(run: Run) {
    const status = this.checking.get(run);
    if (status === undefined) return;
    this.checking.delete(run);
    const text = run.job.kind === 'answer' ? withoutKeys(run.answer) : run.answer;
    const what = run.live ? 'Answer' : 'Reply';
    this.notes.append(`${what} ${run.id} (${status})`, text || '(No answer text)');
  }
  /** Gives up checks that are still running; their answers stay as they are. */
  private endChecks(which: (run: Run) => boolean = () => true) {
    for (const run of [...this.checking.keys()].filter(which)) {
      run.abort.abort();
      this.settle(run);
    }
  }

  /** The session so far, cut down when the key's allowance would not otherwise leave room. */
  private memory(alsoSentChars: number, aboutCode: boolean): string {
    const solutions = this.solutions.map((solution) => solution.text);
    const turns = this.turns.map(({ text, ...turn }) => ({ ...turn, answer: text }));
    const whole = sessionMemoryText(solutions, turns);
    const room = this.provider().memoryChars(alsoSentChars);
    if (room === undefined || whole.length <= room) return whole;
    return sessionMemoryText(solutions, turns, room, aboutCode);
  }
  /** All that one line about a remark needs to know besides what was just heard. */
  private lastAnswer(): string {
    const last = this.turns.findLast((turn) => !turn.told);
    return last ? sessionMemoryText([], [{ question: last.question, answer: last.text }]) : '';
  }
  /** What later questions are told of an answer. */
  private toKeep({ job, answer, problem }: Run): string {
    if (job.kind !== 'code') return withoutKeys(answer).trim();
    const text = answer.replace(CORRECTED_NOTE, '').trim();
    const solution = problem ? `PROBLEM ON SCREEN:\n${problem}\n\nSOLUTION GIVEN:\n${text}` : text;
    return solution.slice(0, MAX_SOLUTION_CHARS);
  }
  private keep(turn: Turn) {
    this.turns.push(turn);
    if (this.turns.length > MAX_TURNS) this.turns.shift();
  }
  private remember(run: Run) {
    const { job } = run;
    if (!run.answer.trim() || job.kind === 'pseudocode') return;
    if (job.told && !run.live) {
      job.told.text = this.toKeep(run);
      return;
    }
    const kept = { question: job.question, text: this.toKeep(run) };
    run.kept = kept;
    if (job.kind !== 'code') return this.keep(kept);
    this.solutions.push(kept);
    const total = () => this.solutions.reduce((sum, item) => sum + item.text.length, 0);
    while (
      this.solutions.length > MAX_SOLUTIONS ||
      (this.solutions.length > 1 && total() > MAX_SOLUTIONS_CHARS)
    )
      this.solutions.shift();
  }

  /**
   * One answer without listening to anything, so a new user sees what they will get. It is not part
   * of any interview: nothing is remembered and no notes are written.
   */
  async practice(profile: Profile, question: string) {
    await this.alone(question, 'answer', (hooks) =>
      this.provider().answer({
        profile,
        question,
        memory: '',
        transcript: `Them: ${question}`,
        ...this.style(),
        ...hooks,
      }),
    );
  }

  /**
   * Reviews a meeting that has ended, from what was said in it. Resolves to the review, which the
   * caller saves beside the meeting's notes.
   */
  summarize(record: string, profile: Profile | null) {
    return this.alone('Summary of the last meeting', 'summary', (hooks) =>
      this.provider().summary({ record, role: profile?.role, company: profile?.company, ...hooks }),
    );
  }

  /** Writes one reply on screen outside any interview. Resolves to what it wrote. */
  private async alone(
    question: string,
    kind: AnswerKind,
    write: (hooks: StreamHooks) => Promise<unknown>,
  ): Promise<string> {
    if (this.id || this.stopping || this.practising) throw new Error('Stop the interview first.');
    const abort = new AbortController();
    this.practising = abort;
    const id = randomUUID();
    let status: 'complete' | 'partial' | 'cancelled' = 'complete';
    let written = '';
    let ended = false;
    const end = () => {
      if (!ended) this.emit({ type: 'answer-end', id, status });
      ended = true;
    };
    this.emit({ type: 'answer-start', id, question, kind });
    try {
      await write({
        signal: abort.signal,
        onDelta: (text) => {
          if (abort.signal.aborted) return;
          if (written.length + text.length > MAX_ANSWER_CHARS) throw new Error('Answer too large.');
          written += text;
          this.emit({ type: 'answer-delta', id, text });
        },
        onRestart: () => {
          if (abort.signal.aborted) return;
          written = '';
          this.emit({ type: 'answer-restart', id });
        },
        onServed: (served) => this.emit({ type: 'served', id, ...served }),
        onStage: (stage) => {
          if (!abort.signal.aborted) this.emit({ type: 'answer-stage', id, stage });
        },
        onWritten: end,
        onFixed: (text) => {
          if (abort.signal.aborted) return;
          written = text;
          this.emit({ type: 'answer-fixed', id, text });
        },
      });
      if (abort.signal.aborted) status = 'cancelled';
    } catch (error) {
      status = abort.signal.aborted ? 'cancelled' : 'partial';
      if (!abort.signal.aborted) throw error;
    } finally {
      this.practising = null;
      end();
    }
    return written;
  }

  // --- Ending ---------------------------------------------------------------------------

  stop() {
    if (this.stopping) return this.stopping;
    this.practising?.abort();
    this.generation++;
    this.id = null;
    this.abort.abort();
    this.endChecks();
    this.dropEarly('stopped');
    this.cancelLastWords();
    this.speech?.stop();
    this.speech = null;
    this.detector?.reset();
    this.detector = null;
    clearInterval(this.watchdog);
    this.queue = [];
    this.stopping = (async () => {
      await this.running;
      // The answer that was being written has been closed by now, or is closed here.
      this.endChecks();
      await this.notes.flush();
      this.forget();
      this.paints.clear();
      this.emit({ type: 'stopped' });
    })().finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }
  async finishCurrent() {
    if (this.draining) return;
    this.draining = true;
    this.paused = true;
    this.queue = [];
    this.cancelLastWords();
    this.speech?.stop();
    this.detector?.reset();
    clearInterval(this.watchdog);
    this.emit({ type: 'capture-ended' });
    await this.running;
    await this.stop();
  }
}
