import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { readProviderUsage } from '../interviews/provider-usage';
import { canHear, Hearing } from './hearing';
import type { SavedKeys } from './keys';

/** How a stand-in for Deepgram treats each of its accounts. */
interface Account {
  grant?: number;
  listen?: number;
  hours?: number;
  slow?: boolean;
  cut?: boolean;
}
let accounts: Record<string, Account>;
let seen: string[];
let server: Server;
let base: string;
const looks = (key: string) => seen.filter((one) => one === `listen ${key}`).length;

beforeEach(async () => {
  accounts = { 'main-key': {}, 'backup-key': {} };
  seen = [];
  server = createServer((req, res) => {
    const key = (req.headers.authorization ?? '').replace('Token ', '');
    const account: Account = accounts[key] ?? { grant: 401 };
    const { grant = 200, listen = 200, hours = 0, slow, cut } = account;
    const url = new URL(req.url ?? '', base);
    const reply = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const sound: Buffer[] = [];
    req.on('data', (chunk: Buffer) => sound.push(chunk));
    req.on('end', () => {
      if (url.pathname === '/v1/listen') {
        seen.push(`listen ${key}`);
        const file = Buffer.concat(sound);
        // Exactly what a sound file has to say about itself, and nothing but silence in it.
        const right =
          file.readUInt32LE(4) === file.length - 8 &&
          file.readUInt32LE(40) === file.length - 44 &&
          file.subarray(44).every((byte) => byte === 0);
        if (!right) seen.push('broken file');
        if (!cut) return reply(listen, {});
        res.writeHead(listen, { 'content-length': '100' });
        res.write('{');
        return void setTimeout(() => res.destroy(), 20);
      }
      if (url.pathname === '/v1/auth/grant') {
        seen.push(`grant ${key}`);
        if (slow) return;
        return reply(
          grant,
          grant === 200 ? { access_token: `pass of ${key}`, expires_in: 60 } : {},
        );
      }
      const [, project] = /^\/v1\/projects\/([\w-]+)\/usage\/breakdown$/.exec(url.pathname) ?? [];
      seen.push(`usage ${project} ${url.searchParams.get('start')}`);
      return reply(grant, { results: [{ total_hours: hours, requests: 1 }] });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  expect(seen).not.toContain('broken file');
  vi.useRealTimers();
  server.closeAllConnections();
  server.close();
});

const BOTH: SavedKeys = { deepgram: { key: 'main-key' }, deepgramBackup: { key: 'backup-key' } };
const told: { account: string; why: string }[] = [];
const hearing = (saved: SavedKeys = BOTH) => {
  told.length = 0;
  return new Hearing(
    async () => saved,
    base,
    (one) => told.push(one),
  );
};
const by = async (it: Hearing, refused?: 'main' | 'backup') => (await it.pass(refused)).account;

test('one account hears for everybody, and is not looked at without a backup', async () => {
  const pass = await hearing({ deepgram: { key: 'main-key' } }).pass();
  expect(pass).toEqual({ token: 'pass of main-key', expiresIn: 60, account: 'main' });
  expect(seen).toEqual(['grant main-key']);
  // Turned away by the only account there is, the app gets another pass of it.
  expect(await by(hearing({ deepgram: { key: 'main-key' } }), 'main')).toBe('main');
  expect(await by(hearing({ deepgramBackup: { key: 'backup-key' } }))).toBe('backup');
  await expect(hearing({}).pass()).rejects.toMatchObject({ status: 502 });
});

test('the backup hears when nothing is left on the first account, until there is again', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const it = hearing();
  expect(await by(it)).toBe('main');
  expect(looks('main-key')).toBe(1);
  // Still trusted for a while, so that not every pass costs a look.
  accounts['main-key'] = { listen: 402 };
  expect(await by(it)).toBe('main');
  vi.setSystemTime(Date.now() + 300_000);
  expect(await by(it)).toBe('backup');
  expect(told).toEqual([{ account: 'main', why: 'empty' }]);
  seen = [];
  expect(await by(it)).toBe('backup');
  // Known to be empty, it is not asked for a pass either.
  expect(seen).toEqual(['grant backup-key']);
  accounts['main-key'] = {};
  vi.setSystemTime(Date.now() + 300_000);
  expect(await by(it)).toBe('main');
});

test('the backup hears when the first account gives no pass', async () => {
  accounts['main-key'] = { grant: 401, listen: 401 };
  const it = hearing();
  expect(await by(it)).toBe('backup');
  expect(told).toContainEqual({ account: 'main', why: 'no pass (HTTP 401)' });
  expect(told).toContainEqual({ account: 'main', why: 'refused' });
});

test('an app that was turned away gets a pass of the other account', async () => {
  const it = hearing();
  expect(await by(it, 'main')).toBe('backup');
  expect(await by(it, 'backup')).toBe('main');
  // What it was turned away for is looked at, and is no news for the others if the account is fine.
  expect(await by(it)).toBe('main');
  accounts['main-key'] = { listen: 402 };
  expect(await by(it, 'main')).toBe('backup');
  await vi.waitFor(() => expect(told).toContainEqual({ account: 'main', why: 'empty' }));
  expect(await by(it)).toBe('backup');
});

test('with both out of order there is still a try, and in the end a plain word', async () => {
  accounts = { 'main-key': { listen: 402 }, 'backup-key': { listen: 402 } };
  expect(await by(hearing())).toBe('main');
  accounts = {};
  await expect(hearing().pass()).rejects.toMatchObject({
    status: 502,
    message: 'ACED cannot hear the call right now. Try again in a while.',
  });
});

test('whether anybody can be heard is known before an interview begins', async () => {
  const one: SavedKeys = { deepgram: { key: 'main-key' } };
  expect(await hearing(one).able()).toBe(true);
  expect(await hearing({}).able()).toBe(false);
  accounts['main-key'] = { listen: 402 };
  expect(await hearing(one).able()).toBe(false);
  expect(await hearing().able()).toBe(true);
  accounts['backup-key'] = { listen: 401 };
  expect(await hearing().able()).toBe(false);
  expect(told.map(({ why }) => why)).toEqual(['empty', 'refused']);
  // Silence from Deepgram is no reason to turn everybody away.
  accounts['main-key'] = { listen: 503 };
  expect(await hearing(one).able()).toBe(true);
});

test('no reply says nothing about an account', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  accounts['main-key'] = { listen: 500 };
  const it = hearing();
  expect(await by(it)).toBe('main');
  expect(await by(it)).toBe('main');
  expect(looks('main-key')).toBe(1);
  // It is asked again sooner than one that has said something.
  vi.setSystemTime(Date.now() + 30_000);
  expect(await by(it)).toBe('main');
  expect(looks('main-key')).toBe(2);
  expect(told).toEqual([]);
  expect(await canHear('http://127.0.0.1:1', 'main-key')).toBe('unreachable');
  accounts['main-key'] = { listen: 400 };
  expect(await canHear(base, 'main-key')).toBe('works');
  // One that is cut off after its first line has said it.
  accounts['main-key'] = { listen: 402, cut: true };
  expect(await canHear(base, 'main-key')).toBe('empty');
});

test('a look before the interview saves the first pass from waiting for it', async () => {
  accounts['main-key'] = { listen: 402 };
  const it = hearing();
  await it.ready();
  seen = [];
  expect(await by(it)).toBe('backup');
  expect(seen.sort()).toEqual(['grant backup-key', 'listen backup-key']);
  await hearing({}).ready();
});

test('a first account that says nothing at all is not waited for long', async () => {
  accounts['main-key'] = { slow: true };
  const started = performance.now();
  expect(await by(hearing())).toBe('backup');
  expect(performance.now() - started).toBeLessThan(5_500);
}, 10_000);

test('what both accounts heard counts, each once, and one that is silent does not stop it', async () => {
  accounts = { 'main-key': { hours: 2 }, 'backup-key': { hours: 0.5 } };
  const [first, second] = [
    { key: 'main-key', project: 'one' },
    { key: 'backup-key', project: 'two' },
  ];
  const hours = async (...keys: Parameters<typeof readProviderUsage>[1]) => {
    const { results, missing } = await readProviderUsage(base, keys, '2026-12-28');
    const sum = (results as { total_hours: number }[]).reduce((all, r) => all + r.total_hours, 0);
    return { sum, missing };
  };
  expect(await hours(first, second)).toEqual({ sum: 2.5, missing: 0 });
  expect(seen).toEqual(['usage one 2026-12-28', 'usage two 2026-12-28']);
  expect(await hours(first, undefined)).toEqual({ sum: 2, missing: 0 });
  // Two keys of one account.
  expect(await hours(first, { ...first })).toEqual({ sum: 2, missing: 0 });
  accounts['main-key'] = { grant: 401 };
  expect(await hours(first, second)).toEqual({ sum: 0.5, missing: 1 });
  await expect(hours(first)).rejects.toMatchObject({ status: 502 });
  await expect(hours(undefined, { key: 'main-key' })).rejects.toMatchObject({ status: 503 });
});
