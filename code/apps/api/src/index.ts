import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { onRequest, type Request } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { warn, info } from 'firebase-functions/logger';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ANSWERS_HEADER, ANSWERS_VERSION } from '@aced/core';
import { AiEngine, costMicro, isQuick, type ModelUse } from '@aced/core/ai';
import { answerBody, classifyBody, id, measure, sessionBody, writeAnswer } from './answers/answers';
import { Ledger, type Identity } from './interviews/ledger';
import { ApiError, requireThat, verifyLease, hash } from './interviews/lease';
import { AuthExchange } from './accounts/auth-exchange';
import { signInRules } from './accounts/page-rules';
import { readProviderUsage, reconcileProviderUsage } from './interviews/provider-usage';
import { Billing } from './payments/billing';
import { interviewKeys, mayCost, mayStartEarly, planOf, ServiceKeys } from './answers/models';
import { EARS, Hearing } from './keys/hearing';
import { KeyStore } from './keys/store';
import { gateway, paymentEvent, verifyPaymentSignature } from './payments/payments';

initializeApp();
const db = getFirestore(),
  auth = getAuth();
/** Opens the keys of the AI companies and of Deepgram, which the owner's dashboard saves. */
const KEYS_SECRET = 'KEYS_SECRET',
  LEASE_SECRET = 'LEASE_SECRET';
const readSecret = (name: string) => process.env[name] ?? '';
const emulator = process.env.FUNCTIONS_EMULATOR === 'true';
/** Where stand-ins for the companies answer in tests. */
const standIns =
  emulator && process.env.ACED_FAKE_PROVIDERS === '1' ? 'http://127.0.0.1:8787' : undefined;
const saved = new KeyStore(db, () => readSecret(KEYS_SECRET));
const keys = new ServiceKeys(async () => interviewKeys(await saved.read()), standIns);
const deepgram = standIns ? `${standIns}/deepgram` : 'https://api.deepgram.com';
const hearing = new Hearing(saved.read, deepgram, (told) => warn('hearing-key-failed', told));
const region = process.env.ACED_REGION || 'us-east4';
const ledger = new Ledger(db, () => readSecret(LEASE_SECRET));
const exchanges = new AuthExchange(db);
const RAZORPAY_KEY_ID = 'RAZORPAY_KEY_ID',
  RAZORPAY_KEY_SECRET = 'RAZORPAY_KEY_SECRET',
  RAZORPAY_WEBHOOK_SECRET = 'RAZORPAY_WEBHOOK_SECRET',
  RAZORPAY_LIVE_WEBHOOK_SECRET = 'RAZORPAY_LIVE_WEBHOOK_SECRET';
