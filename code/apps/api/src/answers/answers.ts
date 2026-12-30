import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import {
  answerLengthSchema,
  codePrompt,
  explainPrompt,
  MANAGED_IMAGES_CHARS,
  MANAGED_MAX_IMAGES,
  MANAGED_MEMORY_LIMIT,
  MANAGED_RECORD_LIMIT,
  MANAGED_TRANSCRIPT_LIMIT,
  planAnswer,
  profileSchema,
  pseudocodePrompt,
  questionSchema,
  summaryPrompt,
  wordsSchema,
  type ManagedEvent,
} from '@aced/core';
import { toAiError, type AiEngine, type StreamHooks } from '@aced/core/ai';
import { ApiError } from '../interviews/lease';

export const id = z.string().regex(/^[A-Za-z0-9_-]{16,100}$/);
export const sessionBody = z.object({ sessionId: id, lease: z.string().max(2048) });

const memory = z.string().max(MANAGED_MEMORY_LIMIT);
const transcript = z.string().max(MANAGED_TRANSCRIPT_LIMIT);
const images = z
  .array(z.string().regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/))
  .min(1)
  .max(MANAGED_MAX_IMAGES)
  .refine((list) => list.reduce((sum, item) => sum + item.length, 0) <= MANAGED_IMAGES_CHARS);
const name = z.string().trim().max(160).optional();
/** `replaces` names an answer that is not wanted any more, in case it is still being written. */
const generateBody = sessionBody.extend({ requestId: id, replaces: id.optional() });
export const answerBody = z.discriminatedUnion('task', [
  generateBody
    .extend({
      task: z.literal('answer'),
      profile: profileSchema,
      question: questionSchema,
      memory,
      transcript,
      length: answerLengthSchema.optional(),
      words: wordsSchema.optional(),
    })
    .strict(),
  generateBody.extend({ task: z.literal('code'), images, memory, transcript }).strict(),
  generateBody.extend({ task: z.literal('explain'), images, memory, transcript }).strict(),
  generateBody
    .extend({
      task: z.literal('summary'),
      record: z.string().min(1).max(MANAGED_RECORD_LIMIT),
      role: name,
      company: name,
    })
    .strict(),
  generateBody.extend({ task: z.literal('pseudocode'), memory: memory.min(1) }).strict(),
]);
export type AnswerBody = z.infer<typeof answerBody>;
export type AnswerTask = AnswerBody['task'];
export const classifyBody = generateBody.extend({ text: questionSchema }).strict();

/** The reply that needs no AI, or how many tokens are sent to one, pictures left out. */
export function measure(body: AnswerBody): { text: string } | { tokens: number } {
  const parts = (() => {
    switch (body.task) {
      case 'answer':
        return planAnswer(body);
      case 'code':
        return codePrompt({ ...body, pictures: body.images.length });
      case 'explain':
        return explainPrompt(body);
      case 'summary':
        return summaryPrompt(body.record, body);
      case 'pseudocode':
        return pseudocodePrompt(body.memory);
    }
  })();
  if ('text' in parts) return { text: parts.text };
  return { tokens: Math.ceil(Buffer.byteLength(parts.system + parts.user) / 3) };
}

/** The app gives up on a connection that is silent for longer than a few of these. */
const SIGN_OF_LIFE_MS = 5_000;
/** An app that reads slower than this is gone or stuck. */
const UNREAD_LIMIT = 262_144;

/**
 * What the app is told when nothing could be written. The reasons are ours to mend, and are logged;
 * for the user only what to do next matters.
 */
export function wording(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  switch (toAiError(error).kind) {
    case 'rate':
      return new ApiError(429, 'ACED is very busy right now. Ask again in a moment.');
    case 'refused':
      return new ApiError(502, 'The AI declined this one. Ask it in other words.');
    case 'cut':
      return new ApiError(502, 'This answer got too long and stops early. Ask again.');
    default:
      return new ApiError(502, 'No answer came this time. Ask again.');
  }
}

/**
 * Writes one answer to the app as it is made, and after it what the check of it finds.
 *
 * `whole` says that the app can change what is on screen. Installed ones up to 0.2.3 only add text:
 * they get nothing else, and an answer that breaks off halfway ends there.
 */
export async function writeAnswer(options: {
  engine: AiEngine;
  body: AnswerBody;
  response: ServerResponse;
  whole: boolean;
  limitMs: number;
  /** Called once the answer is there and only a check goes on: the next question may come. */
  written: () => Promise<void>;
}): Promise<void> {
  const { engine, body, response, whole } = options;
  const stop = new AbortController();
  const gone = () => {
    if (!response.writableEnded) stop.abort();
  };
  response.on('close', gone);
  let failure: ApiError | undefined;
  const giveUp = (status: number, message: string) => {
    failure ??= new ApiError(status, message);
    stop.abort();
  };

  // Kept in order, because one step has to wait for the ledger before the app may hear of it.
  let order = Promise.resolve();
  const send = (event: ManagedEvent, data: object = {}) => {
    order = order.then(() => {
      if (stop.signal.aborted || response.destroyed) return;
      response.write(
        `${event === 'text' ? '' : `event: ${event}\n`}data: ${JSON.stringify(data)}\n\n`,
      );
      if (response.writableLength > UNREAD_LIMIT) giveUp(503, 'Client is too slow');
    });
  };
  let begun = false;
  const hooks: Omit<StreamHooks, 'signal'> & { onProblem: (text: string) => void } = {
    onDelta: (text) => {
      begun = true;
      send('text', { text });
    },
    onRestart: () => {
      if (whole) send('restart');
      else if (begun) giveUp(502, 'The answer broke off. Ask again.');
    },
    onServed: () => {},
    onStage: (stage) => {
      if (whole) send('stage', { stage });
    },
    onProblem: (text) => {
      if (whole) send('problem', { text });
    },
    onWritten: () => {
      order = order.then(options.written).catch(() => {});
      if (whole) send('written');
    },
    onFixed: (text) => {
      if (whole) send('fixed', { text });
    },
  };
  const pulse = whole
    ? setInterval(() => {
        if (!response.destroyed) response.write(':\n\n');
      }, SIGN_OF_LIFE_MS)
    : undefined;
  const request = {
    ...body,
    ...hooks,
    signal: AbortSignal.any([stop.signal, AbortSignal.timeout(options.limitMs)]),
  };
  try {
    switch (request.task) {
      case 'answer':
        await engine.answer(request);
        break;
      case 'code':
        await engine.code(request);
        break;
      case 'explain':
        await engine.explain(request);
        break;
      case 'summary':
        await engine.summary(request);
        break;
      case 'pseudocode':
        await engine.pseudocode(request);
    }
    await order;
  } catch (error) {
    throw failure ?? wording(error);
  } finally {
    clearInterval(pulse);
    response.off('close', gone);
    stop.abort();
    // A request that lost the race reports what it used right after it is cancelled.
    await new Promise((resolve) => setImmediate(resolve));
  }
}
