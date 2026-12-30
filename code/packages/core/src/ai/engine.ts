import {
  answerWriter,
  CLAIM_CHECK_PROMPT,
  codePrompt,
  correctedAnswer,
  CORRECTED_NOTE,
  correctLines,
  dateNote,
  explainPrompt,
  FACT_CHECK_PROMPT,
  factCheckUser,
  LEAN_ANSWER_PROMPT,
  markUnsupported,
  memoryBudget,
  needsClaimCheck,
  needsFactCheck,
  numbered,
  planAnswer,
  pseudocodePrompt,
  READ_SCREEN_PROMPT,
  reviewPrompt,
  summaryPrompt,
  TURN_PROMPT,
  withoutKeys,
  type AnswerPlan,
  type PromptParts,
  type TurnCompleteResponse,
} from '../index';
import {
  ask,
  completeOnce,
  tokenAllowance,
  type AiAccount,
  type AskOptions,
  type ChatRequest,
  type Watch,
} from './client';
import { AiError, isCut } from './errors';
import type { ModelUse } from './prices';
import type {
  AnswerRequest,
  InterviewProvider,
  ScreenRequest,
  StreamHooks,
  SummaryRequest,
} from './provider';
import { cheapEyes, isStrong, thinksLong, type Effort } from './vendors';

type Diagnostic = (event: string, data: Record<string, unknown>) => void;

export interface EngineOptions {
  /** Run by the service for its users: no advice about keys, and no waiting for a limit to pass. */
  service?: boolean;
  /**
   * For installed apps up to 0.2.3. They add the opening line of an experience answer themselves and
   * cannot change what is on screen, so they get what the model writes, and no check after it.
   */
  plain?: boolean;
  /** Called for every request that was paid for. */
  onUse?: (use: ModelUse) => void;
}

/** Budget for the first words of a spoken answer, across the whole chain of keys and models. */
const ANSWER_TIMEOUT_MS = 20_000;
/** Budget for one step of Code mode: models think silently on hard problems. */
const CODE_TIMEOUT_MS = 60_000;
/** A second look at the code is skipped when the first attempt already took this long. */
const REVIEW_IF_UNDER_MS = 20_000;
/** Runs alongside the settle window, so it adds no wait, and fails OPEN when it runs out. */
const TURN_TIMEOUT_MS = 600;
/** Nothing waits for these two, but a correction that comes later than this helps nobody. */
const CLAIM_CHECK_TIMEOUT_MS = 5_000;
const FACT_CHECK_TIMEOUT_MS = 7_000;
/** How long a finished solution waits for the problem in words, which only the memory needs. */
const PROBLEM_WAIT_MS = 1_500;
/** The longest the screen is held with "an answer is coming" while a key's limit runs out. */
const LIMIT_WAIT_MAX_MS = 12_000;
/** How many pictures are read at a time: a small key cannot read them all at once. */
const READ_TOGETHER = 2;