const billingLive = process.env.ACED_BILLING_MODE === 'live';
const razorpayKeyId = billingLive ? 'RAZORPAY_LIVE_KEY_ID' : RAZORPAY_KEY_ID;
const razorpayKeySecret = billingLive ? 'RAZORPAY_LIVE_KEY_SECRET' : RAZORPAY_KEY_SECRET;
const billingSecrets = [razorpayKeyId, razorpayKeySecret];
function paymentGateway() {
  const base =
    process.env.ACED_PUBLIC_API_BASE ||
    (emulator
      ? `http://127.0.0.1:5001/demo-aced/${region}`
      : `https://${region}-${process.env.GCLOUD_PROJECT}.cloudfunctions.net`);
  return gateway({
    razorpayId: readSecret(razorpayKeyId),
    razorpaySecret: readSecret(razorpayKeySecret),
    base,
    live: billingLive,
    fake: emulator && process.env.ACED_FAKE_PAYMENTS === '1',
  });
}
const billing = new Billing(db, paymentGateway, undefined, warn, billingLive);
type HttpResponse = Parameters<Parameters<typeof onRequest>[0]>[1];
type Action = (request: Request, response: HttpResponse) => Promise<void>;
const opts = {
  region,
  ...(process.env.ACED_SERVICE_ACCOUNT ? { serviceAccount: process.env.ACED_SERVICE_ACCOUNT } : {}),
  cpu: 1,
  memory: '512MiB' as const,
  maxInstances: 10,
  concurrency: 40,
  timeoutSeconds: 60,
  invoker: 'public' as const,
};
function endpoint(action: Action, secrets = [LEASE_SECRET], warm = false, timeoutSeconds = 60) {
  return onRequest(
    {
      ...opts,
      timeoutSeconds,
      secrets,
      minInstances: warm && process.env.ACED_KEEP_STREAMS_WARM === '1' ? 1 : 0,
      cors: false,
    },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        requireThat(req.method === 'POST', 405, 'POST required');
        requireThat(
          req.is('application/json') && req.rawBody.length <= 2_500_000,
          400,
          'Invalid request body',
        );
        await action(req, res);
      } catch (error) {
        const status =
          error instanceof ApiError ? error.status : error instanceof z.ZodError ? 400 : 500;
        const message =
          error instanceof ApiError
            ? error.message
            : status === 400
              ? 'Invalid request fields'
              : 'ACED could not finish that. Try again in a moment.';
        warn('api-failure', { status });
        if (!res.headersSent) res.status(status).json({ error: message });
        else if (!res.writableEnded && !res.destroyed) {
          res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
          res.end();
        }
      }
    },
  );
}
async function identity(req: Request): Promise<Identity> {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  requireThat(token, 401, 'Sign in first');
  try {
    const decoded = await auth.verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email ?? '',
      verified: decoded.email_verified === true,
    };
  } catch {
    throw new ApiError(401, 'Sign-in expired; sign in again');
  }
}
async function pilotIdentity(
  req: Request,
  scope: 'pilot' | 'livePayments' = 'pilot',
): Promise<Identity> {
  const user = await identity(req);
  await ledger.requirePilotAccess(user.uid, scope);
  return user;
}
async function admitted(
  req: Request,
  body: { sessionId: string; lease: string },
  allowExpired = false,
) {
  const user = await identity(req);
  const lease = verifyLease(
    body.lease,
    readSecret(LEASE_SECRET),
    user.uid,
    ledger.now(),
    allowExpired,
  );
  requireThat(lease.sid === body.sessionId, 401, 'Lease/session mismatch');
  return user;
}
// Firebase's ingress appends the real client address. Never trust the leftmost user-supplied XFF value.
function ip(req: Request) {
  return String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? 'unknown')
    .split(',')
    .map((v) => v.trim())
    .at(-1)!;
}
export const account = endpoint(async (req, res) => {
  const user = await pilotIdentity(req);
  const account = await ledger.account(user, billingLive);
  const [onSale, dollars, renews] = await Promise.all([
    !billingLive || ledger.canAccessPilot(user.uid, 'livePayments'),
    billing.dollars(),
    billing.renews(),
  ]);
  // Installed apps up to 0.2.3 hide their provider picker only when checkoutProvider is present.
  res.json({
    ...account,
    checkoutProvider: 'razorpay',
    // Nobody is kept from their own keys by a payment that cannot be made.
    ownKeys: account.ownKeys === 'due' && !onSale ? 'free' : account.ownKeys,
    ...(billingLive ? { sessionPacks: true, checkoutAvailable: onSale } : {}),
    ...(dollars ? { dollars } : {}),
    ...(renews ? { renews } : {}),
  });
}, []);
export const createCheckout = endpoint(async (req, res) => {
  const { planId, requestId, currency, renew } = z
    .object({
      planId: z.string().max(40),
      provider: z.literal('razorpay'),
      requestId: id,
      currency: z.enum(['INR', 'USD']).default('INR'),
      renew: z.literal(true).optional(),
    })
    .strict()
    .parse(req.body);
  const user = await pilotIdentity(req, billingLive ? 'livePayments' : 'pilot');
  if (billingLive) await ledger.requirePilotAccess(user.uid);
  await ledger.account(user);
  requireThat(
    currency === 'INR' || (await billing.dollars()),
    400,
    'Payment in dollars is not open yet. Pay in rupees.',
  );
  res.json(await billing.checkout(user.uid, planId, requestId, billingLive, currency, renew));
}, billingSecrets);
export const cancelRenewal = endpoint(async (req, res) => {
  const user = await identity(req);
  const { plan, nextAt } = z
    .object({
      plan: z.string().min(1).max(40).optional(),
      nextAt: z.number().int().positive().optional(),
    })
    .strict()
    .parse(req.body);
  res.json({ cancelled: await billing.renewals.cancel(user.uid, billingLive, plan, nextAt) });
}, billingSecrets);
export const orders = endpoint(async (req, res) => {
  const user = await pilotIdentity(req);
  await ledger.account(user);
  res.json(await billing.orders(user.uid, billingLive));
}, billingSecrets);
function webhook(secret: string, live: boolean) {
  return endpoint(
    async (req, res) => {
      try {
        requireThat(req.rawBody.length <= 262144, 400, 'Webhook too large');
        verifyPaymentSignature(
          req.rawBody,
          req.get('x-razorpay-signature') ?? '',
          readSecret(secret),
        );
        const event = paymentEvent(req.rawBody, req.get('x-razorpay-event-id') ?? '');
        if (event?.kind === 'subscription') {
          if (live === billingLive) await billing.renewals.sync(event.subscriptionId, live);
        } else if (event) {
          await billing.event(event, hash(req.rawBody.toString('base64')), live);
          info('payment-message', { kind: event.kind, order: event.orderId ?? null });
        }
        res.json({ received: true });
      } catch (error) {
        const failure =
          error instanceof SyntaxError ? new ApiError(400, 'Malformed webhook') : error;
        warn('payment-webhook-rejected', {
          provider: 'razorpay',
          reason: failure instanceof ApiError ? failure.message : 'Unexpected error',
        });
        throw failure;
      }
    },
    [secret, ...billingSecrets],
  );
}
export const razorpayWebhook = webhook(RAZORPAY_WEBHOOK_SECRET, false);
export const razorpayLiveWebhook = webhook(RAZORPAY_LIVE_WEBHOOK_SECRET, true);
/** A page the build finished (scripts/brand/browser-page.mjs), with a nonce of its own. */
async function sendPage(
  res: HttpResponse,
  name: 'signin' | 'paid',
  allow: (nonce: string) => string,
  fill: Record<string, string> = {},
) {
  const nonce = randomBytes(16).toString('base64');
  const file = emulator && name === 'signin' ? 'signin-local' : name;
  const page = await readFile(path.join(__dirname, `${file}.html`), 'utf8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; ${allow(nonce)}`,
  );
  res
    .type('html')
    .send(page.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => ({ ...fill, nonce })[key] ?? ''));
}
export const checkoutReturn = onRequest({ ...opts, cors: false }, async (req, res) => {
  res.status(req.method === 'GET' ? 200 : 405);
  await sendPage(res, 'paid', () => '');
});
export const beginSession = endpoint(async (req, res) => {
  const body = z
    .object({ requestId: id, purpose: z.literal('summary').optional() })
    .strict()
    .parse(req.body);
  res.json(await ledger.begin(await identity(req), body.requestId, ip(req), body.purpose));
});
export const heartbeat = endpoint(async (req, res) => {
  const body = sessionBody
    .extend({ sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })
    .strict()
    .parse(req.body);
  const user = await admitted(req, body);
  res.json(await ledger.heartbeat(user.uid, body.sessionId, body.sequence));
});
export const endSession = endpoint(async (req, res) => {
  const body = sessionBody.strict().parse(req.body);
  const user = await admitted(req, body, true);
  res.json(await ledger.end(user.uid, body.sessionId));
});
export const sttGrant = endpoint(
  async (req, res) => {
    if (await wokenUp(req, res, () => hearing.ready())) return;
    const body = sessionBody
      .extend({ requestId: id, refused: z.enum(EARS).optional() })
      .strict()
      .parse(req.body);
    const user = await admitted(req, body);
    await ledger.grant(user.uid, body.sessionId, body.requestId, ip(req));
    const pass = await hearing.pass(body.refused).catch(async (error: unknown) => {
      // No pass left the server, so this attempt does not count as transcription having begun.
      await ledger.ungrant(user.uid, body.sessionId, body.requestId).catch(() => {});
      throw error;
    });
    res.json({ ...pass, ...(standIns ? { websocket: 'ws://127.0.0.1:8787/listen' } : {}) });
  },
  [LEASE_SECRET, KEYS_SECRET],
);

