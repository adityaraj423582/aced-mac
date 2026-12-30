import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ServerResponse } from 'node:http';
import { fakeAi, json, openAi, wait, type Asked } from '../../../../packages/core/test/fake-ai.mjs';
import { readManagedStream } from '@aced/core';
import { AiEngine, resetHealth, VENDORS, type ModelUse } from '@aced/core/ai';
import { answerBody, measure, wording, writeAnswer } from './answers';
import { ApiError } from '../interviews/lease';

type Reply = ServerResponse;
let company: Awaited<ReturnType<typeof fakeAi>>;
let behave: (request: Asked, response: Reply) => unknown;
let service: Server;
let written: ReturnType<typeof vi.fn<() => Promise<void>>>;
let uses: ModelUse[];
let failed: unknown;
beforeEach(async () => {
  resetHealth();
  company = await fakeAi((request, response) => behave(request, response));
  written = vi.fn(async () => {});
  uses = [];
  failed = undefined;
});
afterEach(() => {
  company.close();
  service.closeAllConnections();
  service.close();
});

const lease = { sessionId: 's'.repeat(16), requestId: 'r'.repeat(16), lease: 'signed' };
const question = (text: string) =>
  answerBody.parse({
    ...lease,
    task: 'answer',
    profile: {
      resume: 'Nurse at St Brigid Hospital for five years, in the emergency department.',
      role: 'Charge Nurse',
      company: 'Eastfield General',
    },
    question: text,
    memory: '',
    transcript: '',
  });
/** Serves one answer the way the service does, and reads it the way the app does. */
async function serve(
  body: ReturnType<typeof question>,
  { whole = true, stop }: { whole?: boolean; stop?: AbortSignal } = {},
) {
  service = createServer(async (_request, response) => {
    const accounts = [
      {
        slot: 'main' as const,
        vendor: { ...VENDORS.groq, hedge: undefined },
        key: 'gsk_fixture',
        baseUrl: company.url,
        models: {
          answer: ['openai/gpt-oss-120b'],
          fast: ['openai/gpt-oss-20b'],
          vision: ['qwen/qwen3.8-27b'],
        },
      },
    ];
    const engine = new AiEngine(
      () => accounts,
      () => {},
      { service: true, plain: !whole, onUse: (use) => uses.push(use) },
    );
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    try {
      await writeAnswer({ engine, body, response, whole, limitMs: 10_000, written });
      response.end('event: done\ndata: {}\n\n');
    } catch (error) {
      failed = error;
      response.end(
        `event: error\ndata: ${JSON.stringify({ error: (error as Error).message })}\n\n`,
      );
    }
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  const events: [string, unknown][] = [];
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  await readManagedStream(await fetch(url, { signal: stop }), (data, event) => {
    const value = data.text ?? data.stage;
    const last = events.at(-1);
    if (event === 'text' && last?.[0] === 'text') last[1] = `${String(last[1])}${String(value)}`;
    else events.push([event, value]);
  });
  return events;
}
const isCheck = (request: Asked) =>
  /You check an answer/.test(String(request.body.messages[0]!.content));

test('an app that can change its text gets the answer, its stages and the correction', async () => {
  behave = (request, response) =>
    openAi(response, [
      isCheck(request)
        ? '1: 17 times 23 is 391.'
        : '• 17 times 23 is 381.\n• 17 times 20 is **340**.\n',
    ]);
  const events = await serve(question('What is 17 times 23?'));
  expect(events).toEqual([
    ['stage', 'thinking'],
    ['text', '• 17 times 23 is 381.\n• 17 times 20 is **340**.\n'],
    ['written', undefined],
    ['stage', 'checking'],
    ['fixed', '• Corrected: 17 times 23 is 391.\n• 17 times 20 is **340**.\n'],
    ['stage', 'checked'],
  ]);
  expect(written).toHaveBeenCalledOnce();
  expect(uses.map((use) => use.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-120b']);
});
test('the next question is let in before the app hears that this one is written', async () => {
  behave = (_request, response) => openAi(response, ['• 391.\n']);
  let released = false;
  written = vi.fn(async () => {
    await wait(60);
    released = true;
  });
  const events = await serve(question('What is 17 times 23?'));
  expect(released).toBe(true);
  // What comes after it waits too, so nothing arrives out of order.
  expect(events.map(([event]) => event)).toEqual(['stage', 'text', 'written', 'stage', 'stage']);
});
test('an installed app of before gets text and nothing else', async () => {
  behave = (_request, response) =>
    openAi(response, ['• I have run it for years.\n• I would start small.\n']);
  const events = await serve(question('Have you used Kubernetes in production?'), { whole: false });
  expect(events).toEqual([['text', '• I have run it for years.\n• I would start small.\n']]);
  expect(written).not.toHaveBeenCalled();
});
test('an answer that breaks off halfway starts again, or ends where it cannot be replaced', async () => {
  let calls = 0;
  behave = async (_request, response) => {
    calls += 1;
    if (calls % 2 === 0) return openAi(response, ['• A lock that one thread holds at a time.\n']);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: {"choices":[{"delta":{"content":"• A lock\\n"}}]}\n\n');
    await wait(30);
    response.destroy();
  };
  const events = await serve(question('What is a mutex?'));
  expect(events.map(([event]) => event).filter((event) => event !== 'stage')).toEqual(
    expect.arrayContaining(['text', 'restart']),
  );
  expect(events.filter(([event]) => event === 'text').at(-1)?.[1]).toContain('one thread');
  service.close();
  await expect(serve(question('What is a mutex?'), { whole: false })).rejects.toThrow('broke off');
  expect(failed).toBeInstanceOf(ApiError);
});
test('what went wrong is said in words for the user, without our keys and companies', async () => {
  behave = (_request, response) =>
    json(response, 429, { error: { message: 'Rate limit reached for org_123' } });
  await expect(serve(question('What is a mutex?'))).rejects.toThrow('very busy right now');
  expect(failed).toMatchObject({ status: 429 });
  expect(wording(new Error('Groq: key not accepted')).message).not.toMatch(/groq|key/i);
});
test('when the app closes the connection the model is stopped, and what it used is counted', async () => {
  const stop = new AbortController();
  behave = async (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: {"choices":[{"delta":{"content":"• A lock\\n"}}]}\n\n');
    setTimeout(() => stop.abort(), 50);
    await wait(3_000);
  };
  await expect(serve(question('What is a mutex?'), { stop: stop.signal })).rejects.toThrow();
  await vi.waitFor(() => expect(uses).toHaveLength(1));
  expect(uses[0]).toMatchObject({ estimated: true });
  await vi.waitFor(() => expect(company.chats()[0]?.closed).toBe(true));
});
test('a ready-made reply needs no AI; the size of the others is counted without pictures', () => {
  expect(measure(question('What is your expected salary?'))).toHaveProperty('text');
  const plain = measure(question('What is a mutex?'));
  expect(plain).toHaveProperty('tokens');
  expect((plain as { tokens: number }).tokens).toBeGreaterThan(300);
  const code = answerBody.parse({
    ...lease,
    task: 'code',
    images: ['data:image/jpeg;base64,' + 'A'.repeat(400_000)],
    memory: '',
    transcript: '',
  });
  expect((measure(code) as { tokens: number }).tokens).toBeLessThan(3_000);
});
