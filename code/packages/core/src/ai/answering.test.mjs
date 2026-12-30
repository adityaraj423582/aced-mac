import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { claude, fakeAi, json, openAi, wait } from '../../test/fake-ai.mjs';
import { keyCredit, listModels } from './check';
import { ask, completeOnce, resetHealth } from './client';
import { AiEngine } from './engine';
import { classifyHttp } from './errors';
import { answerPrice, costMicro, priceOf } from './prices';
import { cheapEyes, isStrong, modelMenu, modelName, VENDORS } from './vendors';

const open = [];
async function company(behave) {
  const server = await fakeAi(behave);
  open.push(server);
  return server;
}
beforeEach(() => resetHealth());
afterEach(() => {
  for (const server of open.splice(0)) server.close();
});

let serial = 0;
const account = (
  server,
  { vendor = 'custom', answer = 'small', fast = 'tiny', vision = 'eye' } = {},
) => ({
  slot: 'main',
  vendor: { ...VENDORS[vendor], hedge: undefined },
  key: `key-${++serial}`,
  baseUrl: server.url,
  models: { answer: [answer].flat(), fast: [fast], vision: [vision].flat() },
});
const PROFILE = {
  resume: 'Nurse at St Brigid Hospital for five years, mostly in the emergency department.',
  role: 'Charge Nurse',
  company: 'Eastfield General',
};
function asking(question, over = {}) {
  const log = [];
  const seen = { text: '', log };
  return {
    seen,
    request: {
      profile: PROFILE,
      question,
      memory: '',
      transcript: '',
      images: ['data:image/jpeg;base64,QUJD'],
      signal: new AbortController().signal,
      onDelta: (text) => {
        if (log.at(-1) !== 'text') log.push('text');
        seen.text += text;
      },
      onRestart: () => {
        log.push('restart');
        seen.text = '';
      },
      onServed: () => {},
      onStage: (stage) => log.push(stage),
      onWritten: () => log.push('written'),
      onProblem: (problem) => (seen.problem = problem),
      onFixed: (text) => {
        log.push('fixed');
        seen.text = text;
      },
      ...over,
    },
  };
}
const engine = (accounts, options) =>
  new AiEngine(
    () => [accounts].flat(),
    () => {},
    options,
  );
const isCheck = (req) => /You check an answer/.test(req.body.messages?.[0].content ?? '');
const systemOf = (req) => req.body.system?.[0].text ?? req.body.messages[0].content;