export const preflight = endpoint(
  async (req, res) => {
    if (await wokenUp(req, res, () => Promise.all([keys.accounts(), hearing.able()]))) return;
    const account = await ledger.account(await pilotIdentity(req));
    const plan = planOf(!account.locked, account.plan);
    const [{ ready, failed }, hears] = await Promise.all([keys.check(plan), hearing.able()]);
    // Which key is ours to mend is no news for the user.
    if (failed.length > 0) warn('ai-key-failed', { plan, failed });
    requireThat(
      ready && hears,
      503,
      'ACED cannot answer questions right now. Try again in a while.',
    );
    const forPlan = await keys.accounts();
    res.json({ ready: true, early: mayStartEarly(forPlan[plan]) });
  },
  [KEYS_SECRET],
);

/**
 * Nothing runs here while nobody asks anything, and an instance that has to start first takes two
 * seconds longer. So the app knocks on every door it will need when an interview begins: the
 * instances come up side by side, and with them what the first question would wait for, which is
 * Google's sign-in keys, the database with our own keys and, where answers are written, the lists of
 * models. For the hearing it is whether the first account has anything left.
 */
async function wokenUp(
  req: Request,
  res: HttpResponse,
  warm: () => Promise<unknown> = () => keys.accounts(),
): Promise<boolean> {
  if (
    !z
      .object({ wake: z.literal(true) })
      .strict()
      .safeParse(req.body).success
  )
    return false;
  const user = await identity(req);
  await Promise.all([ledger.canAccessPilot(user.uid, 'pilot'), warm()]);
  res.json({ awake: true });
  return true;
}

