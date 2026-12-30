import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { ask, resetHealth, tokenAllowance } from './client';
import { VENDORS } from './vendors';
import { fakeAi } from '../../test/fake-ai.mjs';

describe("learning a key's allowance", () => {
  const open = [];
  afterEach(() => {
    for (const server of open.splice(0)) server.close();
  });
  beforeEach(() => resetHealth());

  test('the limit a company reports with a reply is remembered for that model', async () => {
    const server = await fakeAi((_req, res) => {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'x-ratelimit-limit-tokens': '8000',
        'x-ratelimit-remaining-tokens': '5000',
      });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'hello' } }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
    open.push(server);
    const account = {
      slot: 'main',
      vendor: { ...VENDORS.custom, label: 'MainCo' },
      key: 'key-allowance',
      baseUrl: server.url,
      models: { answer: ['m1'], fast: [], vision: [] },
    };
    assert.equal(tokenAllowance(account, 'm1'), undefined);
    await ask({
      accounts: [account],
      role: 'answer',
      request: { user: 'Q', maxTokens: 100, temperature: 0, effort: 'low' },
      timeoutMs: 5000,
      hedge: false,
      signal: new AbortController().signal,
      onText: () => undefined,
    });
    const allowance = tokenAllowance(account, 'm1');
    assert.equal(allowance.limit, 8000);
    assert.ok(allowance.available >= 5000 && allowance.available < 5200);
    assert.equal(tokenAllowance(account, 'other'), undefined);
  });
});