describe('a second look at facts and numbers', () => {
  const WRONG = '• 17 times 23 is 381.\n• 17 times 20 is **340**.\n• 17 times 3 is 51.\n';

  test('a sum is thought about for longer, and a wrong line is put right in place', async () => {
    const server = await company((req, res) =>
      openAi(res, [isCheck(req) ? '1: 17 times 23 is 391.' : WRONG]),
    );
    const main = account(server, { vendor: 'groq', answer: 'openai/gpt-oss-120b' });
    const { request, seen } = asking('What is 17 times 23?');
    await engine(main).answer(request);
    assert.equal(
      seen.text,
      '• Corrected: 17 times 23 is 391.\n• 17 times 20 is **340**.\n• 17 times 3 is 51.\n',
    );
    assert.deepEqual(seen.log, ['thinking', 'text', 'written', 'checking', 'fixed', 'checked']);
    const [answer, check] = server.chats();
    assert.equal(answer.body.reasoning_effort, 'medium');
    assert.equal(check.body.model, 'openai/gpt-oss-120b');
    assert.match(check.body.messages[1].content, /^TODAY IS .*QUESTION:\nWhat is 17 times 23\?/s);
    // The checker is shown plain words, not the marks of the overlay.
    assert.match(check.body.messages[1].content, /2\. 17 times 20 is 340\./);
  });

  test('the user never waits for it, and the next question ends it', async () => {
    const abort = new AbortController();
    const server = await company(async (req, res) => {
      if (isCheck(req)) await wait(5_000);
      await openAi(res, [WRONG]);
    });
    const { request, seen } = asking('What is 17 times 23?', {
      signal: abort.signal,
      onWritten: () => setTimeout(() => abort.abort(), 100),
    });
    const started = Date.now();
    await engine(account(server)).answer(request);
    assert.ok(Date.now() - started < 2_000);
    assert.equal(seen.text, WRONG);
    assert.ok(!seen.log.includes('checked'));
  });

  test('a strong model is asked once, and answers at its quickest', async () => {
    const server = await company((_req, res) => claude(res, ['• It is 391.\n']));
    const main = account(server, { vendor: 'anthropic', answer: 'claude-opus-5-6' });
    const { request, seen } = asking('What is 17 times 23?');
    await engine(main).answer(request);
    assert.equal(seen.text, '• It is 391.\n');
    assert.equal(server.chats().length, 1);
    assert.deepEqual(server.chats()[0].body.output_config, { effort: 'low' });
    assert.match(systemOf(server.chats()[0]), /begin your visible answer immediately/);
  });

  test('a story made up where the resume was not even sent is marked all the same', async () => {
    const made =
      '• I make the next step clear.\n• At Mercy General I led a team of twelve nurses.\n';
    const server = await company((req, res) =>
      openAi(res, [
        /NOTES are everything/.test(systemOf(req))
          ? '2: At Mercy General I led a team of twelve nurses'
          : isCheck(req)
            ? 'OK'
            : made,
      ]),
    );
    const { request, seen } = asking('Tell me about a conflict with a colleague.');
    await engine(account(server)).answer(request);
    const [answer, check] = server.chats();
    assert.ok(!JSON.stringify(answer.body).includes('St Brigid'), 'the resume was sent');
    assert.match(check.body.messages[1].content, /^NOTES:\nNurse at St Brigid/);
    assert.match(seen.text, /• \[Not in your resume[^\]]*\] At Mercy General/);
    assert.match(seen.text, /^• I make the next step clear\.$/m);
  });

  test('"are you sure?" is checked against what was said before', async () => {
    const server = await company((req, res) =>
      openAi(res, [isCheck(req) ? 'OK' : '• Yes: 340 and 51 make 391.\n']),
    );
    const { request, seen } = asking('Are you sure?', {
      memory: 'MOST RECENT QUESTIONS AND ANSWERS:\n--- Asked: What is 17 times 23?\n• 391.',
    });
    await engine(account(server)).answer(request);
    const check = server.chats().find(isCheck);
    assert.match(check.body.messages[1].content, /SAID BEFORE:[\s\S]*17 times 23/);
    assert.equal(seen.log.at(-1), 'checked');
    assert.ok(!seen.log.includes('fixed'));
  });
});