/** The longest an answer, and the solution to what is on screen, may take with their checks. */
const ANSWER_LIMIT_MS = 58_000;
const SCREEN_LIMIT_MS = 165_000;
/** What a request counts for in the minute's budget beyond what is sent, and for each picture. */
const WRITTEN_TOKENS = { answer: 2_400, classify: 900, code: 4_500 };
const PICTURE_TOKENS = 10_000;

/** Counts what a request really used, whichever models it took, and settles it once. */
function meter(sessionId: string, requestId: string) {
  const uses: ModelUse[] = [];
  let settled = false;
  return {
    onUse: (use: ModelUse) => void uses.push(use),
    settle: async (status: 'complete' | 'failed') => {
      if (settled) return;
      const sum = (count: (use: ModelUse) => number) => uses.reduce((all, u) => all + count(u), 0);
      await ledger.finishRequest(
        sessionId,
        requestId,
        {
          input: sum((use) => use.input),
          output: sum((use) => use.output),
          costMicro: sum(costMicro),
          models: [...new Set(uses.map((use) => use.model))],
        },
        status,
      );
      settled = true;
    },
  };
}
function openStream(res: HttpResponse) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('X-Accel-Buffering', 'no');
}
export const answer = endpoint(
  async (req, res) => {
    const start = performance.now();
    if (await wokenUp(req, res)) return;
    const body = answerBody.parse(req.body);
    // Asked for at once, so that nothing waits for it later.
    const accounts = keys.accounts();
    accounts.catch(() => {});
    const user = await admitted(req, body);
    const whole = req.get(ANSWERS_HEADER) === ANSWERS_VERSION;
    if (whole) res.setHeader(ANSWERS_HEADER, ANSWERS_VERSION);
    const sent = measure(body);
    if ('text' in sent) {
      openStream(res);
      res.end(`data: ${JSON.stringify(sent)}\n\nevent: done\ndata: {}\n\n`);
      return;
    }
    const pictures = 'images' in body ? body.images.length : 0;
    const kind = pictures ? 'code' : 'answer';
    const forPlan = await accounts;
    const plan = await ledger.request(
      user.uid,
      body.sessionId,
      body.requestId,
      kind,
      // The allowance for pictures is on the high side, for what is written while reading them.
      (pictures ? PICTURE_TOKENS * (pictures + 1) : sent.tokens) + WRITTEN_TOKENS[kind],
      (plan) => mayCost(forPlan[plan], kind, sent.tokens, pictures),
      body,
    );
    const { onUse, settle } = meter(body.sessionId, body.requestId);
    const admissionMs = Math.round(performance.now() - start);
    const engine = new AiEngine(
      () => forPlan[plan],
      (event, data) =>
        info(event, {
          uid: hash(user.uid),
          requestId: body.requestId,
          plan,
          ...(event === 'provider-first-content' ? { admissionMs } : {}),
          ...data,
        }),
      { service: true, plain: !whole, onUse },
    );
    try {
      openStream(res);
      res.flushHeaders();
      await writeAnswer({
        engine,
        body,
        response: res,
        whole,
        limitMs: pictures ? SCREEN_LIMIT_MS : ANSWER_LIMIT_MS,
        written: () => ledger.release(body.sessionId, body.requestId),
      });
      // Settled BEFORE the app is told it is over: a queued question is sent the moment it hears,
      // and would be refused while this one still held the only answer slot.
      await settle('complete').catch(() => {});
      res.end('event: done\ndata: {}\n\n');
    } finally {
      await settle('failed');
    }
  },
  [LEASE_SECRET, KEYS_SECRET],
  true,
  180,
);
export const classify = endpoint(
  async (req, res) => {
    if (await wokenUp(req, res)) return;
    const body = classifyBody.parse(req.body);
    const user = await admitted(req, body);
    const reply = (verdict: { complete: boolean; source: string }) => {
      openStream(res);
      res.end(`data: ${JSON.stringify(verdict)}\n\nevent: done\ndata: {}\n\n`);
    };
    const forPlan = await keys.accounts();
    // Without a quick key the app decides by the pause alone, and no request is spent on it.
    if (!Object.values(forPlan).flat().some(isQuick))
      return reply({ complete: true, source: 'timeout' });
    const tokens = Math.ceil(Buffer.byteLength(body.text) / 3) + 200;
    const plan = await ledger.request(
      user.uid,
      body.sessionId,
      body.requestId,
      'classify',
      tokens + WRITTEN_TOKENS.classify,
      (plan) => mayCost(forPlan[plan], 'classify', tokens),
    );
    const { onUse, settle } = meter(body.sessionId, body.requestId);
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    try {
      const engine = new AiEngine(
        () => forPlan[plan],
        (event, data) => info(event, { uid: hash(user.uid), ...data }),
        { service: true, onUse },
      );
      const verdict = await engine.classify(body.text, stop.signal);
      await settle('complete').catch(() => {});
      reply(verdict);
    } finally {
      await settle('failed');
    }
  },
  [LEASE_SECRET, KEYS_SECRET],
  true,
);

