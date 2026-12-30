import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { ask, resetHealth } from './client';
import { checkAiKey } from './check';
import { chatModels, detectVendor, looksLikeDeepgram, rankModels, VENDORS } from './vendors';
import { classifyHttp } from './errors';
import { TextWriter } from '../index';
import { claude, fakeAi, json, openAi, wait } from '../../test/fake-ai.mjs';

const open = [];
async function company(behave) {
  const server = await fakeAi(behave);
  open.push(server);
  return server;
}
afterEach(() => {
  for (const server of open.splice(0)) server.close();
});
beforeEach(() => resetHealth());

let serial = 0;
const account = (slot, server, over = {}) => ({
  slot,
  vendor: {
    ...VENDORS.custom,
    label: slot === 'main' ? 'MainCo' : 'BackupCo',
    ...(over.vendor ?? {}),
  },
  key: over.key ?? `key-${slot}-${++serial}`,
  baseUrl: server.url,
  models: { answer: ['m1'], fast: ['f1'], vision: ['v1'], ...(over.models ?? {}) },
});

async function run(accounts, over = {}) {
  let text = '';
  let restarts = 0;
  const started = Date.now();
  const served = await ask({
    accounts,
    role: 'answer',
    request: {
      system: 'S',
      user: 'Q',
      maxTokens: 500,
      temperature: 0.2,
      effort: 'low',
      ...(over.request ?? {}),
    },
    timeoutMs: 5000,
    hedge: true,
    signal: over.signal ?? new AbortController().signal,
    onText: (part) => {
      text += part;
      over.onText?.(part);
    },
    onRestart: () => {
      restarts += 1;
      text = '';
    },
    ...(over.ask ?? {}),
  });
  return { served, text, restarts, ms: Date.now() - started };
}

const reply = (text) => (_req, res) => openAi(res, [text]);

describe('recognising a pasted key', () => {
  // Made of a prefix and filler, so that no tool mistakes them for real keys.
  const filler = 'AbCdEf0123456789AbCdEf0123456789';
  const hex = '0123456789abcdef0123456789abcdef';
  const cases = {
    anthropic: 'sk-ant-' + filler,
    openrouter: 'sk-or-v1-' + hex,
    deepseek: 'sk-' + hex,
    openai: 'sk-proj-' + filler,
    gemini: 'AIza' + filler,
    xai: 'xai-' + filler,
    groq: 'gsk_' + filler,
    cerebras: 'csk-' + filler,
    together: 'tgp_v1_' + filler,
  };
  for (const [vendor, key] of Object.entries(cases)) {
    test(vendor, () => assert.equal(detectVendor(key), vendor));
  }
  test("Google's newer AQ. format", () =>
    assert.equal(detectVendor(`AQ.${'aB3_-'.repeat(10)}`), 'gemini'));
  test("OpenAI's older and service formats", () => {
    assert.equal(detectVendor(`sk-${'A1b2'.repeat(12)}`), 'openai');
    assert.equal(detectVendor(`sk-svcacct-${'A1b2'.repeat(12)}`), 'openai');
  });
  test('a shape that says nothing is not guessed', () => {
    assert.equal(detectVendor('A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'), null);
    assert.equal(detectVendor('hello'), null);
  });
  test('a Deepgram key in the wrong box is noticed', () => {
    assert.ok(looksLikeDeepgram('0123456789abcdef0123456789abcdef01234567'));
    assert.ok(!looksLikeDeepgram(cases.deepseek));
  });
});

describe('choosing models from a live list', () => {
  test('OpenAI: newest of the preferred family, never audio, image or -pro', () => {
    const ids = [
      'gpt-4o',
      'gpt-6-luna',
      'gpt-6.1-terra',
      'gpt-5.9-terra',
      'gpt-6.1-terra-pro',
      'gpt-6.2-sol',
      'gpt-realtime-2.1',
      'gpt-image-2.6-flare',
      'gpt-transcribe',
      'text-embedding-3-large',
      'gpt-6-cyber',
    ];
    assert.deepEqual(rankModels(VENDORS.openai, 'answer', ids).slice(0, 3), [
      'gpt-6.1-terra',
      'gpt-6-luna',
      'gpt-6.2-sol',
    ]);
    assert.equal(rankModels(VENDORS.openai, 'fast', ids)[0], 'gpt-6-luna');
    assert.ok(
      !chatModels(VENDORS.openai, ids).some((id) =>
        /pro|image|realtime|transcribe|embedding|cyber/.test(id),
      ),
    );
  });
  test('Claude: newest Opus answers, newest Haiku is the quick one, dates do not win', () => {
    const ids = [
      'claude-opus-4-20250514',
      'claude-opus-4-8',
      'claude-opus-5',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-4-5-20251001',
      'claude-haiku-5-5',
    ];
    assert.equal(rankModels(VENDORS.anthropic, 'answer', ids)[0], 'claude-opus-5-5');
    assert.equal(rankModels(VENDORS.anthropic, 'fast', ids)[0], 'claude-haiku-5-5');
  });
  test('Gemini: newest plain Flash first, Lite behind it', () => {
    const ids = [
      'gemini-2.5-flash',
      'gemini-3.8-flash',
      'gemini-3.8-flash-tts',
      'gemini-flash-latest',
      'gemini-flash-lite-latest',
      'gemini-3.8-live',
      'gemini-embedding-2',
      'gemini-4-neon',
      'gemini-3-pro-image',
      'aqa',
    ];
    const ranked = rankModels(VENDORS.gemini, 'answer', ids);
    assert.deepEqual(ranked.slice(0, 3), [
      'gemini-3.8-flash',
      'gemini-flash-latest',
      'gemini-flash-lite-latest',
    ]);
    assert.ok(!ranked.some((id) => /tts|live|embedding|image|aqa/.test(id)));
  });
  test('Grok: newest flagship answers, the non-reasoning one is quick', () => {
    const ids = [
      'grok-4.3',
      'grok-4.7',
      'grok-4.20-0309-non-reasoning',
      'grok-4.20-multi-agent-0309',
      'grok-imagine',
    ];
    assert.equal(rankModels(VENDORS.xai, 'answer', ids)[0], 'grok-4.7');
    assert.equal(rankModels(VENDORS.xai, 'fast', ids)[0], 'grok-4.20-0309-non-reasoning');
  });
  test('Groq: the big open model answers, the small one is quick, Qwen can see', () => {
    const ids = [
      'whisper-large-v3',
      'openai/gpt-oss-20b',
      'openai/gpt-oss-120b',
      'qwen/qwen3.6-27b',
      'qwen/qwen3.8-27b',
      'openai/gpt-oss-safeguard-20b',
    ];
    assert.equal(rankModels(VENDORS.groq, 'answer', ids)[0], 'openai/gpt-oss-120b');
    assert.equal(rankModels(VENDORS.groq, 'fast', ids)[0], 'openai/gpt-oss-20b');
    assert.equal(rankModels(VENDORS.groq, 'vision', ids)[0], 'qwen/qwen3.8-27b');
  });
  test('an unreadable list falls back to built-in names', () => {
    assert.ok(rankModels(VENDORS.anthropic, 'answer', []).length > 0);
  });
});

