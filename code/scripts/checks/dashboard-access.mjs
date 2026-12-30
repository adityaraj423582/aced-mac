import assert from 'node:assert/strict';
import { Desk } from '../../apps/dashboard/desk.mjs';
import { serverRules } from '../server-rules.mjs';

// Exercise the real dashboard policy with a fake transport, separate from the
// emulator's full speech and answer tests. Reject any unexpected outbound path.
const rules = await serverRules();
const cloud = {
  read: async () => ({ [rules.KEYS_DOC]: { data: { sealed: 'fixture' } } }),
  find: async () => [],
  secret: async () => 'fixture',
};
const desk = new Desk({
  cloud,
  rules: {
    ...rules,
    openKeys: () => ({ deepgram: { key: 'fixture' }, deepgramBackup: { key: 'fixture-2' } }),
  },
});
const original = globalThis.fetch;
const unexpected = [];
let amount = 10;
globalThis.fetch = async (url, init) => {
  const path = new URL(url).pathname;
  if (path === '/v1/projects') return Response.json({ projects: [{ project_id: 'fixture' }] });
  if (path === '/v1/auth/grant') return Response.json({});
  if (path === '/v1/projects/fixture/balances') {
    if (init.headers.Authorization.endsWith('-2')) return Response.json({}, { status: 403 });
    return Response.json({ balances: [{ units: 'USD', amount }] });
  }
  unexpected.push(path);
  throw new Error('Unexpected provider request');
};
try {
  const view = await desk.check();
  assert.equal(view.simulator, false);
  assert.equal(view.hearing.main.accessOnly, true);
  assert.equal(view.hearing.main.credit, 10);
  assert.equal(view.hearing.backup.billingDenied, true);
  assert.equal(view.hearing.backup.credit, null);
  amount = 0;
  assert.equal((await desk.check()).hearing.main.state, 'empty');
  await assert.rejects(desk.tryOnce('trial', 'Example question'), /without sending a question/);
  assert.deepEqual(unexpected, []);
  console.log('Dashboard access checks passed without audio or prompts');
} finally {
  globalThis.fetch = original;
}