describe('a problem on the screen', () => {
  const SOLUTION = 'Problem: Two Sum\nSay: One pass with a map.\n```python\npass\n```\n';

  test('a strong model is shown the picture itself; the cheapest eyes read it for the memory', async () => {
    const server = await company((req, res) =>
      claude(res, [req.body.model.includes('haiku') ? 'Find two numbers' : SOLUTION]),
    );
    const main = account(server, {
      vendor: 'anthropic',
      answer: ['claude-fable-5-2', 'claude-sonnet-5-6'],
      vision: ['claude-fable-5-2', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
    });
    const { request, seen } = asking('unused');
    await engine(main).code(request);
    assert.equal(seen.text, SOLUTION);
    assert.equal(seen.problem, 'Find two numbers');
    assert.deepEqual(seen.log, ['solving', 'text']);
    const solve = server.chats().find((req) => req.body.model === 'claude-fable-5-2');
    assert.equal(solve.body.messages[0].content[0].type, 'image');
    assert.deepEqual(solve.body.output_config, { effort: 'medium' });
    assert.equal(server.chats().length, 2);
  });

  test('when it cannot be shown the picture after all, the screen is read first', async () => {
    const server = await company((req, res) => {
      const { content } = req.body.messages.at(-1);
      if (req.body.model === 'gpt-6.1-terra' && Array.isArray(content))
        return json(res, 400, { error: { message: 'This model does not support image input' } });
      return openAi(res, [Array.isArray(content) ? 'Find two numbers' : SOLUTION]);
    });
    const main = account(server, {
      vendor: 'openai',
      answer: 'gpt-6.1-terra',
      vision: ['gpt-6.1-terra', 'gpt-6-luna'],
    });
    const { request, seen } = asking('unused');
    await engine(main).code(request);
    assert.equal(seen.text, SOLUTION);
    assert.equal(seen.problem, 'Find two numbers');
  });
});

describe('a reply that reaches its limit', () => {
  const HALF = 'Problem: Best sum\n```python\ndef best(nums):\n    for n in';
  const WHOLE = 'Problem: Best sum\n```python\ndef best(nums):\n    return max(nums)\n```\n';
  const isReading = (req) => JSON.stringify(req.body).includes('image_url');

  test('stays on screen as far as it goes, and is said to be incomplete', async () => {
    const server = await company((_req, res) =>
      openAi(res, ['• It is a lock that\n• only one'], { finish: 'length' }),
    );
    const { request, seen } = asking('What is a mutex?');
    await assert.rejects(engine([account(server), account(server)]).answer(request), {
      message: /got too long and stops early\. Ask again\.$/,
    });
    assert.match(seen.text, /only one/);
    assert.ok(!seen.log.includes('restart'));
    assert.equal(server.chats().length, 1);
  });

  test('half a solution is not checked, and half a check changes nothing', async () => {
    for (const [draft, review, asked] of [
      [HALF, '', 2],
      [WHOLE, HALF, 3],
    ]) {
      let written = 0;
      const server = await company((req, res) => {
        if (isReading(req)) return openAi(res, ['Find the best sum.\n']);
        written += 1;
        const text = written === 1 ? draft : review;
        return openAi(res, [text], { finish: text === HALF ? 'length' : 'stop' });
      });
      const { request, seen } = asking('');
      const done = engine(account(server)).code(request);
      if (draft === HALF) await assert.rejects(done, /stops early/);
      else await done;
      assert.equal(server.chats().length, asked);
      assert.match(seen.text, draft === HALF ? /for n in$/ : /return max/);
      assert.ok(!seen.log.includes('fixed') && !seen.log.includes('checked'), String(seen.log));
    }
  });

  test('a screen read almost to its end is still worth solving', async () => {
    const server = await company((req, res) =>
      isReading(req) ? openAi(res, ['Find the best'], { finish: 'length' }) : openAi(res, [WHOLE]),
    );
    const { request, seen } = asking('');
    await engine(account(server)).code(request);
    assert.match(seen.problem, /^Find the best\n\(the rest could not be read\)$/);
    assert.match(seen.text, /return max/);
  });

  test('a summary keeps what there is and says that it stops', async () => {
    const server = await company((_req, res) =>
      openAi(res, ['It went well'], { finish: 'length' }),
    );
    const { request, seen } = asking('');
    await engine(account(server)).summary({ ...request, record: 'Asked: why?' });
    assert.match(seen.text, /^It went well\s+\(It got too long and stops here\.\)$/m);
  });
});

test('what is written down is the kind of trouble, never what was asked', async () => {
  const logs = [[], []];
  const server = await company((req, res) =>
    json(res, 400, {
      error: {
        type: 'invalid_request_error',
        code: 'content_too_odd',
        message: `Cannot take: ${req.body.messages[1].content}`,
      },
    }),
  );
  const asks = logs.map((log) => {
    const { request } = asking('Why did Priya leave Lumen Pay?');
    return new AiEngine(
      () => [account(server)],
      (event, data) => log.push([event, data]),
    ).answer(request);
  });
  await Promise.all(asks.map((ask) => assert.rejects(ask)));
  for (const log of logs) {
    const said = JSON.stringify(log);
    assert.match(said, /request HTTP 400 invalid_request_error content_too_odd/);
    assert.ok(!/Priya|Cannot take/.test(said), said);
  }
  // Two at a time, each with its own.
  assert.equal(logs[0].length, logs[1].length);
});

describe('Claude', () => {
  test('another Claude model steps in when a safety check stops this one, unless that is refused', async () => {
    let refuse = false;
    const server = await company((req, res) =>
      refuse && req.body.fallbacks
        ? json(res, 400, { error: { message: 'fallbacks: Extra inputs are not permitted' } })
        : claude(res, ['• Hello.\n']),
    );
    const main = account(server, { vendor: 'anthropic', answer: 'claude-fable-5-2' });
    const request = { user: 'Hi', maxTokens: 100, temperature: 0, effort: 'none' };
    const signal = new AbortController().signal;
    assert.equal(await completeOnce(main, 'claude-fable-5-2', request, signal), '• Hello.');
    const [first] = server.chats();
    assert.equal(first.body.fallbacks, 'default');
    assert.equal(first.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
    // It cannot stop thinking, so it is not asked to.
    assert.equal(first.body.thinking, undefined);
    assert.deepEqual(first.body.output_config, { effort: 'low' });
    refuse = true;
    assert.equal(await completeOnce(main, 'claude-fable-5-2', request, signal), '• Hello.');
    assert.equal(server.chats().at(-1).headers['anthropic-beta'], undefined);
    // Haiku has no stand-in.
    await completeOnce(main, 'claude-haiku-5-5', request, signal);
    assert.equal(server.chats().at(-1).body.fallbacks, undefined);
    assert.deepEqual(server.chats().at(-1).body.thinking, { type: 'disabled' });
  });
});

describe('what an answer cost', () => {
  const request = {
    system: 'S'.repeat(300),
    user: 'Q'.repeat(300),
    maxTokens: 100,
    temperature: 0,
    effort: 'low',
  };
  const signal = new AbortController().signal;

  test('is what the company says it used', async () => {
    const uses = [];
    const groq = await company((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":"stop"}]}\n\n');
      res.end(
        'data: {"choices":[],"usage":{"prompt_tokens":120,"completion_tokens":30}}\n\ndata: [DONE]\n\n',
      );
    });
    await completeOnce(account(groq), 'openai/gpt-oss-120b', request, signal, {
      onUse: (u) => uses.push(u),
    });
    assert.deepEqual(groq.chats()[0].body.stream_options, { include_usage: true });
    const anthropic = await company((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
      event({
        type: 'message_start',
        message: { usage: { input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 1 } },
      });
      event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } });
      event({
        type: 'message_delta',
        delta: { stop_reason: 'end_turn' },
        usage: { output_tokens: 50 },
      });
      event({ type: 'message_stop' });
      res.end();
    });
    const main = account(anthropic, { vendor: 'anthropic' });
    await completeOnce(main, 'claude-fable-5-2', request, signal, { onUse: (u) => uses.push(u) });
    assert.deepEqual(
      uses.map(({ model, input, output, estimated }) => [model, input, output, estimated]),
      [
        ['openai/gpt-oss-120b', 120, 30, false],
        ['claude-fable-5-2', 200, 50, false],
      ],
    );
    assert.equal(costMicro(uses[1]), 200 * 8 + 50 * 40);
  });

  test('is guessed, on the high side, for a request that was cancelled or cut off', async () => {
    const uses = [];
    const abort = new AbortController();
    const slow = await company(() => wait(5_000));
    setTimeout(() => abort.abort(), 50);
    await assert.rejects(
      completeOnce(account(slow), 'm', request, abort.signal, { onUse: (u) => uses.push(u) }),
    );
    assert.equal(uses.length, 1);
    assert.equal(uses[0].estimated, true);
    assert.ok(uses[0].input >= 200 && uses[0].output >= 300);
  });

  test('includes the request that lost the race, and not one that was refused', async () => {
    const uses = [];
    const hanging = await company(() => wait(5_000));
    const good = await company((_req, res) => openAi(res, ['• Hi\n']));
    const refusing = await company((_req, res) =>
      json(res, 401, { error: { message: 'bad key' } }),
    );
    const run = (accounts) =>
      ask({
        accounts,
        role: 'answer',
        request,
        timeoutMs: 8_000,
        hedge: true,
        signal,
        onText: () => {},
        onUse: (use) => uses.push(use.estimated),
      });
    await run([account(hanging), account(good)]);
    await wait(50);
    assert.deepEqual(uses.sort(), [true, true]);
    uses.length = 0;
    await run([account(refusing), account(good)]);
    await wait(50);
    assert.equal(uses.length, 1);
  });

  test('a model nobody has a price for counts as the dearest', () => {
    assert.deepEqual(priceOf('something-new'), { input: 10, output: 50 });
    assert.deepEqual(priceOf('anthropic/claude-haiku-5.5'), { input: 0.1, output: 0.5 });
    assert.deepEqual(priceOf('gpt-6.1-terra'), { input: 1, output: 5 });
  });
});