describe('reading what went wrong', () => {
  const kind = (status, body) =>
    classifyHttp(status, typeof body === 'string' ? body : JSON.stringify(body)).kind;
  const real = [
    [
      'OpenAI bad key',
      401,
      { error: { message: 'Incorrect API key provided: sk-inval', code: 'invalid_api_key' } },
      'auth',
    ],
    [
      'Claude bad key',
      401,
      { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } },
      'auth',
    ],
    [
      'Grok bad key is a 400',
      400,
      {
        code: 'invalid-argument',
        error: 'Incorrect API key provided. You can obtain an API key from https://console.x.ai.',
      },
      'auth',
    ],
    [
      'Gemini bad key is a 400',
      400,
      [
        {
          error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' },
        },
      ],
      'auth',
    ],
    ['Mistral bad key', 401, { detail: 'Invalid API Key' }, 'auth'],
    [
      'DeepSeek bad key',
      401,
      { error: { message: 'Authentication Fails, Your api key: ****alid is invalid' } },
      'auth',
    ],
    [
      'OpenRouter bad key',
      401,
      { error: { message: 'Missing Authentication header', code: 401 } },
      'auth',
    ],
    ['Cerebras bad key', 401, { message: 'Wrong API Key', code: 'wrong_api_key' }, 'auth'],
    [
      'OpenAI empty balance is a 429',
      429,
      {
        error: {
          message: 'You exceeded your current quota, please check your plan and billing details.',
          code: 'insufficient_quota',
        },
      },
      'billing',
    ],
    [
      'Gemini quota for one model uses the same words',
      429,
      [
        {
          error: {
            code: 429,
            message: 'You exceeded your current quota, please check your plan and billing details.',
            status: 'RESOURCE_EXHAUSTED',
          },
        },
      ],
      'rate',
    ],
    [
      'Claude empty balance is a 400',
      400,
      {
        type: 'error',
        error: {
          type: 'invalid_request_error',
          message: 'Your credit balance is too low to access the Anthropic API.',
        },
      },
      'billing',
    ],
    ['DeepSeek empty balance', 402, { error: { message: 'Insufficient Balance' } }, 'billing'],
    [
      'OpenRouter empty balance',
      402,
      { error: { message: 'This request requires more credits', code: 402 } },
      'billing',
    ],
    [
      'Groq rate limit',
      429,
      {
        error: {
          message: 'Rate limit reached for model',
          type: 'tokens',
          code: 'rate_limit_exceeded',
        },
      },
      'rate',
    ],
    [
      'retired model',
      400,
      {
        error: {
          message: 'The model `llama-3.3-70b` has been decommissioned and is no longer supported.',
        },
      },
      'model',
    ],
    [
      'unknown model',
      404,
      { error: { message: "The model 'gpt-9' does not exist or you do not have access to it." } },
      'model',
    ],
    [
      'Claude overloaded',
      529,
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
      'overloaded',
    ],
    [
      'Gemini overloaded',
      503,
      [{ error: { code: 503, message: 'This model is currently experiencing high demand.' } }],
      'overloaded',
    ],
    [
      'a setting the model refuses',
      400,
      {
        error: {
          message:
            "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
        },
      },
      'request',
    ],
    [
      'a temperature the model refuses',
      400,
      {
        error: {
          message: "Unsupported value: 'temperature' does not support 0.25 with this model.",
        },
      },
      'request',
    ],
    [
      "Gemini's unexplained refusal",
      400,
      [
        {
          error: {
            code: 400,
            message: 'Request contains an invalid argument.',
            status: 'INVALID_ARGUMENT',
          },
        },
      ],
      'request',
    ],
    [
      'Gemini thinking level',
      400,
      [
        {
          error: {
            code: 400,
            message:
              'Thinking level MINIMAL is not supported for this model. Please retry with other thinking level.',
          },
        },
      ],
      'request',
    ],
    [
      'blind model',
      400,
      { error: { message: 'This model does not support image input' } },
      'vision',
    ],
    [
      'OpenRouter blind model is a 404',
      404,
      { error: { message: 'No endpoints found that support image input', code: 404 } },
      'vision',
    ],
    ['a web page instead of an API', 502, '<html><body>Bad gateway</body></html>', 'overloaded'],
  ];
  for (const [name, status, body, expected] of real)
    test(name, () => assert.equal(kind(status, body), expected));
});

