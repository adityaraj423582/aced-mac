import { afterEach, beforeEach, expect, test } from 'vitest';
import { claude, fakeAi, json } from '../../../../packages/core/test/fake-ai.mjs';
import { AiEngine, resetHealth, VENDORS } from '@aced/core/ai';
import { ANSWERING, PLANS, type SavedKeys } from '../keys/keys';
import {
  FREE_BACKUP,
  interviewKeys,
  mayCost,
  menuFor,
  modelsFor,
  planOf,
  ServiceKeys,
} from './models';

const GROQ = 'gsk_0123456789abcdef';
const CLAUDE = 'sk-ant-0123456789abcdef';

test('the plan is the pack bought last, while it lasts', () => {
  expect(planOf(false, 'pro-sessions-v2')).toBe('trial');
  expect(planOf(true, 'pro-year-v1')).toBe('pro');
  expect(planOf(true, 'starter-sessions-v2')).toBe('starter');
  expect(planOf(true, undefined)).toBe('starter');
});

test('every plan gets the models its price card names, the newest of each', () => {
  const claude = [
    'claude-haiku-4-5',
    'claude-haiku-5-5',
    'claude-sonnet-5-5',
    'claude-sonnet-5-6',
    'claude-opus-5-6',
    'claude-fable-5-1',
    'claude-fable-5-2',
  ];
  const answers = (vendor: 'anthropic' | 'openai' | 'gemini' | 'groq', ids: string[]) =>
    (['trial', 'starter', 'pro'] as const).map(
      (plan) => modelsFor({ vendor: VENDORS[vendor] }, plan, ids).answer[0],
    );
  expect(answers('anthropic', claude)).toEqual([
    'claude-haiku-5-5',
    'claude-sonnet-5-6',
    'claude-fable-5-2',
  ]);
  expect(
    answers('openai', ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6-sol', 'gpt-6-astra', 'gpt-6.2-astra']),
  ).toEqual(['gpt-6-luna', 'gpt-6-sol', 'gpt-6.2-astra']);
  expect(answers('gemini', ['gemini-3.8-flash', 'gemini-4-neon', 'gemini-4-carbon'])).toEqual([
    'gemini-3.8-flash',
    'gemini-4-neon',
    'gemini-4-carbon',
  ]);
  // Groq has one that answers best, for everybody, and a newer one takes its place.
  const groq = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];
  expect(answers('groq', groq)).toEqual(Array(3).fill('qwen/qwen3.8-27b'));
  expect(answers('groq', [...groq, 'qwen/qwen4-32b'])).toEqual(Array(3).fill('qwen/qwen4-32b'));
  // Taken back at short notice, it leaves the place to the one behind it.
  expect(answers('groq', groq.slice(0, 2))).toEqual(Array(3).fill('openai/gpt-oss-120b'));
  // On OpenRouter it stays one of many, and does not come before what the cards name.
  const router = ['qwen/qwen3.8-27b', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6.2-sol'];
  expect(modelsFor({ vendor: VENDORS.openrouter }, 'starter', router).answer.slice(0, 2)).toEqual([
    'anthropic/claude-sonnet-5.6',
    'openai/gpt-6.2-sol',
  ]);
  // The trial never falls back to a dear one, and its screens are read by a cheap one.
  const trial = modelsFor({ vendor: VENDORS.anthropic }, 'trial', claude);
  expect(trial.answer).toEqual(['claude-haiku-5-5', 'claude-haiku-4-5']);
  expect(trial.vision.slice(0, 2)).toEqual(['claude-haiku-5-5', 'claude-haiku-4-5']);
  // A strong one looks at the screen itself.
  expect(modelsFor({ vendor: VENDORS.anthropic }, 'pro', claude).vision[0]).toBe(
    'claude-fable-5-2',
  );
  expect(modelsFor({ vendor: VENDORS.groq }, 'pro', groq).vision).toEqual(['qwen/qwen3.8-27b']);
});
test('a chosen model goes first; without a list the known names are used', () => {
  const vendor = VENDORS.anthropic;
  expect(modelsFor({ vendor, model: 'claude-opus-5-6' }, 'pro', []).answer).toEqual([
    'claude-opus-5-6',
    'claude-fable-5-2',
  ]);
  expect(modelsFor({ vendor }, 'trial', []).answer).toEqual(['claude-haiku-5-5']);
  expect(modelsFor({ vendor: VENDORS.groq }, 'trial', []).answer).toEqual([
    'qwen/qwen3.8-27b',
    'openai/gpt-oss-120b',
  ]);
  expect(modelsFor({ vendor: VENDORS.openai }, 'pro', []).answer).toEqual(
    VENDORS.openai.fallback.answer,
  );
});

let company: Awaited<ReturnType<typeof fakeAi>>;
let refuse: string[] = [];
beforeEach(async () => {
  refuse = [];
  company = await fakeAi((request, response) => {
    const [, name] = request.path.split('/');
    if (request.method === 'POST')
      if (name === 'groq') json(response, 503, { error: { message: 'Service unavailable' } });
      else void claude(response, ['• The backup answers.\n']);
    else if (refuse.includes(name!)) json(response, 401, { error: { message: 'Invalid API key' } });
    else
      json(response, 200, {
        data: (name === 'groq'
          ? ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b']
          : ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-fable-5-2']
        ).map((id) => ({ id })),
      });
  });
});
afterEach(() => company.close());

const service = (saved: SavedKeys) => new ServiceKeys(async () => saved, company.url);
const who = async (saved: SavedKeys) => {
  const accounts = await service(saved).accounts();
  return Object.fromEntries(
    Object.entries(accounts).map(([plan, list]) => [
      plan,
      list.map(({ slot, vendor, models }) => [slot, vendor.id, models.answer[0]]),
    ]),
  );
};

test('the list to pick from begins with what would be taken by itself', () => {
  const groq = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];
  const claude = ['claude-fable-5-2', 'claude-haiku-5-5', 'claude-sonnet-5-6'];
  for (const place of ANSWERING) {
    const plan = place === 'backup' ? 'starter' : place;
    for (const [vendor, ids] of [
      [VENDORS.groq, groq],
      [VENDORS.anthropic, claude],
    ] as const) {
      const menu = menuFor(vendor, place, [...ids]);
      expect(menu[0]).toBe(modelsFor({ vendor }, plan, [...ids]).answer[0]);
      expect([...menu].sort()).toEqual([...ids].sort());
    }
  }
  expect(menuFor(VENDORS.anthropic, 'backup', claude)[0]).toBe('claude-sonnet-5-6');
  // Nothing can be picked while the company does not say what it has.
  expect(menuFor(VENDORS.groq, 'pro', [])).toEqual([]);
});
test('a plan answers with its own key, and only paid plans are helped by the others', async () => {
  const saved = { trial: { key: GROQ }, starter: { key: `${GROQ}2` }, pro: { key: CLAUDE } };
  expect(await who(saved)).toEqual({
    backup: [],
    trial: [['main', 'groq', 'qwen/qwen3.8-27b']],
    starter: [
      ['main', 'groq', 'qwen/qwen3.8-27b'],
      ['backup', 'anthropic', 'claude-sonnet-5-6'],
      ['backup', 'groq', 'qwen/qwen3.8-27b'],
    ],
    pro: [
      ['main', 'anthropic', 'claude-fable-5-2'],
      ['backup', 'groq', 'qwen/qwen3.8-27b'],
      ['backup', 'groq', 'qwen/qwen3.8-27b'],
    ],
  });
  // The backup stands behind all three, with one model that is good and not the dearest.
  expect(await who({ ...saved, backup: { key: `${CLAUDE}2` } })).toMatchObject({
    trial: [
      ['main', 'groq', 'qwen/qwen3.8-27b'],
      ['backup', 'anthropic', 'claude-sonnet-5-6'],
    ],
    pro: [
      ['main', 'anthropic', 'claude-fable-5-2'],
      ['backup', 'anthropic', 'claude-sonnet-5-6'],
      ['backup', 'groq', 'qwen/qwen3.8-27b'],
      ['backup', 'groq', 'qwen/qwen3.8-27b'],
    ],
    backup: [['main', 'anthropic', 'claude-sonnet-5-6']],
  });
  // One key in all three fields is asked once, and what it can reach is fetched once.
  const before = company.seen.length;
  const keys = service({ trial: { key: GROQ }, starter: { key: GROQ }, pro: { key: GROQ } });
  expect((await keys.accounts()).pro).toHaveLength(1);
  await keys.accounts();
  expect(company.seen.length - before).toBe(1);
  // A plan without a key of its own.
  expect(await who({ pro: { key: CLAUDE } })).toMatchObject({
    trial: [],
    starter: [['main', 'anthropic', 'claude-sonnet-5-6']],
  });
});
test('managed interviews never use the free Google project, even if every other key fails', async () => {
  const google = { company: 'gemini' as const, key: 'google-local-fixture' };
  const saved = Object.freeze({ trial: google, starter: google, pro: google, backup: google });
  const keys = service(saved);
  for (const plan of PLANS) expect((await keys.check(plan)).ready).toBe(false);
  expect(await keys.accounts()).toEqual({ trial: [], starter: [], pro: [], backup: [] });
  expect(company.seen).toHaveLength(0);
  expect(saved.backup).toBe(google);
  const accounts = await service({ trial: { key: GROQ }, backup: google }).accounts();
  expect(accounts.trial.map((a) => a.vendor.id)).toEqual(['groq']);
  expect(accounts.backup).toEqual([]);
});
test('the server keeps OpenRouter out of interviews even if all three Groq keys fail', async () => {
  const saved = Object.freeze({
    trial: { key: GROQ },
    starter: { key: GROQ + '2' },
    pro: { key: GROQ + '3' },
    backup: { company: 'openrouter' as const, key: 'local-backup-fixture' },
  });
  const keys = service(interviewKeys(saved));
  refuse = ['groq'];
  for (const plan of PLANS) expect((await keys.check(plan)).ready).toBe(false);
  const accounts = await keys.accounts();
  for (const plan of PLANS) {
    expect(accounts[plan].length).toBeGreaterThan(0);
    expect(accounts[plan].every((a) => a.vendor.id === 'groq')).toBe(true);
  }
  expect(accounts.backup).toEqual([]);
  expect(company.seen.every((r) => r.path.startsWith('/groq/'))).toBe(true);
  expect(saved.backup.company).toBe('openrouter');
});
test('the dashboard preview stays on one private, free text route after a rate limit', async () => {
  const router = await fakeAi((req, res) => {
    if (req.method === 'POST') return json(res, 429, { error: { message: 'Rate limited' } });
    if (req.path.endsWith('/key')) return json(res, 200, { data: { limit_remaining: null } });
    return json(res, 200, {
      data: [{ id: 'anthropic/claude-sonnet-5.6' }, { id: 'openrouter/auto' }, { id: FREE_BACKUP }],
    });
  });
  try {
    const entry = { company: 'openrouter' as const, key: 'router-local-fixture' };
    const keys = new ServiceKeys(async () => ({ backup: entry }), router.url);
    const accounts = await keys.accounts();
    for (const place of ANSWERING) {
      expect(accounts[place].map((a) => a.models)).toEqual([
        { answer: ['z-ai/glm-5.3:free'], fast: [], vision: [] },
      ]);
    }
    const engine = new AiEngine(
      () => accounts.trial,
      () => {},
      { service: true },
    );
    await expect(
      engine.answer({
        profile: { resume: 'Example.', role: 'Manager', company: 'Example' },
        question: 'What is two plus three?',
        memory: '',
        transcript: '',
        signal: AbortSignal.timeout(5000),
        onDelta: () => {},
        onRestart: () => {},
        onServed: () => {},
      }),
    ).rejects.toThrow();
    expect(router.chats().length).toBeGreaterThan(0);
    for (const call of router.chats()) {
      expect(call.body.model).toBe('z-ai/glm-5.3:free');
      expect(call.body.provider).toEqual({
        only: ['Decart'],
        allow_fallbacks: false,
        data_collection: 'deny',
        zdr: true,
        max_price: { prompt: 0, completion: 0, request: 0 },
      });
    }
  } finally {
    resetHealth();
    router.close();
  }
});
test('the model picked for a plan goes first wherever a key can reach it', async () => {
  const model = 'openai/gpt-oss-120b';
  const picked = {
    trial: { key: GROQ },
    starter: { key: `${GROQ}2`, model },
    pro: { key: CLAUDE },
  };
  const { trial, starter, pro } = await who(picked);
  expect(trial?.[0]?.[2]).toBe('qwen/qwen3.8-27b');
  // Claude's key cannot, and does its best instead. The third one can.
  expect(starter?.map(([, , first]) => first)).toEqual([model, 'claude-sonnet-5-6', model]);
  // What Starter was given says nothing about Pro.
  expect(pro?.[1]?.[2]).toBe('qwen/qwen3.8-27b');
  // Withdrawn by its company, it does not stand in the way.
  const gone = { trial: { key: GROQ, model: 'moonshot/gone' } };
  expect((await who(gone)).trial?.[0]?.[2]).toBe('qwen/qwen3.8-27b');
  // The backup has a model of its own, whatever was picked for the plan.
  const backup = { key: CLAUDE, model: 'claude-haiku-5-5' };
  expect((await who({ starter: picked.starter, backup })).starter).toEqual([
    ['main', 'groq', model],
    ['backup', 'anthropic', 'claude-haiku-5-5'],
  ]);
  const own = { key: 'own-0123456789', url: 'https://example.test/v1', model: 'big-pickle' };
  expect((await who({ trial: own })).trial).toEqual([['main', 'custom', 'big-pickle']]);
});
test('every company is asked in the way that suits the service', async () => {
  const keys = service({ trial: { key: GROQ }, pro: { key: 'sk-or-v1-0123456789abcdef' } });
  const { trial, pro } = await keys.accounts();
  const fields = (account?: (typeof trial)[number]) =>
    Object.assign({}, ...(account?.vendor.extra ?? []).map((extra) => extra.fields));
  expect(fields(trial[0])).toMatchObject({ service_tier: 'auto', reasoning_format: 'hidden' });
  expect(fields(pro[0])).toEqual({ provider: { data_collection: 'deny', sort: 'latency' } });
  // An app with its user's own key is left as it is.
  expect(JSON.stringify(VENDORS.groq.extra)).not.toContain('service_tier');
});
test('on the day when Groq is out of order, the backup answers in every plan', async () => {
  const groq = { key: GROQ };
  const accounts = await service({
    trial: groq,
    starter: groq,
    pro: groq,
    backup: { key: CLAUDE },
  }).accounts();
  for (const plan of PLANS) {
    resetHealth();
    let text = '';
    const served: string[] = [];
    const engine = new AiEngine(
      () => accounts[plan],
      () => {},
      { service: true },
    );
    await engine.answer({
      profile: { resume: 'Runs a warehouse.', role: 'Manager', company: 'Example' },
      question: 'How do you plan a delivery?',
      memory: '',
      transcript: '',
      signal: AbortSignal.timeout(10_000),
      onDelta: (piece) => (text += piece),
      onRestart: () => (text = ''),
      onServed: ({ model }) => served.push(model),
    });
    expect(text).toContain('The backup answers.');
    expect(served.at(-1)).toBe('claude-sonnet-5-6');
  }
  resetHealth();
});
test('another company waits until the first has failed, a key of the same one may help it', async () => {
  const last = async (saved: SavedKeys) =>
    Object.fromEntries(
      Object.entries(await service(saved).accounts()).map(([plan, list]) => [
        plan,
        list.map(({ from, lastResort }) => [from, lastResort === true]),
      ]),
    );
  const groq = { trial: { key: GROQ }, starter: { key: `${GROQ}2` }, pro: { key: `${GROQ}2` } };
  expect(await last({ ...groq, backup: { key: CLAUDE } })).toEqual({
    trial: [
      ['trial', false],
      ['backup', true],
    ],
    starter: [
      ['starter', false],
      ['backup', true],
      ['trial', false],
    ],
    pro: [
      ['pro', false],
      ['backup', true],
      ['trial', false],
    ],
    backup: [['backup', false]],
  });
  expect((await last({ ...groq, backup: { key: `${GROQ}3` } })).trial).toEqual([
    ['trial', false],
    ['backup', false],
  ]);
});
test('a plan is ready while a key that may answer for it is accepted', async () => {
  const saved = { trial: { key: GROQ }, starter: { key: GROQ }, pro: { key: CLAUDE } };
  expect(await service(saved).check('pro')).toEqual({ ready: true, failed: [] });
  refuse = ['anthropic'];
  expect(await service(saved).check('pro')).toEqual({
    ready: true,
    failed: [{ company: 'anthropic', why: 'auth' }],
  });
  refuse = ['groq'];
  expect(await service(saved).check('pro')).toMatchObject({ ready: true });
  expect(await service(saved).check('trial')).toMatchObject({ ready: false });
  expect(await service({}).check('pro')).toEqual({ ready: false, failed: [] });
  // On the day when a whole company is out of order, the backup answers for everybody, and at once.
  const safe = { trial: { key: GROQ }, pro: { key: GROQ }, backup: { key: CLAUDE } };
  const keys = service(safe);
  expect(await keys.check('trial')).toEqual({
    ready: true,
    failed: [{ company: 'groq', why: 'auth' }],
  });
  const { trial } = await keys.accounts();
  expect(trial.map(({ from, slot }) => [from, slot])).toEqual([
    ['backup', 'main'],
    ['trial', 'backup'],
  ]);
  // Answers go on with the names that are known, in case only the list is out of order.
  expect((await who(saved)).trial?.[0]?.[2]).toBe('qwen/qwen3.8-27b');
});

test('what may be spent on a task follows the price of the model', () => {
  const account = (vendor: 'groq' | 'anthropic', plan: 'trial' | 'pro') => [
    {
      slot: 'main' as const,
      vendor: VENDORS[vendor],
      key: GROQ,
      baseUrl: '',
      models: modelsFor({ vendor: VENDORS[vendor] }, plan, []),
    },
  ];
  const groq = account('groq', 'trial');
  const fable = account('anthropic', 'pro');
  // An answer on Groq is three cents at the very most, on Fable some twenty.
  expect(mayCost(groq, 'answer', 6_000)).toBeLessThan(30_000);
  expect(mayCost(fable, 'answer', 6_000)).toBeGreaterThan(100_000);
  expect(mayCost(fable, 'answer', 6_000)).toBeLessThan(200_000);
  expect(mayCost(groq, 'code', 2_000, 3)).toBeGreaterThan(mayCost(groq, 'code', 2_000, 1));
  expect(mayCost(groq, 'classify', 300)).toBeLessThan(500);
  // A model without a price counts as the dearest.
  expect(mayCost([], 'answer', 1_000)).toBeGreaterThan(100_000);
});