describe('Qwen on Groq', () => {
  const QWEN = 'qwen/qwen3.8-27b';
  const onGroq = (server, answer = QWEN) => account(server, { vendor: 'groq', answer });
  const sentFor = async (question, model) => {
    const server = await company((_req, res) => openAi(res, ['• Fine.\n']));
    const { request } = asking(question);
    await engine(onGroq(server, model)).answer(request);
    return server.chats()[0].body;
  };

  test('it thinks only as long as the question needs', async () => {
    const [aboutUser, knowledge, sum] = await Promise.all(
      ['Tell me about yourself.', 'What is sepsis?', 'What is 17 percent of 350?'].map((question) =>
        sentFor(question),
      ),
    );
    assert.equal(aboutUser.reasoning_effort, 'none');
    assert.equal(knowledge.reasoning_effort, 'low');
    assert.equal(sum.reasoning_effort, 'medium');
    // Its thoughts are not sent along, and it does not think with its words nailed down.
    assert.equal(aboutUser.reasoning_format, undefined);
    assert.equal(knowledge.reasoning_format, 'hidden');
    assert.equal(aboutUser.temperature, 0.25);
    assert.equal(knowledge.temperature, 0.6);
  });

  test('others keep the settings they are used to', async () => {
    const body = await sentFor('Tell me about yourself.', 'openai/gpt-oss-120b');
    assert.equal(body.reasoning_effort, 'low');
    assert.equal(body.reasoning_format, undefined);
    assert.equal(body.temperature, 0.25);
  });

  test('code is worked out with some thought, not with as much as there is', async () => {
    const server = await company((_req, res) => openAi(res, ['x = 1\n']));
    const { request } = asking('');
    await engine(onGroq(server)).code(request);
    const solving = server.chats().find((req) => req.body.max_tokens === 16_000);
    assert.equal(solving.body.reasoning_effort, 'medium');
  });

  test('it is not asked twice for being quiet while it thinks', async () => {
    const server = await company((_req, res) => openAi(res, ['• Fine.\n'], { delay: 300 }));
    const second = { hedge: { models: /gpt-oss/, ms: 100 } };
    const run = async (model) => {
      const asked = onGroq(server, model);
      const { request } = asking('What is sepsis?');
      const before = server.chats().length;
      await engine({ ...asked, vendor: { ...asked.vendor, ...second } }).answer(request);
      return server.chats().length - before;
    };
    assert.equal(await run(QWEN), 1);
    assert.equal(await run('openai/gpt-oss-120b'), 2);
  });
});