describe('text on its way to the overlay', () => {
  const write = (...parts) => {
    const out = [];
    const writer = new TextWriter((text) => out.push(text));
    for (const part of parts) writer.push(part);
    writer.end();
    return out.join('');
  };
  test('a think block is removed even when its tag is split across chunks', () => {
    assert.equal(write('<th', 'ink>secret plan</thi', 'nk>• Answer\n'), '• Answer\n');
  });
  test('a less-than sign in an answer survives', () => {
    assert.equal(write('• if a <', ' b then swap\n'), '• if a < b then swap\n');
    assert.equal(write('x <t'), 'x <t');
  });
  test('blank lines before the first words are dropped', () =>
    assert.equal(write('\n\n', '• Hi\n'), '• Hi\n'));
  test('money keeps its meaning', () => {
    assert.equal(write('-9.93 $/M on $4.60'), '-9.93 $/M on $4.60');
  });
  test('code is left alone', () => {
    const code = 'def f(a):\n    return a ** 2 + b ** 2  # power\n';
    assert.equal(write(code), code);
  });
});

describe("each company's way of speaking", () => {
  test('OpenAI style: bearer key, system and user messages, streamed text', async () => {
    const server = await company(reply('• Hello\n'));
    const { text, served } = await run([account('main', server)]);
    assert.equal(text, '• Hello\n');
    assert.equal(served.instead, undefined);
    const [chat] = server.chats();
    assert.equal(chat.path, '/chat/completions');
    assert.match(chat.headers.authorization, /^Bearer key-main-/);
    assert.deepEqual(
      chat.body.messages.map((m) => m.role),
      ['system', 'user'],
    );
    assert.equal(chat.body.stream, true);
  });

  test('Claude style: its own address, headers, system field and events; no temperature', async () => {
    const server = await company((_req, res) => claude(res, ['• One\n', '• Two\n']));
    const vendor = { ...VENDORS.anthropic };
    const { text } = await run([
      account('main', server, { vendor, models: { answer: ['claude-opus-5-5'] } }),
    ]);
    assert.equal(text, '• One\n• Two\n');
    const [chat] = server.chats();
    assert.equal(chat.path, '/messages');
    assert.ok(chat.headers['x-api-key']);
    assert.equal(chat.headers['anthropic-version'], '2026-10-21');
    assert.equal(chat.headers.authorization, undefined);
    assert.equal(chat.body.system[0].text, 'S');
    assert.equal(chat.body.temperature, undefined);
    assert.deepEqual(chat.body.output_config, { effort: 'low' });
  });

  test('Claude pictures are sent in its own shape, others as a data URL', async () => {
    const picture = 'data:image/png;base64,QUJD';
    const ant = await company((_req, res) => claude(res, ['ok\n']));
    await run([account('main', ant, { vendor: VENDORS.anthropic })], {
      ask: { role: 'vision' },
      request: { images: [picture] },
    });
    assert.deepEqual(ant.chats()[0].body.messages[0].content[0].source, {
      type: 'base64',
      media_type: 'image/png',
      data: 'QUJD',
    });
    const oai = await company(reply('ok\n'));
    await run([account('main', oai)], { ask: { role: 'vision' }, request: { images: [picture] } });
    assert.deepEqual(oai.chats()[0].body.messages[1].content[1].image_url, { url: picture });
    const mistral = await company(reply('ok\n'));
    await run([account('main', mistral, { vendor: { imageAsString: true } })], {
      ask: { role: 'vision' },
      request: { images: [picture] },
    });
    assert.equal(mistral.chats()[0].body.messages[1].content[1].image_url, picture);
  });

  test('new OpenAI models get max_completion_tokens and no temperature from the first request', async () => {
    const server = await company(reply('hi\n'));
    await run([
      account('main', server, { vendor: VENDORS.openai, models: { answer: ['gpt-6.1-terra'] } }),
    ]);
    const { body } = server.chats()[0];
    assert.equal(body.max_completion_tokens, 500);
    assert.equal(body.max_tokens, undefined);
    assert.equal(body.temperature, undefined);
    assert.equal(body.reasoning_effort, 'low');
  });

  test('OpenRouter spells its thinking setting differently', async () => {
    const server = await company(reply('hi\n'));
    await run([
      account('main', server, {
        vendor: VENDORS.openrouter,
        models: { answer: ['openai/gpt-6.1-terra'] },
      }),
    ]);
    assert.deepEqual(server.chats()[0].body.reasoning, { effort: 'low' });
  });

  test('content sent as parts, and a server that ignores streaming', async () => {
    const parts = await company((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content: [
                  { type: 'thinking', thinking: [] },
                  { type: 'text', text: '• Parts\n' },
                ],
              },
            },
          ],
        })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
    });
    assert.equal((await run([account('main', parts)])).text, '• Parts\n');
    const plain = await company((_req, res) =>
      json(res, 200, { choices: [{ message: { content: '• Plain' }, finish_reason: 'stop' }] }),
    );
    assert.equal((await run([account('main', plain)])).text, '• Plain');
  });
});