const waitSeconds = (ms: number): string => {
  const s = Math.max(1, Math.ceil(ms / 1000));
  return s === 1 ? '1 second' : s < 90 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`;
};
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, ms);
    function done() {
      signal.removeEventListener('abort', stop);
      resolve();
    }
    function stop() {
      clearTimeout(timer);
      reject(new Error('Cancelled'));
    }
    signal.addEventListener('abort', stop);
  });
const atLimit = (error: unknown): error is AiError =>
  error instanceof AiError && error.kind === 'rate';

/** Companies fast enough to decide within the turn budget, best first. */
const QUICK_VENDORS = ['groq', 'cerebras'];
/** Whether this key can say in time if somebody has finished speaking. */
export const isQuick = (account: AiAccount): boolean => QUICK_VENDORS.includes(account.vendor.id);
/** After this many misses in a row the check is rested: it would only be spending tokens. */
const TURN_MAX_MISSES = 5;
const TURN_REST_MS = 300_000;

/** Questions that only make sense with what was said before them. */
const LEANS_ON_LAST = ['challenge', 'follow-up', 'repeat'];

/** Questions whose answer stands in the user's own notes or only has to be put well. */
const ONLY_WORDS: AskPlan['sort'][] = [
  'introduction',
  'closing',
  'personal',
  'repeat',
  'ask-them',
  'playful',
  'remark',
];
type AskPlan = Extract<AnswerPlan, { kind: 'ask' }>;

/** Which model wrote something: the one to ask again about it. */
interface Author {
  account: AiAccount;
  model: string;
}

/**
 * Writes answers with whichever AI keys it is given: the first one, with the others behind it. The
 * app runs it with the user's own keys and the service with its own.
 */
export class AiEngine implements InterviewProvider {
  readonly early = true;
  private turnMisses = 0;
  private turnRestUntil = 0;

  constructor(
    private accounts: () => AiAccount[],
    private diagnostic: Diagnostic,
    private options: EngineOptions = {},
  ) {}

  /** Each request is written down with the engine that asked: the service runs many side by side. */
  private get watch(): Watch {
    return {
      onUse: this.options.onUse,
      log: (message) => this.diagnostic('ai', { message }),
    };
  }

  async preflight(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.accounts().length === 0) throw new Error('Add an AI key in Keys first.');
    // Keys are proven when they are saved, and one that has since failed has a backup behind it.
    // A request here would only delay Start.
    this.turnMisses = 0;
    this.turnRestUntil = 0;
  }

  /** How much session memory the key that answers first can afford, if it has said. */
  memoryChars(alsoSentChars: number): number | undefined {
    const account = this.accounts()[0];
    const model = account?.models.answer[0];
    if (!account || !model) return undefined;
    return memoryBudget(tokenAllowance(account, model), alsoSentChars)?.chars;
  }

  /** The model that is asked first. */
  private get first(): string {
    return this.accounts()[0]?.models.answer[0] ?? '';
  }

  /** The fastest key for a small question: the turn check and the claim check. */
  private quickAccount() {
    const usable = this.accounts().filter((account) => account.models.fast.length > 0);
    return usable.find(isQuick) ?? usable[0];
  }

  /** Whether the buffered words are a finished question. Never logs them. */
  async classify(text: string, parent: AbortSignal): Promise<TurnCompleteResponse> {
    const account = this.quickAccount();
    const model = account?.models.fast[0];
    if (!account || !model || Date.now() < this.turnRestUntil)
      return { complete: true, source: 'error' };
    // Asked anyway, the others would nearly always be too late, and the service pays for each try.
    if (this.options.service && !isQuick(account)) return { complete: true, source: 'timeout' };
    const started = performance.now();
    const timeout = AbortSignal.timeout(TURN_TIMEOUT_MS);
    let result: TurnCompleteResponse = { complete: true, source: 'error' };
    try {
      const reply = await completeOnce(
        account,
        model,
        {
          system: TURN_PROMPT,
          user: text,
          // Some models think before answering and bill it here; a cap of a few tokens returns nothing.
          maxTokens: 900,
          temperature: 0,
          effort: account.vendor.id === 'groq' ? 'low' : 'none',
          kind: 'raw',
        },
        AbortSignal.any([parent, timeout]),
        this.watch,
      );
      this.turnMisses = 0;
      const first = reply.replace(/^[^a-z]+/i, '')[0]?.toLowerCase();
      result =
        first === 'n'
          ? { complete: false, source: 'ai' }
          : { complete: true, source: first === 'y' ? 'ai' : 'parse' };
    } catch {
      result = { complete: true, source: timeout.aborted ? 'timeout' : 'error' };
      if (!parent.aborted && ++this.turnMisses >= TURN_MAX_MISSES) {
        this.turnMisses = 0;
        this.turnRestUntil = Date.now() + TURN_REST_MS;
      }
    } finally {
      this.diagnostic('classifier', {
        source: result.source,
        complete: result.complete,
        ms: Math.round(performance.now() - started),
      });
    }
    return result;
  }

  async answer(request: AnswerRequest) {
    const { plain } = this.options;
    const plan = planAnswer(request);
    if (plan.kind === 'fixed') {
      request.onDelta(plan.text);
      return;
    }
    const writer = answerWriter(plan, request.onDelta);
    let written = '';
    if (!plain) writer.begin();
    if (plan.thinkHarder) request.onStage?.('thinking');
    let author: Author;
    try {
      author = await this.run('answer', request, {
        role: 'answer',
        hedge: true,
        timeoutMs: ANSWER_TIMEOUT_MS,
        onText: (text) => {
          written += text;
          if (plain) request.onDelta(text);
          else writer.push(text);
        },
        onRestart: () => {
          written = '';
          request.onRestart();
          if (!plain) writer.restart();
        },
        // Length is set by the PROMPT, not by this ceiling. The headroom is for models that think
        // first and bill it here: at 400 one returned nothing and at 900 another stopped mid-sentence.
        request: {
          system: plan.system,
          user: plan.user,
          maxTokens: 4_000,
          temperature: 0.25,
          effort: this.thinkingFor(plan),
          kind: 'answer',
        },
      });
    } catch (error) {
      // What there is of it is shown to its last word.
      if (isCut(error) && !plain) writer.end();
      if (!atLimit(error) || request.signal.aborted) throw error;
      // The key's limit is reached. A short answer now is worth more than a full one never.
      request.onRestart();
      await this.answerWithinLimit(request);
      return;
    }
    if (plain) return;
    writer.end();
    if (!plan.experience) await this.lookAgain(plan, request, written, author);
  }

  /** The least thinking that gets a question right: the first line is waited for. */
  private thinkingFor({ thinkHarder, experience, sort }: AskPlan): Effort {
    // The strongest models get a sum right without being told to think longer.
    if (thinkHarder) return isStrong(this.first) ? 'low' : 'medium';
    // Qwen answers well without any, and is slow to begin with it.
    return thinksLong(this.first) && !experience && ONLY_WORDS.includes(sort) ? 'none' : 'low';
  }

  /**
   * What is done when every key has refused the full request for its limit. A free key allows a few
   * thousand tokens a minute, and a full request (instructions, memory, resume, advert) is most of
   * that. First the question is asked again with almost nothing around it, which often still fits.
   * If that is refused too and the wait is short, the user is told how long, and it is asked once
   * more when the wait is over.
   */
  private async answerWithinLimit(request: AnswerRequest) {
    const lean = () =>
      this.run('answer (short: the key is at its limit)', request, {
        role: 'answer',
        hedge: false,
        timeoutMs: ANSWER_TIMEOUT_MS,
        onText: request.onDelta,
        onRestart: request.onRestart,
        request: {
          system: LEAN_ANSWER_PROMPT,
          user: `The interview is for the job of ${request.profile.role}.\nQUESTION: ${request.question.trim()}`,
          maxTokens: 1_200,
          temperature: 0.25,
          effort: 'low',
          kind: 'answer',
        },
      });
    const backup = this.accounts().length < 2 ? ' A backup AI key in Keys avoids this.' : '';
    let wait: number | undefined;
    try {
      await lean();
      return;
    } catch (error) {
      if (!atLimit(error) || request.signal.aborted || this.options.service) throw error;
      wait = error.retryAfterMs;
    }
    if (wait === undefined || wait > LIMIT_WAIT_MAX_MS)
      throw new Error(
        `Your AI key has reached its limit${wait === undefined ? ' for now' : `; it works again in about ${waitSeconds(wait)}`}.${backup}`,
      );
    request.onDelta(
      `• Your AI key has reached its limit. The answer comes in about ${waitSeconds(wait)}.\n`,
    );
    await sleep(wait + 250, request.signal);
    request.onRestart();
    try {
      await lean();
    } catch (error) {
      if (!atLimit(error)) throw error;
      throw new Error(
        `Your AI key has reached its limit and is still refusing. Ask again in a moment.${backup}`,
        { cause: error },
      );
    }
  }

  // --- The second look --------------------------------------------------------------------

  /**
   * What an answer says about the user is compared with the resume, and what it states as fact is
   * worked out a second time. The user is reading meanwhile: nothing waits for this, and it changes
   * the screen only for a line that is wrong or that the resume does not support.
   */
  private async lookAgain(plan: AnswerPlan, request: AnswerRequest, written: string, by: Author) {
    if (plan.kind !== 'ask') return;
    const said = withoutKeys(written);
    const claims = needsClaimCheck(said, plan.knowsUser);
    const facts = !isStrong(by.model) && needsFactCheck(plan, said);
    if (!claims && !facts) return;
    request.onWritten?.();
    if (facts) request.onStage?.('checking');
    const before = LEANS_ON_LAST.includes(plan.sort) ? request.memory : '';
    const [unsupported, wrong] = await Promise.all([
      claims
        ? this.check(
            'claim-check',
            this.quickAccount(),
            {
              system: CLAIM_CHECK_PROMPT,
              user: `NOTES:\n${request.profile.resume}\n\nANSWER:\n${numbered(said)}`,
              maxTokens: 1_500,
              effort: 'low',
            },
            AbortSignal.any([request.signal, AbortSignal.timeout(CLAIM_CHECK_TIMEOUT_MS)]),
          )
        : null,
      facts
        ? this.check(
            'fact-check',
            by,
            {
              system: FACT_CHECK_PROMPT,
              user: `${dateNote(new Date())}\n\n${factCheckUser(request.question, before, said)}`,
              maxTokens: 3_000,
              effort: 'medium',
            },
            AbortSignal.any([request.signal, AbortSignal.timeout(FACT_CHECK_TIMEOUT_MS)]),
          )
        : null,
    ]);
    if (request.signal.aborted) return;
    const right = (wrong && correctLines(said, wrong)?.text) ?? said;
    const now = (unsupported && markUnsupported(right, unsupported)) ?? right;
    if (now !== said) {
      // Lines that did not change keep their key words.
      const [old, shown] = [said.split('\n'), written.split('\n')];
      request.onFixed?.(
        now
          .split('\n')
          .map((line, i) => (line === old[i] ? (shown[i] ?? line) : line))
          .join('\n'),
      );
    }
    this.diagnostic('second-look', { changed: now !== said, claims, facts });
    if (wrong !== null) request.onStage?.('checked');
  }

  /** One check. Resolves to its reply, or null when it could not be made in time. */
  private async check(
    name: string,
    by: Author | AiAccount | undefined,
    request: Pick<ChatRequest, 'system' | 'user' | 'maxTokens' | 'effort'>,
    signal: AbortSignal,
  ): Promise<string | null> {
    const account = by && 'account' in by ? by.account : by;
    const model = by && 'account' in by ? by.model : account?.models.fast[0];
    if (!account || !model) return null;
    const started = performance.now();
    const ms = () => Math.round(performance.now() - started);
    try {
      const reply = await completeOnce(
        account,
        model,
        { ...request, temperature: 0, kind: 'raw' },
        signal,
        this.watch,
      );
      this.diagnostic(name, { ms: ms() });
      return reply;
    } catch {
      this.diagnostic(name, { skipped: true, ms: ms() });
      return null;
    }
  }

  async summary(request: SummaryRequest) {
    await this.run('summary', request, {
      role: 'answer',
      hedge: false,
      timeoutMs: CODE_TIMEOUT_MS,
      onText: request.onDelta,
      onRestart: request.onRestart,
      request: {
        ...summaryPrompt(request.record, request),
        maxTokens: 4_000,
        temperature: 0.2,
        effort: 'low',
      },
    }).catch((error: unknown) => {
      if (!isCut(error)) throw error;
      // Most of a summary is worth keeping, as long as it says so.
      request.onDelta('\n\n(It got too long and stops here.)\n');
    });
  }

  // --- The screen -------------------------------------------------------------------------

  /**
   * Solves the problem on the screenshot, and checks the solution once.
   *
   * A strong model is shown the screenshot itself. For the others reading and solving are separate
   * on purpose: small vision models misread and solve badly in one go, while their plain
   * transcription is near perfect and the answer model then solves it far better.
   *
   * The first attempt is shown as it is written, because the approach alone is enough to start
   * talking. The check runs out of sight and touches the screen only if it found something.
   */
  async code(request: ScreenRequest) {
    const eyes = this.withEyes();
    if (eyes) {
      // In words only for the memory: a later question about it needs the problem.
      const read = this.readScreen(request, true).catch(() => '');
      try {
        request.onStage?.('solving');
        const { images } = request;
        const prompt = { ...codePrompt({ ...request, pictures: images.length }), images };
        await this.solve(request, prompt, true, eyes);
        const timeout = sleep(PROBLEM_WAIT_MS, request.signal).then(() => '');
        const problem = await Promise.race([read, timeout]);
        if (problem) request.onProblem?.(problem);
        return;
      } catch (error) {
        if (request.signal.aborted || isCut(error)) throw error;
        // Every key that sees well has failed; reading it first can still work.
        request.onRestart();
      }
    }
    request.onStage?.('reading');
    const screen = await this.readScreen(request);
    request.onProblem?.(screen);
    request.onStage?.('solving');
    const prompt = codePrompt({ ...request, screen });
    const started = Date.now();
    const draft = await this.solve(request, prompt, true);
    if (
      this.options.plain ||
      isStrong(draft.by.model) ||
      Date.now() - started >= REVIEW_IF_UNDER_MS
    )
      return;
    request.onWritten?.();
    request.onStage?.('checking');
    try {
      const reviewed = await this.solve(request, reviewPrompt(prompt, draft.text), false);
      const corrected = correctedAnswer(draft.text, reviewed.text);
      this.diagnostic('code-review', { changed: corrected !== null });
      if (request.signal.aborted) return;
      if (corrected) request.onFixed?.(CORRECTED_NOTE + corrected);
      request.onStage?.('checked');
    } catch {
      this.diagnostic('code-review', { skipped: true });
    }
  }

  async explain(request: ScreenRequest) {
    const eyes = this.withEyes();
    const explain = (prompt: PromptParts & { images?: string[] }, accounts?: AiAccount[]) =>
      this.run(
        'explain',
        request,
        {
          role: 'answer',
          hedge: true,
          timeoutMs: CODE_TIMEOUT_MS,
          onText: request.onDelta,
          onRestart: request.onRestart,
          request: { ...prompt, maxTokens: 4_000, temperature: 0.3, effort: 'low' },
        },
        accounts,
      );
    if (eyes) {
      try {
        await explain({ ...explainPrompt(request), images: request.images }, eyes);
        return;
      } catch (error) {
        if (request.signal.aborted || isCut(error)) throw error;
        request.onRestart();
      }
    }
    request.onStage?.('reading');
    const screen = await this.readScreen(request);
    await explain(explainPrompt({ ...request, screen }));
  }

  async pseudocode(request: StreamHooks & { memory: string }) {
    await this.run('pseudocode', request, {
      role: 'answer',
      hedge: true,
      timeoutMs: ANSWER_TIMEOUT_MS,
      onText: request.onDelta,
      onRestart: request.onRestart,
      request: {
        ...pseudocodePrompt(request.memory),
        maxTokens: 4_000,
        temperature: 0.2,
        effort: 'low',
        kind: 'code',
      },
    });
  }

  /**
   * The keys whose answering model reads a picture as well as it solves, when the key that answers
   * first is one of them.
   */
  private withEyes(): AiAccount[] | null {
    const able = this.accounts()
      .map((account) => {
        const { answer, vision } = account.models;
        const both = answer.filter((model) => isStrong(model) && vision.includes(model));
        return { ...account, models: { ...account.models, answer: both } };
      })
      .filter((account) => account.models.answer.length > 0);
    return able[0]?.models.answer[0] === this.first && this.first ? able : null;
  }

  /**
   * Reads every picture and puts the text together in order. One that cannot be read is said to be
   * missing rather than costing the others; only when none can be read does it fail.
   */
  private async readScreen(request: ScreenRequest, cheaply = false): Promise<string> {
    const { images } = request;
    if (images.length <= 1) return this.readOne(request, images[0] ?? '', cheaply);
    const texts: string[] = [];
    let failure: unknown = null;
    for (let i = 0; i < images.length; i += READ_TOGETHER) {
      const read = await Promise.allSettled(
        images.slice(i, i + READ_TOGETHER).map((image) => this.readOne(request, image, cheaply)),
      );
      for (const result of read) {
        if (result.status === 'rejected') failure = result.reason;
        texts.push(result.status === 'fulfilled' ? result.value : '');
      }
      request.signal.throwIfAborted();
    }
    if (texts.every((text) => !text))
      throw failure ?? new Error('Nothing could be read on the screenshots.');
    const part = (text: string, i: number) =>
      `--- PART ${i + 1} OF ${texts.length} ---\n${text || '(this part could not be read)'}`;
    return (
      'One problem, photographed in parts from top to bottom. Parts may repeat lines where they overlap.\n\n' +
      texts.map(part).join('\n\n')
    );
  }

  private async readOne(request: ScreenRequest, image: string, cheaply: boolean): Promise<string> {
    let text = '';
    const accounts = this.accounts().map((account) =>
      cheaply
        ? { ...account, models: { ...account.models, vision: cheapEyes(account.models.vision) } }
        : account,
    );
    await this.run(
      'screen',
      { signal: request.signal, onServed: () => {} },
      {
        role: 'vision',
        hedge: false,
        timeoutMs: CODE_TIMEOUT_MS / 2,
        onText: (delta) => (text += delta),
        onRestart: () => (text = ''),
        request: {
          user: READ_SCREEN_PROMPT,
          images: [image],
          maxTokens: 4_000,
          temperature: 0,
          effort: 'none',
          kind: 'raw',
        },
      },
      accounts,
    ).catch((error: unknown) => {
      if (!isCut(error)) throw error;
      text += '\n(the rest could not be read)';
    });
    return text.trim();
  }

  private async solve(
    request: ScreenRequest,
    prompt: PromptParts & { images?: string[] },
    show: boolean,
    accounts?: AiAccount[],
  ): Promise<{ text: string; by: Author }> {
    let text = '';
    const by = await this.run(
      show ? 'code' : 'review',
      show ? request : { signal: request.signal, onServed: () => {} },
      {
        role: 'answer',
        hedge: false,
        timeoutMs: CODE_TIMEOUT_MS,
        onText: (delta) => {
          text += delta;
          if (show) request.onDelta(delta);
        },
        onRestart: () => {
          text = '';
          if (show) request.onRestart();
        },
        // Thinking is billed to this budget and spent BEFORE any visible text, so a tight cap
        // returns an empty answer on hard problems. Unlike speech, code is judged on being right.
        // The strongest models are right with less of it, and the user is waiting. Apps up to 0.2.3
        // give up after 35 seconds.
        request: {
          ...prompt,
          maxTokens: 16_000,
          temperature: 0.2,
          effort:
            isStrong(this.first) || thinksLong(this.first) || this.options.plain
              ? 'medium'
              : 'high',
          kind: 'code',
        },
      },
      accounts,
    );
    return { text: text.trim(), by };
  }

  /** Asks the keys in turn, writes down how it went, and says which model it was. */
  private async run(
    kind: string,
    hooks: Pick<StreamHooks, 'signal' | 'onServed'>,
    options: Omit<AskOptions, 'accounts' | 'signal' | keyof Watch>,
    accounts = this.accounts(),
  ): Promise<Author> {
    const started = performance.now();
    let first = 0;
    let chars = 0;
    const { system = '', user } = options.request;
    const size = { sentTokens: Math.round((system.length + user.length) / 4) };
    try {
      const served = await ask({
        ...options,
        ...this.watch,
        accounts,
        signal: hooks.signal,
        onText: (text) => {
          if (!first) {
            first = performance.now();
            this.diagnostic('provider-first-content', { kind, ms: Math.round(first - started) });
          }
          chars += text.length;
          options.onText(text);
        },
      });
      this.diagnostic('provider-complete', {
        kind,
        ...size,
        slot: served.account.slot,
        vendor: served.account.vendor.id,
        model: served.model,
        ms: Math.round(performance.now() - started),
        chars,
      });
      hooks.onServed({
        slot: served.account.slot,
        label: served.account.vendor.label,
        model: served.model,
        ...(served.instead ? { reason: served.instead.reason } : {}),
      });
      return served;
    } catch (error) {
      if (hooks.signal.aborted) throw new Error('Cancelled', { cause: error });
      this.diagnostic('provider-failure', {
        kind,
        ...size,
        ms: Math.round(performance.now() - started),
      });
      throw error;
    }
  }
}