describe('what a company has of its own', () => {
  test('a key that may not have a setting does without it, and only that key', async () => {
    const server = await company((req, res) =>
      req.body.service_tier && req.headers.authorization === 'Bearer free'
        ? json(res, 400, { error: { message: '`service_tier` is not available on this plan' } })
        : openAi(res, ['fine']),
    );
    const with_ = (key) => ({
      ...account(server),
      key,
      vendor: {
        ...VENDORS.custom,
        extra: [{ models: /./, fields: { service_tier: 'auto' }, unless: /service_tier/ }],
      },
    });
    const say = (key) =>
      completeOnce(
        with_(key),
        'small',
        { user: 'Hello', maxTokens: 10, temperature: 0, effort: 'none', kind: 'raw' },
        AbortSignal.timeout(3_000),
      );
    for (const key of ['free', 'free', 'paid']) assert.equal(await say(key), 'fine');
    assert.deepEqual(
      server.chats().map(({ body }) => body.service_tier),
      ['auto', undefined, undefined, 'auto'],
    );
  });

  test('no room at this moment is a reason to ask the next one', () => {
    const full = classifyHttp(498, '{"error":{"code":"capacity_exceeded"}}');
    assert.equal(full.kind, 'overloaded');
  });

  test('OpenRouter is asked about the key itself, and says what its models cost', async () => {
    let left = 12.5;
    const server = await company((req, res) => {
      if (req.headers.authorization !== 'Bearer good') {
        if (req.path === '/key') return json(res, 401, { error: { message: 'User not found.' } });
      } else if (req.path === '/key') return json(res, 200, { data: { limit_remaining: left } });
      json(res, 200, {
        data: [
          { id: 'maker/big', pricing: { prompt: '0.000003', completion: '0.000012' } },
          { id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } },
        ],
      });
    });
    const key = (value) => ({ ...account(server, { vendor: 'openrouter' }), key: value });
    assert.deepEqual(await listModels(key('good')), ['maker/big', 'openrouter/auto']);
    assert.equal(await keyCredit(key('good')), 12.5);
    const price = priceOf('maker/big', 'openrouter');
    assert.equal(Math.round(price.input), 3);
    assert.equal(Math.round(price.output), 12);
    assert.equal(answerPrice('maker/big'), null);
    assert.deepEqual(priceOf('openrouter/auto', 'openrouter'), { input: 10, output: 50 });
    // Its list can be read by anybody, so the list alone proves nothing.
    await assert.rejects(listModels(key('taken back')), { kind: 'auth' });
    left = 0;
    await assert.rejects(listModels(key('good')), { kind: 'billing' });
  });

  test('what a company says a request cost is what it cost', async () => {
    const uses = [];
    const server = await company((_req, res) =>
      json(res, 200, {
        choices: [{ message: { content: 'fine' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1_000, completion_tokens: 100, cost: 0.0042 },
      }),
    );
    await completeOnce(
      account(server, { vendor: 'openrouter' }),
      'maker/unknown',
      { user: 'Hello', maxTokens: 10, temperature: 0, effort: 'none', kind: 'raw' },
      AbortSignal.timeout(3_000),
      { onUse: (use) => uses.push(costMicro(use)) },
    );
    assert.deepEqual(uses, [4_200]);
  });
});

describe('run by the service', () => {
  test('an app that can only add text gets the reply as it is, and no check', async () => {
    const server = await company((_req, res) =>
      openAi(res, ['• I have run it for years.\n• I would start small.\n']),
    );
    const { request, seen } = asking('Have you used Kubernetes in production?');
    await engine(account(server), { plain: true }).answer(request);
    assert.equal(seen.text, '• I have run it for years.\n• I would start small.\n');
    const sum = asking('What is 17 times 23?');
    await engine(account(server), { plain: true }).answer(sum.request);
    assert.equal(server.chats().length, 2);
  });

  test('at a limit it says so at once: advice about keys is not for its users', async () => {
    const server = await company((_req, res) =>
      json(res, 429, { error: { message: 'Rate limit reached' } }, { 'retry-after': '3' }),
    );
    const { request, seen } = asking('What is a mutex?');
    const started = Date.now();
    await assert.rejects(engine(account(server), { service: true }).answer(request), (error) => {
      assert.equal(error.kind, 'rate');
      return true;
    });
    assert.ok(Date.now() - started < 2_000);
    assert.doesNotMatch(seen.text, /key/);
  });

  test('only a quick company is asked whether somebody has finished speaking', async () => {
    const server = await company((_req, res) => openAi(res, ['NO']));
    const signal = new AbortController().signal;
    const slow = engine(account(server), { service: true });
    assert.deepEqual(await slow.classify('so the', signal), { complete: true, source: 'timeout' });
    assert.equal(server.chats().length, 0);
    const quick = engine(account(server, { vendor: 'groq' }), { service: true });
    assert.deepEqual(await quick.classify('so the', signal), { complete: false, source: 'ai' });
  });
});

test('models have the names people use, the newest first in the menu', () => {
  for (const [id, name] of [
    ['claude-fable-5-2', 'Fable 5.2'],
    ['claude-haiku-4-5-20251001', 'Haiku 4.5'],
    ['anthropic/claude-opus-5.6', 'Opus 5.6'],
    ['gpt-6.1-terra', 'GPT-6.1 Terra'],
    ['gemini-4-neon', 'Gemini 4 Neon'],
    ['openai/gpt-oss-120b', 'GPT-OSS 120B'],
    ['qwen/qwen3.8-27b', 'Qwen 3.8 27B'],
    ['qwen-3-32b', 'Qwen 3 32B'],
    ['gemini-flash-lite-latest', 'gemini-flash-lite-latest'],
    ['gpt-4o', 'gpt-4o'],
  ])
    assert.equal(modelName(id), name);
  assert.deepEqual(
    modelMenu(VENDORS.anthropic, [
      'claude-fable-5-1',
      'claude-opus-5-5',
      'claude-opus-5-6',
      'claude-fable-5-2',
    ]),
    ['claude-opus-5-6', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-fable-5-1'],
  );
  assert.deepEqual(modelMenu(VENDORS.anthropic, []), []);
});
test('what an answer costs is only said where the price is known', () => {
  assert.equal(answerPrice('claude-fable-5-2'), 0.05);
  assert.equal(answerPrice('openai/gpt-oss-120b'), 0.001);
  assert.equal(answerPrice('somebody-else-7'), null);
});

test('which models are strong, and which are cheap to look with', () => {
  for (const model of [
    'claude-fable-5-2',
    'claude-opus-5-6',
    'anthropic/claude-sonnet-5.6',
    'gpt-6.2-astra',
    'gpt-6-sol',
    'openai/gpt-6.1-terra',
    'gpt-5.5',
    'gemini-4-carbon',
    'gemini-3.1-pro-preview',
    'grok-4.7',
  ])
    assert.ok(isStrong(model), model);
  for (const model of [
    'openai/gpt-oss-120b',
    'claude-haiku-5-5',
    'gpt-6-luna',
    'gpt-4o',
    'gemini-3.8-flash',
    'qwen/qwen3.8-27b',
    'grok-4.3',
    'mistral-large-latest',
  ])
    assert.ok(!isStrong(model), model);
  assert.deepEqual(cheapEyes(['claude-opus-5-6', 'claude-haiku-5-5']), [
    'claude-haiku-5-5',
    'claude-opus-5-6',
  ]);
});