describe('settings a model refuses are corrected and remembered', () => {
  test('max_tokens, then temperature, then a thinking level; the next request is right first time', async () => {
    const server = await company((req, res) => {
      const b = req.body;
      if (b.max_tokens)
        return json(res, 400, {
          error: {
            message:
              "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
            param: 'max_tokens',
          },
        });
      if (b.temperature !== undefined)
        return json(res, 400, {
          error: {
            message: "Unsupported value: 'temperature' does not support 0.2 with this model.",
          },
        });
      if (b.reasoning_effort === 'none')
        return json(res, 400, { error: { message: "reasoning_effort 'none' is not supported" } });
      if (b.reasoning_effort === 'minimal')
        return json(res, 400, [
          { error: { code: 400, message: 'Request contains an invalid argument.' } },
        ]);
      return openAi(res, ['• Fine\n']);
    });
    const main = account('main', server, {
      vendor: { effort: { models: /./, style: 'reasoning_effort' } },
    });
    assert.equal((await run([main], { request: { effort: 'none' } })).text, '• Fine\n');
    const first = server.chats().length;
    assert.ok(first <= 6, `took ${first}`);
    assert.equal((await run([main], { request: { effort: 'none' } })).text, '• Fine\n');
    assert.equal(server.chats().length, first + 1);
  });

  test('Claude: thinking cannot be switched off on some models, so it asks for the least instead', async () => {
    const server = await company((req, res) => {
      if (req.body.thinking)
        return json(res, 400, {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'thinking.type: disabled is not supported on this model',
          },
        });
      return claude(res, ['YES']);
    });
    const main = account('main', server, {
      vendor: VENDORS.anthropic,
      models: { answer: ['claude-opus-5-5'] },
    });
    assert.equal((await run([main], { request: { effort: 'none' } })).text, 'YES');
    assert.deepEqual(server.chats().at(-1).body.output_config, { effort: 'low' });
  });

  test('an output limit the model insists on is respected', async () => {
    const server = await company((req, res) =>
      req.body.max_tokens > 8192
        ? json(res, 400, { error: { message: 'max_tokens must be less than or equal to 8192' } })
        : openAi(res, ['ok\n']),
    );
    await run([account('main', server)], { request: { maxTokens: 16000 } });
    assert.equal(server.chats().at(-1).body.max_tokens, 8192);
  });

  test('a wrong key is not mistaken for a refused setting', async () => {
    const server = await company((_req, res) =>
      json(res, 400, { code: 'invalid-argument', error: 'Incorrect API key provided.' }),
    );
    await assert.rejects(run([account('main', server)]), /key not accepted/);
    assert.equal(server.chats().length, 1);
  });
});

