import { randomUUID } from 'node:crypto';
import {
  ANSWERS_HEADER,
  ANSWERS_VERSION,
  answerWriter,
  IN_FLIGHT,
  InterruptedError,
  MANAGED_MEMORY_CHARS,
  MANAGED_MEMORY_LIMIT,
  MANAGED_RECORD_LIMIT,
  planAnswer,
  readManagedStream,
  TextWriter,
  type AdmissionPurpose,
  type ManagedAccount,
  type ManagedAdmission,
  type TurnCompleteResponse,
  type CheckoutRequest,
  type CheckoutResult,
  type OrderSummary,
  type AnswerStage,
} from '@aced/core';
import type {
  AnswerRequest,
  InterviewProvider,
  ScreenRequest,
  StreamHooks,
  SummaryRequest,
} from '@aced/core/ai';
import { keptOpen } from './connection';
import { ManagedAuth } from './managed-auth';
type Credential = { key: string; scheme: 'Bearer'; websocket?: string };
interface SpeechGrant {
  token: string;
  expiresIn?: number;
  websocket?: string;
  /** Which of the service's accounts it is for. An older server does not say. */
  account?: string;
}
type OlderText = (onDelta: (text: string) => void) => ReturnType<typeof answerWriter>;
const CLOSING_RETRIES = 4;
const CLOSING_WAIT_MS = 250;
/** The longest an answer, and a solution to what is on screen, may take with the check after it. */
const ANSWER_LIMIT_MS = 60_000;
const SCREEN_LIMIT_MS = 170_000;
/** The service gives a sign of life every few seconds; one from before that says nothing until it answers. */
const SILENCE_MS = 15_000;
const OLDER_SILENCE_MS = 35_000;
/** Waits between heartbeat retries after a network failure; the last repeats. */
const HEARTBEAT_RETRY_MS = [2000, 5000, 10000, 15000];
/** Waits before an answer is asked for again when the network failed before its first word. */
const ANSWER_RETRY_MS = [300, 700, 1500, 3000, 5000];
/** A pass for the hearing is used again until so long before it ends. */
const PASS_MARGIN_MS = 15_000;
/** So long the service's account that turned us away is asked last. */
const TURNED_AWAY_MS = 600_000;
/** Retries stop while this much of the server lease is left, so the stop still settles cleanly. */
const LEASE_MARGIN_MS = 15000;
/** Start waits for the answering part no longer than this. */
const PREFLIGHT_LIMIT_MS = 15_000;
/** The server answered and refused: the session or sign-in is over, so retrying cannot help. */
const FINAL_STATUSES = new Set([401, 403, 404, 409, 410]);
class ManagedHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
/**
 * Node's own words for a missing connection ("fetch failed", "aborted due to timeout") say nothing
 * to a user, nor does what a hotel's login page is when it is read as an answer.
 */
function inWords(error: unknown): unknown {
  const none =
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    (error as Error | undefined)?.name === 'TimeoutError';
  return none
    ? new Error('No connection to ACED. Check your internet and try again.', { cause: error })
    : error;
}
const bounded = (memory: string) => memory.slice(0, MANAGED_MEMORY_LIMIT);
/** Waits, or gives up as soon as nobody wants to know any more. */
async function pause(ms: number, signal: AbortSignal) {
  await new Promise<void>((resolve) => {
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', over);
      resolve();
    };
    const timer = setTimeout(over, ms);
    signal.addEventListener('abort', over);
  });
  signal.throwIfAborted();
}

