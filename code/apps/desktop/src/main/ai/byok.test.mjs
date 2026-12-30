import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { AiEngine, resetHealth, VENDORS } from '@aced/core/ai';
import { fakeAi, json, openAi, wait } from '../../../../../packages/core/test/fake-ai.mjs';
import { Vault } from '../storage/vault';
import { cleanBaseUrl, cleanKey, keysStatus, removeKey, saveKeys } from './keys';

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

const profile = {
  resume: 'Data engineer at Northwind. Built a Kafka platform for pricing.',
  role: 'Data Engineer',
  company: 'Contoso',
};
let serial = 0;
const account = (slot, server, over = {}) => ({
  slot,
  vendor: { ...VENDORS.custom, label: slot === 'main' ? 'MainCo' : 'BackupCo', ...over.vendor },
  key: `key-${slot}-${++serial}`,
  baseUrl: server.url,
  models: { answer: ['m1'], fast: ['f1'], vision: ['v1'], ...over.models },
});
function hooks(over = {}) {
  const seen = { text: '', restarts: 0, served: null, stages: [] };
  return {
    seen,
    request: {
      profile,
      question: 'What is a mutex?',
      memory: '',
      transcript: '',
      images: ['data:image/jpeg;base64,QUJD'],
      signal: new AbortController().signal,
      onDelta: (text) => (seen.text += text),
      onRestart: () => {
        seen.restarts += 1;
        seen.text = '';
      },
      onServed: (served) => (seen.served = served),
      onStage: (stage) => seen.stages.push(stage),
      onWritten: () => (seen.written = seen.text),
      onProblem: (problem) => (seen.problem = problem),
      onFixed: (text) => {
        seen.fixed = text;
        seen.text = text;
      },
      ...over,
    },
  };
}
const engineFor = (...accounts) => {
  const events = [];
  return {
    events,
    engine: new AiEngine(
      () => accounts,
      (event, data) => events.push({ event, ...data }),
    ),
  };
};