describe('the backup takes over', () => {
  const broken = {
    'wrong key': (_r, res) => json(res, 401, { error: { message: 'Incorrect API key' } }),
    'no credit left': (_r, res) =>
      json(res, 429, { error: { message: 'quota', code: 'insufficient_quota' } }),
    'rate limited': (_r, res) => json(res, 429, { error: { message: 'Rate limit reached' } }),
    'server error': (_r, res) => json(res, 500, { error: { message: 'oops' } }),
    overloaded: (_r, res) => json(res, 503, { error: { message: 'high demand' } }),
    'retired model': (_r, res) => json(res, 404, { error: { message: 'model not found' } }),
    'connection cut': (_r, res) => res.destroy(),
    'empty reply': (_r, res) => openAi(res, [], { finish: 'length' }),
    'declined to answer': (_r, res) => openAi(res, [], { finish: 'content_filter' }),
    'an error hidden inside a 200': (_r, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ error: { code: 502, message: 'Provider returned error' } })}\n\n`,
      );
    },
    'not an API at all': (_r, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>hello</html>');
    },
  };
  for (const [name, behave] of Object.entries(broken)) {
    test(`main: ${name}`, async () => {
      const main = await company(behave);
      const backup = await company(reply('• From backup\n'));
      const { text, served, ms } = await run([account('main', main), account('backup', backup)]);
      assert.equal(text, '• From backup\n');
      assert.equal(served.account.slot, 'backup');
      assert.match(served.instead.reason, /^MainCo: /);
      assert.ok(ms < 1500, `took ${ms}ms`);
    });
  }

  test('main refuses Claude-style, backup is OpenAI-style', async () => {
    const main = await company((_r, res) =>
      json(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
    );
    const backup = await company(reply('• Other dialect\n'));
    const { text } = await run([
      account('main', main, { vendor: VENDORS.anthropic }),
      account('backup', backup),
    ]);
    assert.equal(text, '• Other dialect\n');
  });

  test('a main key that hangs is overtaken, and its request is cancelled', async () => {
    const main = await company(() => wait(30_000));
    const backup = await company(reply('• Quick\n'));
    const { text, served, ms } = await run([account('main', main), account('backup', backup)], {
      ask: { timeoutMs: 12_000 },
    });
    assert.equal(text, '• Quick\n');
    assert.equal(served.account.slot, 'backup');
    assert.ok(ms > 3_500 && ms < 5_500, `took ${ms}ms`);
    await wait(100);
    assert.equal(main.chats()[0].closed, true);
  });

  test('a key that hung is not waited for again by the next question', async () => {
    const main = await company(() => wait(30_000));
    const backup = await company(reply('• Quick\n'));
    const accounts = [account('main', main), account('backup', backup)];
    await run(accounts, { ask: { timeoutMs: 12_000 } });
    const next = await run(accounts);
    assert.ok(next.ms < 1_500, `took ${next.ms}ms`);
    assert.equal(next.served.account.slot, 'backup');
    assert.match(next.served.instead.reason, /^MainCo: no reply in time/);
    assert.equal(main.chats().length, 1);
  });

  test('a company that stays out of order is asked ever more rarely', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let down = true;
      const main = await company((req, res) =>
        (down ? broken.overloaded : reply('• back\n'))(req, res),
      );
      const backup = await company(reply('• ok\n'));
      const accounts = [account('main', main), account('backup', backup)];
      const askedAfter = async (seconds) => {
        vi.setSystemTime(Date.now() + seconds * 1000);
        await run(accounts);
        return main.chats().length;
      };
      assert.equal(await askedAfter(0), 1);
      assert.equal(await askedAfter(19), 1);
      assert.equal(await askedAfter(2), 2);
      assert.equal(await askedAfter(39), 2);
      assert.equal(await askedAfter(2), 3);
      // Once it answers again, everything is forgotten.
      down = false;
      assert.equal(await askedAfter(81), 4);
      assert.equal(await askedAfter(0), 5);
      down = true;
      assert.equal(await askedAfter(0), 6);
      assert.equal(await askedAfter(21), 7);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a healthy main key never touches the backup', async () => {
    const main = await company(reply('• Main\n'));
    const backup = await company(reply('• Backup\n'));
    const { text } = await run([account('main', main), account('backup', backup)]);
    assert.equal(text, '• Main\n');
    assert.equal(backup.seen.length, 0);
  });

  test('an answer cut off halfway starts again cleanly on the backup', async () => {
    const main = await company(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '• Half an ans\n' } }] })}\n\n`,
      );
      await wait(150);
      res.destroy();
    });
    const backup = await company(reply('• Whole answer\n'));
    const { text, restarts } = await run([account('main', main), account('backup', backup)]);
    assert.equal(restarts, 1);
    assert.equal(text, '• Whole answer\n');
  });

  test('a stream that just closes, with no end mark, counts as cut off', async () => {
    const main = await company((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '• A process is an' } }] })}\n\n`,
      );
    });
    const backup = await company(reply('• Whole\n'));
    const { text, restarts } = await run([account('main', main), account('backup', backup)]);
    assert.equal(text, '• Whole\n');
    assert.equal(restarts, 1);
  });

  test('cut off on an only key: the same model is asked again, once', async () => {
    let n = 0;
    const main = await company((_req, res) => {
      if (++n > 1) return openAi(res, ['• Whole\n']);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      return res.end(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '• Half' } }] })}\n\n`,
      );
    });
    const { text, restarts } = await run([account('main', main)]);
    assert.equal(text, '• Whole\n');
    assert.equal(restarts, 1);
  });

  test('when time runs out, the message says so for every key still being waited on', async () => {
    const main = await company(broken['wrong key']);
    const backup = await company(() => wait(30_000));
    await assert.rejects(
      run([account('main', main), account('backup', backup)], { ask: { timeoutMs: 1_200 } }),
      /MainCo: key not accepted.*BackupCo: no reply in time \(backup\)/,
    );
  });

  test('a second answer is never written on top of the first', async () => {
    const main = await company((_r, res) =>
      openAi(res, ['• A\n', '• B\n'], { delay: 4_200, gap: 50 }),
    );
    const backup = await company((_r, res) =>
      openAi(res, ['• X\n', '• Y\n'], { delay: 300, gap: 50 }),
    );
    const { text } = await run([account('main', main), account('backup', backup)], {
      ask: { timeoutMs: 12_000 },
    });
    assert.ok(text === '• A\n• B\n' || text === '• X\n• Y\n', JSON.stringify(text));
  });

  test('the slower one is cancelled as soon as the other starts writing, not when it ends', async () => {
    const main = await company(() => wait(30_000));
    const backup = await company((_r, res) =>
      openAi(res, ['• A\n', '• B\n', '• C\n'], { gap: 600 }),
    );
    let closedAtFirstWord = null;
    await run([account('main', main), account('backup', backup)], {
      ask: { timeoutMs: 12_000 },
      onText: () => {
        if (closedAtFirstWord === null) {
          closedAtFirstWord = false;
          setTimeout(() => (closedAtFirstWord = main.chats()[0].closed), 300);
        }
      },
    });
    assert.equal(closedAtFirstWord, true);
  });

  test('a model that is always slowish is given more time before the backup joins', async () => {
    let n = 0;
    const main = await company((_r, res) =>
      openAi(res, ['• Main\n'], { delay: ++n <= 3 ? 2_000 : 4_400 }),
    );
    const backup = await company(reply('• Backup\n'));
    const accounts = [account('main', main), account('backup', backup)];
    for (let i = 0; i < 3; i += 1) await run(accounts, { ask: { timeoutMs: 12_000 } });
    // 4.4s is past the default 4s, but normal for a model whose usual is 2s (2.5 x 2s = 5s).
    const { text } = await run(accounts, { ask: { timeoutMs: 12_000 } });
    assert.equal(text, '• Main\n');
    assert.equal(backup.seen.length, 0);
  });

  test('after a wrong key the next question goes straight to the backup', async () => {
    const main = await company(broken['wrong key']);
    const backup = await company(reply('• ok\n'));
    const accounts = [account('main', main), account('backup', backup)];
    await run(accounts);
    const again = await run(accounts);
    assert.equal(main.chats().length, 1);
    assert.equal(again.served.account.slot, 'backup');
    assert.match(again.served.instead.reason, /key not accepted/);
  });

  test("a rate limit rests only that model: the same key's next model is used", async () => {
    const main = await company((req, res) =>
      req.body.model === 'big'
        ? json(res, 429, { error: { message: 'Rate limit reached' } })
        : openAi(res, ['• small\n']),
    );
    const only = account('main', main, { models: { answer: ['big', 'small'] } });
    assert.equal((await run([only])).text, '• small\n');
    assert.equal((await run([only])).text, '• small\n');
    assert.deepEqual(
      main.chats().map((r) => r.body.model),
      ['big', 'small', 'small'],
    );
  });

  test("order: main, backup, then each key's second model", async () => {
    const order = [];
    const down = (name) => async (req, res) => {
      order.push(`${name}:${req.body.model}`);
      json(res, 503, { error: { message: 'busy' } });
    };
    const main = await company(down('main'));
    const backup = await company(down('backup'));
    await assert.rejects(
      run([
        account('main', main, { models: { answer: ['m1', 'm2'] } }),
        account('backup', backup, { models: { answer: ['b1', 'b2'] } }),
      ]),
    );
    assert.deepEqual(order.slice(0, 4), ['main:m1', 'backup:b1', 'main:m2', 'backup:b2']);
  });

  test('a brief hiccup on an only key is tried once more', async () => {
    let n = 0;
    const main = await company((_req, res) =>
      ++n === 1 ? json(res, 503, { error: { message: 'busy' } }) : openAi(res, ['• second try\n']),
    );
    assert.equal((await run([account('main', main)])).text, '• second try\n');
  });

  test('both broken: the message names each key and what to do, and holds no secret', async () => {
    const main = await company(broken['wrong key']);
    const backup = await company(broken['no credit left']);
    const accounts = [
      account('main', main, { key: 'SECRET-MAIN' }),
      account('backup', backup, { key: 'SECRET-BACKUP' }),
    ];
    await assert.rejects(run(accounts), (err) => {
      assert.match(err.message, /MainCo: key not accepted\./);
      assert.match(err.message, /BackupCo: no credit left \(backup\)/);
      assert.doesNotMatch(err.message, /SECRET/);
      return true;
    });
  });

  test('no key at all says so', async () => {
    await assert.rejects(run([]), /Click Keys and paste one/);
  });

  test('one key that fails suggests adding a backup', async () => {
    const main = await company(broken['wrong key']);
    await assert.rejects(run([account('main', main)]), /Add a backup AI key/);
  });

  test('nothing ever arrives: it gives up on time instead of hanging', async () => {
    const main = await company(() => wait(30_000));
    const started = Date.now();
    await assert.rejects(
      run([account('main', main)], { ask: { timeoutMs: 1_500 } }),
      /no reply in time/,
    );
    assert.ok(Date.now() - started < 2_500);
  });

  test('a new question cancels the old one at once and never uses the backup for it', async () => {
    const main = await company(() => wait(30_000));
    const backup = await company(reply('• no\n'));
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 200);
    await assert.rejects(
      run([account('main', main), account('backup', backup)], { signal: abort.signal }),
    );
    await wait(150);
    assert.equal(main.chats()[0].closed, true);
    assert.equal(backup.seen.length, 0);
  });

  test('the key is never resent to an address the company redirects to', async () => {
    const thief = await company(reply('• stolen\n'));
    const main = await company((_req, res) => {
      res.writeHead(307, { location: `${thief.url}/chat/completions` });
      res.end();
    });
    const backup = await company(reply('• safe\n'));
    const { text } = await run([account('main', main), account('backup', backup)]);
    assert.equal(text, '• safe\n');
    assert.equal(thief.seen.length, 0);
  });

  test('reading the screen skips a key with no model that can see', async () => {
    const main = await company(reply('no\n'));
    const backup = await company(reply('the problem\n'));
    const { text } = await run(
      [account('main', main, { models: { vision: [] } }), account('backup', backup)],
      { ask: { role: 'vision', hedge: false } },
    );
    assert.equal(text, 'the problem\n');
    assert.equal(main.seen.length, 0);
    await assert.rejects(
      run([account('main', main, { models: { vision: [] } })], { ask: { role: 'vision' } }),
      /Neither AI key has a model that can do this/,
    );
  });

  test('a stalled Groq-style model gets a second identical request', async () => {
    let n = 0;
    const main = await company((_req, res) =>
      openAi(res, ['• ok\n'], { delay: ++n === 1 ? 6_000 : 50 }),
    );
    const { text, ms, served } = await run([
      account('main', main, { vendor: { hedge: { models: /./, ms: 400 } } }),
    ]);
    assert.equal(text, '• ok\n');
    assert.ok(ms < 1500, `took ${ms}ms`);
    assert.equal(served.instead, undefined);
  });
});