/**
 * Up to 0.2.3 the app could keep a copy of the role, the company and the resume here. None is taken
 * any more: a resume stays on its owner's computer. One from before can still be taken away.
 */
export const syncProfile = endpoint(async (req, res) => {
  const user = await identity(req);
  requireThat(req.body.profile === null, 410, 'ACED keeps no copy of your resume any more.');
  await db.doc(`users/${user.uid}/profiles/default`).delete();
  res.json({ saved: false });
});
export const authAuthorize = endpoint(async (req, res) => {
  const body = z
    .object({ challenge: z.string().max(128), redirect: z.string().max(200) })
    .strict()
    .parse(req.body);
  const user = await pilotIdentity(req);
  await ledger.account(user);
  res.json({ code: await exchanges.authorize(user.uid, body.challenge, body.redirect, ip(req)) });
}, []);
export const authExchange = endpoint(async (req, res) => {
  const body = z
    .object({
      code: z.string().max(128),
      verifier: z.string().max(128),
      redirect: z.string().max(200),
    })
    .strict()
    .parse(req.body);
  const uid = await exchanges.exchange(body.code, body.verifier, body.redirect);
  const user = await auth.getUser(uid);
  requireThat(user.emailVerified && !user.disabled, 403, 'Verify your email');
  res.json({ customToken: await auth.createCustomToken(uid) });
}, []);
async function erase(uid: string) {
  await ledger.deleteData(uid, () => billing.renewals.erase(uid, billingLive));
  try {
    await auth.deleteUser(uid);
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
  }
  await db
    .doc(`deletions/${hash(uid)}`)
    .set({ status: 'purged', at: ledger.now(), expiresAt: ledger.now() + 30 * 86400 });
}
export const deleteAccount = endpoint(
  async (req, res) => {
    const user = await identity(req);
    requireThat(req.body.confirm === 'DELETE', 400, 'Confirm account deletion');
    await erase(user.uid);
    res.json({ deleted: true });
  },
  [LEASE_SECRET, ...billingSecrets],
);
export const reconcile = onSchedule(
  { ...opts, schedule: 'every 1 minutes', secrets: [LEASE_SECRET, ...billingSecrets] },
  async () => {
    const ended = await ledger.reap();
    // What goes wrong here must not keep an account from being deleted.
    const asked = await billing.catchUp(billingLive).catch((error: unknown) => {
      warn('payment-look-failed', { reason: error instanceof Error ? error.message : 'Unknown' });
    });
    const pending = await db
      .collection('deletions')
      .where('status', '==', 'pending')
      .limit(20)
      .get();
    for (const doc of pending.docs) await erase(doc.data().uid);
    info('reconciled', { ended, asked: asked ?? 0 });
  },
);