describe('answering with the user’s own keys', () => {
  test('an answer streams, and nothing personal is written to diagnostics', async () => {
    const server = await company((_req, res) => openAi(res, ['• A lock around shared data.\n']));
    const { engine, events } = engineFor(account('main', server));
    const { request, seen } = hooks({ memory: 'SECRET-MEMORY' });
    await engine.answer(request);
    assert.equal(seen.text, '• A lock around shared data.\n');
    assert.equal(seen.served.label, 'MainCo');
    const log = JSON.stringify(events);
    for (const secret of ['mutex', 'SECRET-MEMORY', 'Northwind', 'key-main', 'shared data'])
      assert.ok(!log.includes(secret), secret);
    assert.ok(events.some((event) => event.event === 'provider-first-content'));
  });

  test('a ready-made reply asks nobody', async () => {
    const server = await company((_req, res) => openAi(res, ['no']));
    const { engine } = engineFor(account('main', server));
    const { request, seen } = hooks({ question: 'What is your expected salary?' });
    await engine.answer(request);
    assert.match(seen.text, /full package/);
    assert.equal(server.seen.length, 0);
  });

  test('the backup answers and says why; an experience answer keeps its cue', async () => {
    const main = await company((_req, res) => json(res, 401, { error: { message: 'bad key' } }));
    const backup = await company((_req, res) =>
      openAi(res, ['• Yes, I ran it for years.\n', '• I would start with quotas.\n']),
    );
    const { engine } = engineFor(account('main', main), account('backup', backup));
    const { request, seen } = hooks({ question: 'Have you used Kubernetes in production?' });
    await engine.answer(request);
    assert.match(seen.text, /Say what you have really done/);
    assert.match(seen.text, /I would start with quotas/);
    assert.doesNotMatch(seen.text, /for years/);
    assert.equal(seen.served.slot, 'backup');
    assert.match(seen.served.reason, /MainCo: key not accepted/);
  });

  test('a cut-off experience answer starts again with its cue, once', async () => {
    const main = await company(async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '• I would begin\n• I would' } }] })}\n\n`,
      );
      await wait(100);
      res.destroy();
    });
    const backup = await company((_req, res) => openAi(res, ['• The key is quotas.\n']));
    const { engine } = engineFor(account('main', main), account('backup', backup));
    const { request, seen } = hooks({ question: 'Have you used Kubernetes in production?' });
    await engine.answer(request);
    assert.equal(seen.restarts, 1);
    assert.equal(seen.text.match(/Say what you have really done/g).length, 1);
    assert.match(seen.text, /The key is quotas/);
  });

  test('Code reads, solves, checks; the screen changes only when the check found something', async () => {
    const DRAFT =
      'Problem: Best Sum\nSay: I keep the best.\n```python\ndef best(n):\n    return max(0, sum(n))\n```\n';
    const FIXED = DRAFT.replace('max(0, sum(n))', 'sum(n)');
    for (const [verdict, expected] of [
      ['CORRECT', DRAFT.trim()],
      [FIXED, `(Corrected after a second check - use this version.)\n\n${FIXED.trim()}`],
    ]) {
      resetHealth();
      const server = await company((req, res) => {
        const last = req.body.messages.at(-1).content;
        if (Array.isArray(last)) return openAi(res, ['Best sum problem\n']);
        return openAi(res, [last.includes('DRAFT ANSWER') ? verdict : DRAFT]);
      });
      const { engine } = engineFor(account('main', server));
      const { request, seen } = hooks();
      await engine.code(request);
      assert.equal(seen.problem, 'Best sum problem');
      assert.equal(seen.text.trim(), expected);
      // It could be read, and the next question asked, before the check began.
      assert.equal(seen.written.trim(), DRAFT.trim());
      assert.equal(seen.restarts, 0);
      assert.deepEqual(seen.stages, ['reading', 'solving', 'checking', 'checked']);
      assert.equal(server.chats().length, 3);
      assert.match(server.chats()[1].body.messages.at(-1).content, /Best sum problem/);
    }
  });

  test('a failed check leaves the solution that is on screen', async () => {
    const server = await company((req, res) => {
      const last = req.body.messages.at(-1).content;
      if (Array.isArray(last)) return openAi(res, ['Problem\n']);
      if (last.includes('DRAFT ANSWER')) return json(res, 400, { error: { message: 'nope' } });
      return openAi(res, ['Approach: one pass.\n']);
    });
    const { engine } = engineFor(account('main', server));
    const { request, seen } = hooks();
    await engine.code(request);
    assert.equal(seen.text, 'Approach: one pass.\n');
    assert.equal(seen.restarts, 0);
  });

  test('Explain and pseudo code use the right instructions', async () => {
    const server = await company((req, res) =>
      openAi(res, [Array.isArray(req.body.messages.at(-1).content) ? 'some code\n' : '• ok\n']),
    );
    const { engine } = engineFor(account('main', server));
    const { request, seen } = hooks({ memory: 'THE SOLUTION' });
    await engine.explain(request);
    assert.match(server.chats()[1].body.messages[0].content, /EXPLAIN code/);
    await engine.pseudocode(request);
    assert.match(server.chats()[2].body.messages[0].content, /pseudo code/);
    assert.match(server.chats()[2].body.messages[1].content, /THE SOLUTION/);
    assert.equal(seen.text, '• ok\n• ok\n');
  });

  test('stopping cancels the request at once', async () => {
    const server = await company(() => wait(30_000));
    const { engine } = engineFor(account('main', server));
    const abort = new AbortController();
    const { request } = hooks({ signal: abort.signal });
    const run = engine.answer(request);
    setTimeout(() => abort.abort(), 100);
    await assert.rejects(run, /Cancelled/);
    await wait(100);
    assert.equal(server.chats()[0].closed, true);
  });

  test('no key says what to do', async () => {
    const { engine } = engineFor();
    await assert.rejects(engine.preflight(new AbortController().signal), /Add an AI key/);
    assert.deepEqual(await engine.classify('words', new AbortController().signal), {
      complete: true,
      source: 'error',
    });
  });

  test('the turn check reads a verdict, fails open, and rests when the model is too slow', async () => {
    let reply = 'NO';
    let delay = 0;
    const server = await company((_req, res) => openAi(res, [reply], { delay }));
    const { engine } = engineFor(account('main', server));
    const signal = new AbortController().signal;
    assert.deepEqual(await engine.classify('so the', signal), { complete: false, source: 'ai' });
    reply = 'Maybe';
    assert.deepEqual(await engine.classify('so the', signal), { complete: true, source: 'parse' });
    delay = 900;
    for (let n = 0; n < 5; n += 1)
      assert.deepEqual(await engine.classify('so the', signal), {
        complete: true,
        source: 'timeout',
      });
    const before = server.chats().length;
    assert.deepEqual(await engine.classify('so the', signal), { complete: true, source: 'error' });
    assert.equal(server.chats().length, before);
    await engine.preflight(signal);
    delay = 0;
    reply = 'YES';
    assert.deepEqual(await engine.classify('so the', signal), { complete: true, source: 'ai' });
  });
});

describe('saving keys', () => {
  const scramble = (bytes) => Buffer.from(bytes.map((byte) => byte ^ 0xa5));
  const vaultFor = async (available = true) =>
    new Vault(await mkdtemp(path.join(os.tmpdir(), 'aced-keys-test-')), {
      isEncryptionAvailable: () => available,
      encryptString: (value) => scramble(Buffer.from(value)),
      decryptString: (value) => scramble(value).toString(),
    });
  const working = (req, res) =>
    req.method === 'GET'
      ? json(res, 200, { data: [{ id: 'm1' }, { id: 'm2' }] })
      : openAi(res, ['YES']);
  const speech = (status) =>
    company((_req, res) => json(res, status, { access_token: 't', expires_in: 30 }));

  test('a pasted line is cleaned, and addresses are checked', () => {
    assert.equal(cleanKey(' export GROQ_API_KEY="gsk_abc"; '), 'gsk_abc');
    assert.equal(cleanKey('Bearer sk-abc\n def'), 'sk-abcdef');
    assert.equal(cleanBaseUrl('https://a.test/v1/chat/completions'), 'https://a.test/v1');
    assert.equal(cleanBaseUrl('http://127.0.0.1:1234/v1/'), 'http://127.0.0.1:1234/v1');
    for (const bad of ['http://a.test/v1', 'https://u:p@a.test', 'ftp://a.test', 'nonsense', ''])
      assert.equal(cleanBaseUrl(bad), null, bad);
  });

  test('working keys are saved with the models that answered; the key is never shown', async () => {
    const ai = await company(working);
    const deepgram = await speech(200);
    const vault = await vaultFor();
    const result = await saveKeys(
      vault,
      {
        deepgram: 'dg-synthetic-key',
        main: { key: 'main-synthetic-key', vendor: 'custom', baseUrl: ai.url },
        backup: { key: 'main-synthetic-key', vendor: 'custom', baseUrl: ai.url },
      },
      deepgram.url,
    );
    assert.equal(result.main.verdict, 'valid');
    assert.equal(result.deepgram.verdict, 'valid');
    assert.match(result.backup.message, /same as the main key/);
    const status = keysStatus(vault);
    assert.equal(status.main.using, 'm2');
    assert.deepEqual(status.main.models, ['m2', 'm1']);
    assert.equal(status.main.hint, '…-key');
    assert.ok(!JSON.stringify(status).includes('synthetic'));
    await removeKey(vault, 'backup');
    assert.equal(keysStatus(vault).backup.set, false);
    assert.equal(vault.accounts().length, 1);
  });

  test('a rejected key never replaces a working one', async () => {
    const ai = await company(working);
    const bad = await company((_req, res) => json(res, 401, { error: { message: 'bad' } }));
    const vault = await vaultFor();
    await saveKeys(vault, { main: { key: 'good-key-1', vendor: 'custom', baseUrl: ai.url } });
    const result = await saveKeys(vault, {
      main: { key: 'bad-key-1', vendor: 'custom', baseUrl: bad.url },
    });
    assert.equal(result.main.verdict, 'invalid');
    assert.equal(vault.keys().main.key, 'good-key-1');
  });

  test('choosing another model keeps the key', async () => {
    const ai = await company(working);
    const vault = await vaultFor();
    await saveKeys(vault, { main: { key: 'good-key-1', vendor: 'custom', baseUrl: ai.url } });
    const result = await saveKeys(vault, { main: { vendor: 'custom', model: 'm1' } });
    assert.equal(result.main.verdict, 'valid');
    assert.equal(vault.accounts()[0].key, 'good-key-1');
    assert.equal(vault.accounts()[0].models.answer[0], 'm1');
  });

  test('a saved key goes to its own company and server only', async () => {
    const [own, other] = [await company(working), await company(working)];
    const vault = await vaultFor();
    await saveKeys(vault, { main: { key: 'good-key-1', vendor: 'custom', baseUrl: own.url } });
    const asked = own.seen.length;
    const moved = await saveKeys(vault, { main: { vendor: 'custom', baseUrl: other.url } });
    assert.match(moved.main.message, /Paste the key for this address/);
    const changed = await saveKeys(vault, { main: { vendor: 'anthropic', model: '' } });
    assert.match(changed.main.message, /Paste the key of this company/);
    assert.equal(other.seen.length, 0);
    assert.equal(own.seen.length, asked);
    assert.equal(vault.keys().main.baseUrl, own.url);
    // Another path of the same server is the same server.
    await saveKeys(vault, { main: { vendor: 'custom', baseUrl: `${own.url}/` } });
    assert.ok(own.seen.length >= asked);
  });

  test('keys in the wrong box, or of no known company, are explained and not sent anywhere', async () => {
    const vault = await vaultFor();
    const hex40 = '0123456789abcdef'.repeat(3).slice(0, 40);
    const result = await saveKeys(vault, {
      deepgram: 'gsk_' + 'a1B2'.repeat(8),
      main: { key: hex40 },
      backup: { key: 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6' },
    });
    assert.equal(result.deepgram.message, 'This is an AI key');
    assert.equal(result.main.message, 'This is a Deepgram key');
    assert.equal(result.backup.message, 'Choose the company, then Save');
    assert.deepEqual(vault.keys(), { deepgram: '', main: null, backup: null });
  });

  test('a Deepgram key without permission says what to do', async () => {
    const denied = await speech(403);
    const result = await saveKeys(await vaultFor(), { deepgram: 'dg-synthetic' }, denied.url);
    assert.match(result.deepgram.message, /Member role/);
  });

  test('nothing is tested or kept when the system cannot encrypt', async () => {
    const ai = await company(working);
    await assert.rejects(
      saveKeys(await vaultFor(false), {
        main: { key: 'good-key-1', vendor: 'custom', baseUrl: ai.url },
      }),
      /encryption is unavailable/,
    );
    assert.equal(ai.seen.length, 0);
  });
});

describe('what the user’s own key adds to an answer', () => {
  const STORY = 'Tell me about the Kafka platform you built.';
  const checked = (reply) =>
    company((req, res) =>
      req.body.messages[0].content.startsWith('NOTES are everything')
        ? openAi(res, [reply])
        : openAi(res, [
            '• I built a Kafka platform for pricing.\n',
            '• I led a team of 40 in Berlin last year.\n',
          ]),
    );

  test('what the resume does not say is marked, not rewritten', async () => {
    const server = await checked('2: led a team of 40');
    const { engine, events } = engineFor(account('main', server));
    const { request, seen } = hooks({ question: STORY });
    await engine.answer(request);
    assert.equal(
      seen.text,
      '• I built a Kafka platform for pricing.\n• I [not in your resume: led a team of 40] in Berlin last year.\n',
    );
    assert.equal(seen.restarts, 0);
    assert.match(seen.written, /I led a team of 40/);
    const check = server.chats().find((r) => r.body.messages[0].content.startsWith('NOTES'));
    assert.match(
      check.body.messages[1].content,
      /Northwind[\s\S]*2\. I led a team of 40 in Berlin last year\./,
    );
    assert.ok(events.some((e) => e.event === 'second-look' && e.changed === true));
  });

  test('an answer the resume supports stands as it was written', async () => {
    const server = await checked('OK');
    const { engine } = engineFor(account('main', server));
    const { request, seen } = hooks({ question: STORY });
    await engine.answer(request);
    assert.match(seen.text, /I led a team of 40 in Berlin/);
    assert.equal(seen.fixed, undefined);
  });

  test('a general question is not checked against the resume', async () => {
    const server = await company((_req, res) => openAi(res, ['• A lock around shared data.\n']));
    const { engine } = engineFor(account('main', server));
    const { request } = hooks();
    await engine.answer(request);
    assert.equal(server.chats().length, 1);
  });

  test('at the key’s limit a short answer is asked for instead', async () => {
    const server = await company((req, res) =>
      req.body.messages[0].content.startsWith('Write what the user can say')
        ? openAi(res, ['• A lock around shared data.\n'])
        : json(res, 429, { error: { message: 'Rate limit reached' } }, { 'retry-after': '1' }),
    );
    const { engine } = engineFor(account('main', server));
    const { request, seen } = hooks();
    await engine.answer(request);
    assert.equal(seen.text, '• A lock around shared data.\n');
    const lean = server.chats().at(-1).body.messages;
    assert.match(lean[1].content, /^The interview is for the job of Data Engineer\.\nQUESTION:/);
    assert.doesNotMatch(lean[1].content, /Northwind/);
  });

  test('when even the short answer is refused, the user is told when it works again', async () => {
    const server = await company((_req, res) =>
      json(res, 429, { error: { message: 'Rate limit reached' } }, { 'retry-after': '60' }),
    );
    const { engine } = engineFor(account('main', server));
    const { request } = hooks();
    await assert.rejects(
      engine.answer(request),
      /limit; it works again in about 60 seconds\. A backup AI key/,
    );
  });

  test('several screenshots are read one by one and put together in order', async () => {
    const server = await company((req, res) => {
      const last = req.body.messages.at(-1).content;
      if (!Array.isArray(last)) return openAi(res, ['Approach: one pass.\n']);
      const url = JSON.stringify(last);
      return openAi(res, [url.includes('QUFB') ? 'top half' : 'bottom half']);
    });
    const { engine } = engineFor(account('main', server));
    const { request, seen } = hooks({
      images: ['data:image/jpeg;base64,QUFB', 'data:image/jpeg;base64,QkJC'],
    });
    await engine.code(request);
    assert.match(seen.problem, /PART 1 OF 2 ---\ntop half[\s\S]*PART 2 OF 2 ---\nbottom half/);
  });

  test('a summary is written from the record, with the job when it is known', async () => {
    const server = await company((_req, res) => openAi(res, ['IN SHORT\n• An interview.\n']));
    const { engine } = engineFor(account('main', server));
    const { request, seen } = hooks({ record: 'Them: Tell me about yourself.', role: 'Engineer' });
    await engine.summary(request);
    assert.equal(seen.text, 'IN SHORT\n• An interview.\n');
    const [system, user] = server.chats()[0].body.messages;
    assert.match(system.content, /Never invent/);
    assert.match(
      user.content,
      /the job of Engineer[\s\S]*Aced hears only the other side[\s\S]*Them: Tell me/,
    );
  });
});