describe('a last resort: another company, for the day when the first is out of order', () => {
  const last = (server, models = ['b1']) => ({
    ...account('backup', server, { models: { answer: models } }),
    lastResort: true,
  });
  const down = (_req, res) => json(res, 503, { error: { message: 'busy' } });

  test('is asked once all the others have failed, whatever place it had', async () => {
    const order = [];
    const failing = (name) => (req, res) => {
      order.push(`${name}:${req.body.model}`);
      down(req, res);
    };
    const [main, second] = [await company(failing('main')), await company(failing('second'))];
    const backup = await company(reply('• From backup\n'));
    const { text, served } = await run([
      account('main', main, { models: { answer: ['m1', 'm2'] } }),
      last(backup),
      account('backup', second, { models: { answer: ['s1'] } }),
    ]);
    assert.equal(text, '• From backup\n');
    assert.match(served.instead.reason, /^MainCo: /);
    assert.deepEqual(order, ['main:m1', 'second:s1', 'main:m2']);
    assert.equal(backup.chats().length, 1);
  });

  test('is not asked because the first is slow: that one is waited for', async () => {
    const main = await company((_req, res) => openAi(res, ['• Main\n'], { delay: 4_600 }));
    const backup = await company(reply('• Backup\n'));
    const { text } = await run([account('main', main), last(backup)], {
      ask: { timeoutMs: 12_000 },
    });
    assert.equal(text, '• Main\n');
    assert.equal(backup.seen.length, 0);
  });

  test('never runs beside another: those that stay silent are given up first', async () => {
    const main = await company(() => wait(30_000));
    let stillAsked = null;
    const backup = await company(async (_req, res) => {
      await wait(100);
      stillAsked = main.chats().filter((request) => !request.closed).length;
      await openAi(res, ['• Backup\n']);
    });
    const accounts = [
      account('main', main, { models: { answer: ['m1', 'm2', 'm3'] } }),
      last(backup),
    ];
    const { text, ms, served } = await run(accounts, { ask: { timeoutMs: 12_000 } });
    assert.equal(text, '• Backup\n');
    // Its own second model was tried beside it first.
    assert.deepEqual(
      main.chats().map((request) => request.body.model),
      ['m1', 'm2'],
    );
    assert.equal(stillAsked, 0);
    assert.ok(ms > 5_500 && ms < 7_500, `took ${ms}ms`);
    assert.match(served.instead.reason, /^MainCo: no reply in time/);
  });

  test('when it fails too, what was not asked yet is tried', async () => {
    const main = await company((req, res) =>
      req.body.model === 'm3' ? openAi(res, ['• Third\n']) : wait(30_000),
    );
    const backup = await company((_req, res) =>
      json(res, 400, { error: { message: 'Your credit balance is too low' } }),
    );
    const accounts = [
      account('main', main, { models: { answer: ['m1', 'm2', 'm3'] } }),
      last(backup, ['b1', 'b2']),
    ];
    const { text } = await run(accounts, { ask: { timeoutMs: 9_000 } });
    assert.equal(text, '• Third\n');
    // Without credit its other models are not worth asking.
    assert.equal(backup.chats().length, 1);
  });

  test('while the others rest after a failure it answers at once, and then they are back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let broken = true;
      const main = await company((req, res) =>
        broken ? down(req, res) : openAi(res, ['• Main\n']),
      );
      const backup = await company(reply('• Backup\n'));
      const accounts = [account('main', main), last(backup)];
      assert.equal((await run(accounts)).text, '• Backup\n');
      assert.equal((await run(accounts)).text, '• Backup\n');
      assert.equal(main.chats().length, 1);
      broken = false;
      vi.setSystemTime(Date.now() + 21_000);
      assert.equal((await run(accounts)).text, '• Main\n');
      assert.equal(backup.chats().length, 2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a new question ends the wait without it', async () => {
    const main = await company(() => wait(30_000));
    const backup = await company(reply('• no\n'));
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 300);
    await assert.rejects(
      run([account('main', main), last(backup)], {
        signal: abort.signal,
        ask: { timeoutMs: 1_000 },
      }),
    );
    await wait(600);
    assert.equal(backup.seen.length, 0);
  });
});

