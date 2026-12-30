import { TextWriter, type TextKind } from '../index';
import { AiError, classifyHttp } from './errors';
import type { Usage } from './prices';
import type { Vendor } from './vendors';

/** Outcome of one streamed reply. */
export interface StreamOutcome {
  /** True once any visible text reached the caller. */
  emitted: boolean;
  /** Why the model stopped; "length" means it ran out of budget mid-answer. */
  finishReason?: string;
  /** What it cost, when the company says. */
  usage?: Usage;
}

/** What a reply that broke off is reported as. */
const CUT_OFF = 'the reply stopped halfway';

/** A reply that goes silent for this long after it started is treated as dropped. */
const IDLE_AFTER_START_MS = 10_000;

/** Reads a streamed reply, forwarding its text, and throws an AiError if it breaks. */
export async function readReply(
  vendor: Vendor,
  res: Response,
  onText: (text: string) => void,
  kind: TextKind = 'spoken',
  idleMs = IDLE_AFTER_START_MS,
): Promise<StreamOutcome> {
  const writer = new TextWriter(onText, kind);
  const parser = vendor.dialect === 'anthropic' ? anthropicEvent : openAiEvent;
  const outcome: StreamOutcome = { emitted: false };

  const handle = (data: string): boolean => {
    if (data === '[DONE]') return true;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return false; // Keep-alive or comment.
    }
    const event = parser(parsed);
    if (event.error) throw event.error;
    if (event.finish) outcome.finishReason = event.finish;
    // Told in pieces: what went in at the start, what came out at the end.
    if (event.usage) outcome.usage = { input: 0, output: 0, ...outcome.usage, ...event.usage };
    if (event.text) writer.push(event.text);
    return event.done === true;
  };

  // Some compatible servers ignore `stream` and send one ordinary JSON reply.
  if ((res.headers.get('content-type') ?? '').includes('application/json')) {
    const body = await res.text();
    handle(body);
    writer.end();
    return { ...outcome, emitted: writer.emitted };
  }
  if (!res.body) throw new AiError('network', 'the reply had no content');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let done = false;
  try {
    while (!done) {
      const chunk = await readWithIdle(reader, writer.emitted ? idleMs : 0);
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0 && !done) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (line.startsWith('data:')) done = handle(line.slice(5).trim());
      }
    }
    // A last line without its newline is still a line.
    const rest = buffer.trim();
    if (!done && rest.startsWith('data:')) done = handle(rest.slice(5).trim());
    // Every company marks the end. A stream that just closes was cut off: an overloaded one did
    // this on five of fifty answers, leaving sentences like "A process is an".
    if (!done && !outcome.finishReason) {
      writer.end();
      throw new AiError(writer.emitted ? 'network' : 'empty', CUT_OFF);
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  writer.end();
  return { ...outcome, emitted: writer.emitted };
}

async function readWithIdle(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs: number,
): Promise<{ done: boolean; value?: Uint8Array }> {
  if (idleMs <= 0) return reader.read();
  let timer: NodeJS.Timeout | undefined;
  const idle = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new AiError('network', CUT_OFF)), idleMs);
  });
  try {
    return await Promise.race([reader.read(), idle]);
  } finally {
    clearTimeout(timer);
  }
}

interface ReplyEvent {
  text?: string;
  finish?: string;
  error?: AiError;
  done?: boolean;
  usage?: Partial<Usage>;
}

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

/** Text of a content value: a plain string, or a list of parts (Mistral's thinking models). */
function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      const record = part as { type?: string; text?: unknown };
      return record.type === 'text' && typeof record.text === 'string' ? record.text : '';
    })
    .join('');
}

function openAiEvent(value: unknown): ReplyEvent {
  const event = value as {
    error?: unknown;
    choices?: Array<{
      delta?: { content?: unknown; refusal?: unknown };
      message?: { content?: unknown };
      finish_reason?: string | null;
    }>;
    usage?: OpenAiUsage | null;
    x_groq?: { usage?: OpenAiUsage | null };
  };
  // OpenRouter and some others report a failure inside an HTTP 200 stream.
  if (event.error) {
    const code = Number((event.error as { code?: unknown }).code);
    return {
      error: classifyHttp(Number.isFinite(code) && code >= 400 ? code : 500, JSON.stringify(event)),
    };
  }
  const choice = event.choices?.[0];
  const refusal = typeof choice?.delta?.refusal === 'string' && choice.delta.refusal;
  const used = event.usage ?? event.x_groq?.usage;
  return {
    text: textOf(choice?.delta?.content) || textOf(choice?.message?.content),
    finish: choice?.finish_reason ?? (refusal ? 'refusal' : undefined),
    ...(used
      ? {
          usage: {
            input: count(used.prompt_tokens),
            output: count(used.completion_tokens),
            ...(count(used.cost) ? { dollars: count(used.cost) } : {}),
          },
        }
      : {}),
  };
}

interface OpenAiUsage {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  /** Only OpenRouter says it: dollars. */
  cost?: unknown;
}
interface ClaudeUsage {
  input_tokens?: unknown;
  cache_creation_input_tokens?: unknown;
  cache_read_input_tokens?: unknown;
  output_tokens?: unknown;
  /** One entry for each model that was asked, when a refusal was passed on to another. */
  iterations?: ClaudeUsage[] | null;
}

/** Claude's count in tokens at the full price: written to the cache costs more, read from it less. */
function claudeUsage(used: ClaudeUsage | undefined): Partial<Usage> | undefined {
  if (!used) return undefined;
  const parts = used.iterations?.length ? used.iterations : [used];
  const input = parts.reduce(
    (sum, part) =>
      sum +
      count(part.input_tokens) +
      1.25 * count(part.cache_creation_input_tokens) +
      0.1 * count(part.cache_read_input_tokens),
    0,
  );
  const output = parts.reduce((sum, part) => sum + count(part.output_tokens), 0);
  // The last event often counts only what came out.
  return { ...(input > 0 ? { input: Math.ceil(input) } : {}), ...(output > 0 ? { output } : {}) };
}

function anthropicEvent(value: unknown): ReplyEvent {
  const event = value as {
    type?: string;
    delta?: { type?: string; text?: string; stop_reason?: string | null };
    content?: unknown;
    stop_reason?: string | null;
    usage?: ClaudeUsage;
    message?: { usage?: ClaudeUsage };
    error?: { type?: string; message?: string };
  };
  switch (event.type) {
    case 'message_start':
      return { usage: claudeUsage(event.message?.usage) };
    case 'content_block_delta':
      return event.delta?.type === 'text_delta' ? { text: event.delta.text } : {};
    case 'message_delta':
      return {
        finish: event.delta?.stop_reason ?? undefined,
        usage: claudeUsage(event.usage),
      };
    case 'message_stop':
      return { done: true };
    case 'message':
      return {
        text: textOf(event.content),
        finish: event.stop_reason ?? undefined,
        usage: claudeUsage(event.usage),
      };
    case 'error': {
      const overloaded = /overloaded|api_error/.test(event.error?.type ?? '');
      return { error: classifyHttp(overloaded ? 529 : 400, JSON.stringify(event)) };
    }
    default:
      return {}; // ping, thinking blocks, the mark between two models.
  }
}
