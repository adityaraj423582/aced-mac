import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { ask, resetHealth, smallerOutput } from './client';
import { VENDORS } from './vendors';
import { fakeAi, json, openAi } from '../../test/fake-ai.mjs';

const refusal = (limit, requested) =>
  `Request too large for model \`v1\` in organization \`org_x\` service tier \`on_demand\` on output tokens per minute (OTPM): Limit ${limit}, Requested ${requested}. The request's expected output tokens exceed the enforced limit; reduce max_tokens (or the request's expected output) and try again.`;

describe('a key that allows little output a minute', () => {
  const open = [];
  afterEach(() => {
    for (const server of open.splice(0)) server.close();
  });
  beforeEach(() => resetHealth());

  test("the new limit is scaled from the refusal's own numbers, with room to spare", () => {
    const cap = smallerOutput(refusal(1000, 2600), 4000);
    assert.ok(cap > 1000 && cap < 1539, String(cap));
  });

  test('other refusals are left alone', () => {
    assert.equal(
      smallerOutput(
        'Rate limit reached for model on tokens per minute (TPM): Limit 8000, Used 7900, Requested 900.',
        4000,
      ),
      null,
    );
    assert.equal(smallerOutput('Incorrect API key provided', 4000), null);
    assert.equal(smallerOutput(refusal(1000, 2600), 250), null);
  });

  test('the request is sent again asking for less, and the answer arrives', async () => {
    const server = await fakeAi((req, res) => {
      const asked = req.body.max_tokens;
      // The company estimates the output at 65% of what was asked for.
      if (asked * 0.65 > 1000) {
        return json(res, 429, {
          error: { message: refusal(1000, Math.round(asked * 0.65)), code: 'rate_limit_exceeded' },
        });
      }
      return openAi(res, ['the problem text']);
    });
    open.push(server);
    const account = {
      slot: 'main',
      vendor: { ...VENDORS.custom, label: 'MainCo' },
      key: 'key-output-limit',
      baseUrl: server.url,
      models: { answer: [], fast: [], vision: ['v1'] },
    };
    const run = async () => {
      let text = '';
      await ask({
        accounts: [account],
        role: 'vision',
        request: { user: 'Read this', maxTokens: 4000, temperature: 0, effort: 'none' },
        timeoutMs: 5000,
        hedge: false,
        signal: new AbortController().signal,
        onText: (part) => (text += part),
      });
      return text;
    };
    assert.equal(await run(), 'the problem text');
    const first = server.chats().map((r) => r.body.max_tokens);
    assert.equal(first[0], 4000);
    assert.ok(first.at(-1) <= 1538);
    // Remembered: the next request starts at the size that worked.
    assert.equal(await run(), 'the problem text');
    assert.equal(server.chats().length, first.length + 1);
    assert.equal(server.chats().at(-1).body.max_tokens, first.at(-1));
    // It is this key's own: a paid key of the same company starts with all the room there is.
    account.key = 'a-paid-key';
    assert.equal(await run(), 'the problem text');
    assert.ok(server.chats().some((r, i) => i > first.length && r.body.max_tokens === 4000));
    // Saving keys starts afresh, also for the first one.
    account.key = 'key-output-limit';
    resetHealth();
    const before = server.chats().length;
    await run();
    assert.equal(server.chats()[before].body.max_tokens, 4000);
  });
});