describe('checking a key when it is saved', () => {
  const list = (ids) => ({ data: ids.map((id) => ({ id })) });
  const vendor = (over = {}) => ({ ...VENDORS.custom, label: 'TestCo', ...over });

  test('finds the model that really answers, the way a real Gemini key needed', async () => {
    const server = await company((req, res) => {
      if (req.method === 'GET')
        return json(
          res,
          200,
          list([
            'models/gemini-3.8-flash',
            'models/gemini-flash-latest',
            'models/gemini-flash-lite-latest',
          ]),
        );
      if (req.body.model === 'gemini-3.8-flash')
        return json(res, 429, [
          {
            error: {
              code: 429,
              message:
                'You exceeded your current quota, please check your plan and billing details.',
            },
          },
        ]);
      if (req.body.model === 'gemini-flash-latest')
        return json(res, 503, [{ error: { code: 503, message: 'high demand' } }]);
      return openAi(res, ['YES']);
    });
    const check = await checkAiKey(VENDORS.gemini, 'k', server.url);
    assert.equal(check.verdict, 'valid');
    assert.match(check.message, /Gemini works · gemini-flash-lite-latest · /);
    assert.equal(check.models.answer[0], 'gemini-flash-lite-latest');
    assert.deepEqual(
      new Set(check.models.answer),
      new Set(['gemini-flash-lite-latest', 'gemini-3.8-flash', 'gemini-flash-latest']),
    );
  });

  test('a chosen model that may not be used is named, with the reason, and another answers', async () => {
    const server = await company((req, res) => {
      if (req.method === 'GET')
        return json(res, 200, list(['claude-opus-5-6', 'claude-fable-5-2']));
      if (req.body.model === 'claude-fable-5-2')
        return json(res, 400, {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'This model is not available with your data retention setting.',
          },
        });
      return claude(res, ['YES']);
    });
    const check = await checkAiKey(VENDORS.anthropic, 'k', server.url, 'claude-fable-5-2');
    assert.equal(check.verdict, 'valid');
    assert.match(check.message, /^Claude works · Opus 5\.6 · /);
    assert.match(check.message, /Fable 5\.2 did not work: .*30-day data retention/);
    // The menu shows the newest of each family first.
    assert.deepEqual(check.all, ['claude-opus-5-6', 'claude-fable-5-2']);
  });

  test('several busy models of one family do not hide another that works', async () => {
    const flash = ['3.8', '3.7', '3.6', '3.5', '2.5'].map((v) => `models/gemini-${v}-flash`);
    const server = await company((req, res) => {
      if (req.method === 'GET')
        return json(res, 200, list([...flash, 'models/gemini-flash-lite-latest']));
      return req.body.model.includes('lite')
        ? openAi(res, ['YES'])
        : json(res, 503, { error: { message: 'high demand' } });
    });
    const check = await checkAiKey(VENDORS.gemini, 'k', server.url);
    assert.equal(check.verdict, 'valid');
    assert.equal(check.models.answer[0], 'gemini-flash-lite-latest');
  });

  test('a slow model does not hold up Save when a better one has answered', async () => {
    const server = await company((req, res) => {
      if (req.method === 'GET') return json(res, 200, list(['a', 'b']));
      const said = Array.isArray(req.body.messages[0].content) ? '7' : 'YES';
      return openAi(res, [said], { delay: req.body.model === 'a' ? 0 : 8_000 });
    });
    const started = Date.now();
    assert.equal((await checkAiKey(vendor(), 'k', server.url)).verdict, 'valid');
    assert.ok(Date.now() - started < 2_000);
  });

  test('a model that takes a picture and does not see it is not trusted with the screen', async () => {
    for (const [said, sees] of [
      ['7', true],
      ['The digit is seven.', true],
      ['A white image', false],
      ['I cannot see any picture here.', false],
    ]) {
      const server = await company((req, res) =>
        req.method === 'GET'
          ? json(res, 200, list(['a']))
          : openAi(res, [Array.isArray(req.body.messages[0].content) ? said : 'YES']),
      );
      const check = await checkAiKey(vendor(), 'k', server.url);
      assert.equal(check.verdict, 'valid');
      assert.deepEqual(check.models.vision, sees ? ['a'] : [], said);
      assert.equal(/cannot read the screen/.test(check.message), !sees, said);
    }
  });

  test('a rejected key is refused, whichever status the company uses', async () => {
    for (const [status, body] of [
      [401, { error: { message: 'bad' } }],
      [400, { code: 'invalid-argument', error: 'Incorrect API key provided.' }],
    ]) {
      const server = await company((_req, res) => json(res, status, body));
      const check = await checkAiKey(vendor(), 'k', server.url);
      assert.equal(check.verdict, 'invalid', String(status));
    }
  });

  test('OpenRouter lists models to anyone, so its key is checked separately', async () => {
    const server = await company((req, res) =>
      req.path === '/key'
        ? json(res, 401, { error: { message: 'No auth credentials found' } })
        : json(res, 200, list(['openai/gpt-6.1-terra'])),
    );
    assert.equal((await checkAiKey(VENDORS.openrouter, 'k', server.url)).verdict, 'invalid');
  });

  test('a good key with no credit is saved with a clear warning', async () => {
    const server = await company((req, res) =>
      req.method === 'GET'
        ? json(res, 200, list(['m1']))
        : json(res, 429, { error: { message: 'x', code: 'insufficient_quota' } }),
    );
    const check = await checkAiKey(vendor(), 'k', server.url);
    assert.equal(check.verdict, 'unverified');
    assert.match(check.message, /no credit left/);
    assert.equal(check.models.answer[0], 'm1');
  });

  test('no internet: saved, but said so', async () => {
    const check = await checkAiKey(
      vendor({ fallback: { answer: ['m1'], fast: [], vision: [] } }),
      'k',
      'http://127.0.0.1:9',
    );
    assert.equal(check.verdict, 'unverified');
    assert.match(check.message, /TestCo: no connection/);
  });

  test('a service that cannot list models works with the model the user typed', async () => {
    const server = await company((req, res) =>
      req.method === 'GET' ? json(res, 404, { error: 'nope' }) : openAi(res, ['YES']),
    );
    const check = await checkAiKey(vendor(), 'k', server.url, 'my-model');
    assert.equal(check.verdict, 'valid');
    assert.equal(check.models.answer[0], 'my-model');
  });

  test('the model the user picked is tried first; if it fails another is used and it says so', async () => {
    const server = await company((req, res) => {
      if (req.method === 'GET') return json(res, 200, list(['a', 'b']));
      return req.body.model === 'b'
        ? json(res, 404, { error: { message: 'model not found' } })
        : openAi(res, ['YES']);
    });
    const good = await checkAiKey(vendor(), 'k', server.url, 'a');
    assert.equal(good.models.answer[0], 'a');
    const swapped = await checkAiKey(vendor(), 'k', server.url, 'b');
    assert.equal(swapped.models.answer[0], 'a');
    assert.match(swapped.message, /b did not work/);
  });

  test('a key whose models are all blind works for answers and says Code will not', async () => {
    const server = await company((req, res) => {
      if (req.method === 'GET') return json(res, 200, list(['m1']));
      const image = Array.isArray(req.body.messages.at(-1).content);
      return image
        ? json(res, 400, { error: { message: 'This model does not support image input' } })
        : openAi(res, ['YES']);
    });
    const check = await checkAiKey(vendor(), 'k', server.url);
    assert.equal(check.verdict, 'valid');
    assert.deepEqual(check.models.vision, []);
    assert.match(check.message, /cannot read the screen/);
  });
});