export const providerUsage = onSchedule(
  { ...opts, schedule: 'every 60 minutes', secrets: [KEYS_SECRET] },
  async () => {
    const { deepgram: first, deepgramBackup: second } = await saved.read();
    for (const offset of [86400000, 0]) {
      const day = new Date(Date.now() - offset).toISOString().slice(0, 10);
      const { missing, ...counted } = await readProviderUsage(deepgram, [first, second], day);
      if (missing > 0) warn('provider-usage-incomplete', { day, missing });
      const result = await reconcileProviderUsage(db, day, counted, offset === 0);
      if (result.exceeded || result.unexpected) warn('pilot-spend-alert', { day, ...result });
      else info('provider-usage-reconciled', { day, ...result });
    }
  },
);

export const authScript = onRequest(opts, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.type('application/javascript');
  res.send(await readFile(path.join(__dirname, 'auth.js'), 'utf8'));
});
export const authPage = onRequest(opts, async (_req, res) => {
  const authDomain = process.env.ACED_FIREBASE_AUTH_DOMAIN ?? '';
  const config = JSON.stringify({
    apiKey: process.env.ACED_FIREBASE_WEB_API_KEY ?? '',
    authDomain,
    projectId: process.env.GCLOUD_PROJECT ?? '',
    emulator,
  }).replace(/</g, '\\u003c');
  const local = emulator ? 'http://127.0.0.1:* http://localhost:*' : '';
  await sendPage(res, 'signin', (nonce) => signInRules(nonce, authDomain, local), { config });
});