export class ManagedClient implements InterviewProvider {
  /** The service says whether its model costs little enough to begin an answer that may be dropped. */
  early: false | 'questions' = false;
  account: ManagedAccount | null = null;
  admission: ManagedAdmission | null = null;
  /** The interview that is running is one of the free trial. */
  get trial() {
    return this.admission?.trial === true;
  }
  private heartbeatTimer?: ReturnType<typeof setTimeout>;
  private clock?: ReturnType<typeof setInterval>;
  private sequence = 0;
  private deadline = 0;
  private leaseDeadline = 0;
  private warnings = new Set<number>();
  private abort = new AbortController();
  /** The answer asked for last, until all of it is here: the next one may take its place. */
  private asked?: string;
  /** A session that could not be ended because there was no connection. */
  private unsettled: { sessionId: string; lease: string } | null = null;
  /** A session that was asked for without an answer coming back: it may have been opened. */
  private opening?: { requestId: string; purpose?: AdmissionPurpose };
  /** The latest pass for the hearing, and which of the service's accounts it is for. */
  private pass: { until: number; credential: Credential; account?: string } | null = null;
  private passReplaced = false;
  /** The account that turned us away, which another start would only find out again. */
  private turnedAway?: { by: string; until: number };
  constructor(
    readonly auth: ManagedAuth,
    private notify: (message: string) => void,
    private expired: () => void,
  ) {}
  async request(name: string, body: unknown, signal?: AbortSignal) {
    return fetch(`${this.auth.config.base}/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${await this.auth.token()}`,
        [ANSWERS_HEADER]: ANSWERS_VERSION,
      },
      body: JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(10000),
      ...keptOpen(),
    });
  }
  private async json<T>(name: string, body: unknown, timeoutMs = 10000): Promise<T> {
    try {
      const response = await this.request(name, body, AbortSignal.timeout(timeoutMs));
      const data = (await response.json()) as T & { error?: string };
      if (!response.ok)
        throw new ManagedHttpError(data.error ?? 'Managed service unavailable.', response.status);
      return data;
    } catch (error) {
      throw inWords(error);
    }
  }
  async refreshAccount() {
    const identity = this.auth.identity();
    const account = await this.json<ManagedAccount>('account', {});
    if (
      identity &&
      this.auth.identity()?.uid === identity.uid &&
      (this.account?.uid !== identity.uid ||
        (account.billingRevision ?? 0) >= (this.account.billingRevision ?? 0))
    )
      this.account = account;
  }
  checkout({ plan: planId, provider, request: requestId, currency, renew }: CheckoutRequest) {
    const body = {
      planId,
      provider,
      requestId,
      ...(renew ? { renew } : {}),
      ...(currency === 'USD' ? { currency } : {}),
    };
    return this.json<CheckoutResult>('createCheckout', body, 30000);
  }
  cancelRenewal(plan: string, nextAt: number) {
    return this.json<{ cancelled: boolean }>('cancelRenewal', { plan, nextAt }, 30000);
  }
  orders() {
    return this.json<OrderSummary[]>('orders', {});
  }
  async preflight(signal: AbortSignal) {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(PREFLIGHT_LIMIT_MS)]);
    const response = await this.request('preflight', {}, limit).catch((error: unknown) => {
      throw inWords(error);
    });
    const { error, early } = (await response.json().catch(() => ({}))) as {
      error?: string;
      early?: boolean;
    };
    if (!response.ok)
      throw new Error(error ?? 'ACED cannot answer questions right now. Try again in a while.');
    this.early = early ? 'questions' : false;
  }
  /**
   * Nothing of the service runs while nobody asks anything, and each part of it takes two seconds to
   * start. So all that an interview needs is started at once. Whether that worked does not matter here.
   */
  wake() {
    for (const name of ['preflight', 'sttGrant', 'answer', 'classify'])
      this.request(name, { wake: true })
        .then((response) => response.body?.cancel())
        .catch(() => {});
  }
  /**
   * Asks for a session. If no answer came the last time, it may be open all the same and would be in
   * the way until it ends by itself: asked for under the same name, it is found again.
   */
  private async admit(
    purpose?: AdmissionPurpose,
  ): Promise<{ admission: ManagedAdmission; found: boolean }> {
    const before = this.opening?.purpose === purpose ? this.opening : undefined;
    const requestId = before?.requestId ?? randomUUID();
    this.opening = { requestId, purpose };
    try {
      const admission = await this.json<ManagedAdmission>('beginSession', {
        requestId,
        ...(purpose ? { purpose } : {}),
      });
      this.opening = undefined;
      return { admission, found: before !== undefined };
    } catch (error) {
      if (!(error instanceof ManagedHttpError)) throw error;
      this.opening = undefined;
      // It had been opened and is over by now.
      if (before && error.status === 409) return this.admit(purpose);
      throw error;
    }
  }
  async begin(purpose?: AdmissionPurpose) {
    if (this.admission) throw new Error('Managed session already active.');
    this.abort = new AbortController();
    this.asked = undefined;
    this.pass = null;
    this.passReplaced = false;
    this.wake();
    if (this.unsettled) {
      // Only the server knows whether it is over by now. If it is not, it says so below.
      await this.json('endSession', this.unsettled).catch(() => {});
      this.unsettled = null;
    }
    const requestedAt = performance.now();
    const { admission, found } = await this.admit(purpose);
    this.admission = admission;
    this.deadline = requestedAt + (this.admission.maxEnd - this.admission.serverTime) * 1000;
    this.leaseDeadline =
      requestedAt + (this.admission.leaseExpiry - this.admission.serverTime) * 1000;
    this.sequence = 0;
    this.warnings.clear();
    // One that was opened a while ago has little of its time left.
    this.scheduleHeartbeat(found ? 0 : undefined);
    this.clock = setInterval(() => {
      const seconds = Math.ceil((this.deadline - performance.now()) / 1000);
      if (seconds <= 0) return this.timeIsUp();
      const due = [300, 60].filter((at) => seconds <= at && !this.warnings.has(at));
      if (!due.length) return;
      for (const at of due) this.warnings.add(at);
      const minutes = Math.ceil(seconds / 60);
      this.notify(
        `${minutes} minute${minutes === 1 ? '' : 's'} left${this.trial ? ' in your free trial. Then ACED stops.' : ': one interview is up to an hour long.'}`,
      );
    }, 1000);
  }
  private timeIsUp() {
    this.clearTimers();
    this.notify(
      `${this.trial ? 'Your free trial is used up' : 'The hour is over'}. Finishing the current answer, then stopping.`,
    );
    this.expired();
  }
  private lease() {
    if (!this.admission) throw new Error('Start a Managed interview first.');
    return { sessionId: this.admission.sessionId, lease: this.admission.lease };
  }
  /** Renews the lease every 30 s. A network failure is retried while the server lease still has
   * time left, so a short drop does not end (and, with a pack, use up) the interview. */
  private scheduleHeartbeat(delay = 30000, failures = 0) {
    this.heartbeatTimer = setTimeout(() => {
      const admitted = this.admission;
      if (!admitted) return;
      const sentAt = performance.now();
      void this.json<ManagedAdmission>('heartbeat', { ...this.lease(), sequence: ++this.sequence })
        .then((result) => {
          if (this.admission !== admitted) return;
          this.admission = result;
          this.leaseDeadline = sentAt + (result.leaseExpiry - result.serverTime) * 1000;
          if (failures) this.notify('Reconnected to ACED.');
          this.scheduleHeartbeat();
        })
        .catch((error: unknown) => {
          if (this.admission !== admitted) return;
          const wait = HEARTBEAT_RETRY_MS[Math.min(failures, HEARTBEAT_RETRY_MS.length - 1)]!;
          const refused = error instanceof ManagedHttpError && FINAL_STATUSES.has(error.status);
          // The server counts whole seconds, so for it the time can be up a moment earlier.
          if (refused && performance.now() >= this.deadline - 2000) return this.timeIsUp();
          if (!refused && performance.now() + wait <= this.leaseDeadline - LEASE_MARGIN_MS) {
            if (!failures)
              this.notify(
                'Connection to ACED interrupted. Reconnecting; your interview continues.',
              );
            this.scheduleHeartbeat(wait, failures + 1);
            return;
          }
          this.clearTimers();
          this.notify(
            'Connection to ACED lost. Finishing the current answer and stopping; your text and notes are kept.',
          );
          this.expired();
        });
    }, delay);
  }
  /**
   * A pass for the hearing. Only a few are given out in a minute, so one that is still good is used
   * again when the connection has to be made anew. One that was refused is replaced, by one of the
   * other account if there is any. Refused again, it is kept until it ends: there is no third.
   */
  async credential(refused = false): Promise<Credential> {
    const { pass } = this;
    const askedAt = performance.now();
    if (refused && pass?.account)
      this.turnedAway = { by: pass.account, until: askedAt + TURNED_AWAY_MS };
    const good = pass !== null && askedAt < pass.until;
    if (good && (!refused || this.passReplaced)) return pass.credential;
    const { by, until = 0 } = this.turnedAway ?? {};
    const result = await this.json<SpeechGrant>('sttGrant', {
      ...this.lease(),
      requestId: randomUUID(),
      ...(askedAt < until ? { refused: by } : {}),
    });
    this.passReplaced = good;
    const credential: Credential = {
      key: result.token,
      scheme: 'Bearer',
      ...(this.auth.config.emulator && result.websocket === 'ws://127.0.0.1:8787/listen'
        ? { websocket: result.websocket }
        : {}),
    };
    this.pass = {
      until: askedAt + (result.expiresIn ?? 0) * 1000 - PASS_MARGIN_MS,
      credential,
      account: result.account,
    };
    return credential;
  }
  async classify(text: string, signal: AbortSignal): Promise<TurnCompleteResponse> {
    let result: TurnCompleteResponse = { complete: true, source: 'error' };
    try {
      const response = await this.request(
        'classify',
        { ...this.lease(), requestId: randomUUID(), text },
        AbortSignal.any([signal, this.abort.signal, AbortSignal.timeout(600)]),
      );
      await readManagedStream(response, (data) => {
        if (typeof data.complete === 'boolean')
          result = { complete: data.complete, source: data.source === 'ai' ? 'ai' : 'parse' };
      });
    } catch {
      /* Tuned gate remains fail-open and has its own 600ms budget. */
    }
    return result;
  }
  memoryChars() {
    return MANAGED_MEMORY_CHARS;
  }
  async answer(request: AnswerRequest) {
    const plan = planAnswer(request);
    if (plan.kind === 'fixed') {
      request.onDelta(plan.text);
      return;
    }
    const { profile, question, transcript, length, words } = request;
    const memory = bounded(request.memory);
    await this.generate(
      { task: 'answer', profile, question, memory, transcript, length, words },
      request,
      // It makes the same plan from the same input, but leaves the opening line and the filter to us.
      (onDelta) => answerWriter(plan, onDelta),
    );
  }
  async code(request: ScreenRequest) {
    const { images, transcript } = request;
    const memory = bounded(request.memory);
    await this.generate({ task: 'code', images, memory, transcript }, request);
  }
  async explain(request: ScreenRequest) {
    const { images, transcript } = request;
    const memory = bounded(request.memory);
    await this.generate({ task: 'explain', images, memory, transcript }, request);
  }
  async pseudocode(request: StreamHooks & { memory: string }) {
    const memory = bounded(request.memory);
    await this.generate({ task: 'pseudocode', memory }, request);
  }
  async summary({ record, role, company, ...hooks }: SummaryRequest) {
    await this.generate(
      { task: 'summary', record: record.slice(-MANAGED_RECORD_LIMIT), role, company },
      hooks,
    );
  }
  /** One answer from the service, asked for again while there is no connection and nothing of it. */
  private async generate(
    task: Record<string, unknown>,
    hooks: StreamHooks & Pick<ScreenRequest, 'onProblem'>,
    older?: OlderText,
  ) {
    const limit = AbortSignal.any([
      hooks.signal,
      this.abort.signal,
      AbortSignal.timeout('images' in task ? SCREEN_LIMIT_MS : ANSWER_LIMIT_MS),
    ]);
    let begun = false;
    const watched = {
      ...hooks,
      onDelta: (text: string) => {
        begun = true;
        hooks.onDelta(text);
      },
      onRestart: () => {
        begun = false;
        hooks.onRestart();
      },
    };
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.generateOnce(task, watched, limit, older);
      } catch (error) {
        // What `fetch` throws without a connection is a TypeError with nothing in it for the user.
        const broken = error instanceof TypeError || error instanceof InterruptedError;
        if (!broken || limit.aborted) throw error;
        const wait = ANSWER_RETRY_MS[attempt];
        if (begun || wait === undefined) throw new InterruptedError();
        await pause(wait, limit);
      }
    }
  }
  /**
   * `older` finishes the text of a service from before the answers header, which sends what the
   * model wrote as it is.
   */
  private async generateOnce(
    task: Record<string, unknown>,
    hooks: StreamHooks & Pick<ScreenRequest, 'onProblem'>,
    limit: AbortSignal,
    older?: OlderText,
  ) {
    const { signal, onDelta } = hooks;
    let response: Response;
    let requestId: string;
    for (let attempt = 0; ; attempt++) {
      requestId = randomUUID();
      // One that was given up is still being written until the service notices.
      const replaces = this.asked;
      this.asked = requestId;
      response = await this.request(
        'answer',
        { ...this.lease(), requestId, ...(replaces ? { replaces } : {}), ...task },
        limit,
      );
      // A cancelled answer takes a moment to close. Nothing was generated, so asking again is free.
      if (response.status !== 429 || attempt >= CLOSING_RETRIES) break;
      const refusal = (await response
        .clone()
        .json()
        .catch(() => ({}))) as { error?: string };
      if (refusal.error !== IN_FLIGHT) break;
      await response.body?.cancel().catch(() => {});
      await pause(CLOSING_WAIT_MS, limit);
    }
    const whole = response.headers.get(ANSWERS_HEADER) === ANSWERS_VERSION;
    const filter = whole ? undefined : older?.(onDelta);
    const kind = older ? 'answer' : task.task === 'code' ? 'code' : 'spoken';
    const writer = new TextWriter(filter?.push ?? onDelta, whole ? 'raw' : kind);
    let written = false;
    try {
      if (response.ok) filter?.begin();
      await readManagedStream(
        response,
        (data, event) => {
          const text = typeof data.text === 'string' ? data.text : '';
          if (event === 'text') writer.push(text);
          else if (event === 'restart') hooks.onRestart();
          else if (event === 'stage') hooks.onStage?.(data.stage as AnswerStage);
          else if (event === 'problem') hooks.onProblem?.(text);
          else if (event === 'fixed') hooks.onFixed?.(text);
          else if (event === 'written') {
            written = true;
            writer.end();
            hooks.onWritten?.();
          }
        },
        whole ? SILENCE_MS : OLDER_SILENCE_MS,
      );
      if (this.asked === requestId) this.asked = undefined;
    } catch (error) {
      // Only the check was cut short; the answer is here.
      if (!written) throw error;
    } finally {
      // What arrived before a break is kept on screen.
      if (!signal.aborted && !written) {
        writer.end();
        filter?.end();
      }
    }
  }
  private clearTimers() {
    clearTimeout(this.heartbeatTimer);
    clearInterval(this.clock);
  }
  async end() {
    this.clearTimers();
    this.abort.abort();
    const s = this.admission;
    this.admission = null;
    if (s) {
      const ended = { sessionId: s.sessionId, lease: s.lease };
      try {
        await this.json('endSession', ended);
      } catch {
        // The service ends it by itself, or the next start does.
        this.unsettled = ended;
      }
    }
  }
}
