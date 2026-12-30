import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { claude, json, openAi } from '../../packages/core/test/fake-ai.mjs';
const require = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));
const { WebSocketServer } = require('ws');

const MODELS = {
  groq: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-fable-5-2'],
  // The company of somebody who brings their own key.
  own: ['own-1'],
  // These two are only looked at from the owner's dashboard. OpenRouter states what a token costs.
  openrouter: [
    { id: 'openai/gpt-6.2-sol', pricing: { prompt: '0.000002', completion: '0.00001' } },
    { id: 'anthropic/claude-fable-5.2', pricing: { prompt: '0.000008', completion: '0.00004' } },
    { id: 'anthropic/claude-haiku-5.5', pricing: { prompt: '0.0000001', completion: '0.0000005' } },
  ],
  mistral: ['mistral-large-latest'],
};
/** Where the app sends the sound. */
const EAR = '/listen';
const FULL = 'grant-of-a-full-account';
/**
 * Deepgram for ACED's own accounts. The name of a key says what is the matter with it: "empty" has
 * nothing left, "full" has as many calls open as it may, "member" may not see its credit.
 */
function deepgram(res, path, key) {
  const project = /second/.test(key) ? 'second-project' : 'stand-in-project';
  if (path === '/v1/projects') return json(res, 200, { projects: [{ project_id: project }] });
  if (path === `/v1/projects/${project}/balances`)
    return /empty|member/.test(key)
      ? json(res, 403, { category: 'INSUFFICIENT_PERMISSIONS' })
      : json(res, 200, {
          balances: /second/.test(key)
            ? [
                { amount: 93, units: 'USD' },
                { amount: '100.25', units: 'usd' },
                { amount: 5, units: 'eur' },
              ]
            : [{ amount: 187.42, units: 'usd' }],
        });
  if (path === '/v1/auth/grant')
    return json(res, 200, {
      access_token: /full/.test(key) ? FULL : 'fake-short-lived-grant',
      expires_in: 60,
    });
  if (path.startsWith('/v1/listen?'))
    return /empty/.test(key)
      ? json(res, 402, { err_code: 'ASR_PAYMENT_REQUIRED' })
      : json(res, 200, { results: {} });
  return json(res, 404, {});
}
const ANSWER = [
  '• I design ',
  'small components and test their boundaries before adding complexity.',
];
/** What a model would say to each of the prompts ACED sends. */
function reply(system) {
  if (/finished|complete/i.test(system) && /YES/.test(system) && /NO/.test(system)) return ['YES'];
  if (/^You check an answer/.test(system)) return ['OK'];
  if (/CORRECT/.test(system)) return ['CORRECT'];
  return ANSWER;
}
/** The payment pages the stand-in for Razorpay has made. */
const pages = new Map();
const plans = new Map();
const subscriptions = new Map();
const invoices = new Map();
// No webhook is sent here. A test can send it separately or let the server find the charge.
function recurring(method, url, res, body) {
  const data = body ? JSON.parse(body) : {};
  if (method === 'POST' && url === '/razorpay/plans') {
    if (
      data.period !== 'monthly' ||
      data.interval !== 1 ||
      !data.item?.amount ||
      !data.item.name ||
      !data.item.currency
    )
      return refused(res, 'Invalid plan');
    const id = 'plan_' + (plans.size + 1);
    plans.set(id, data.item);
    return json(res, 200, { id, ...data });
  }
  if (method === 'POST' && url === '/razorpay/subscriptions') {
    if (
      !plans.has(data.plan_id) ||
      data.total_count !== 120 ||
      data.quantity !== 1 ||
      !data.customer_notify ||
      !data.expire_by ||
      !data.notes?.orderId ||
      Boolean(data.start_at) !== Boolean(data.addons) ||
      (data.addons && data.addons[0]?.item?.name !== 'First month')
    )
      return refused(res, 'Invalid subscription');
    const id = 'sub_' + (subscriptions.size + 1);
    const sub = { ...data, id, short_url: 'https://rzp.io/i/' + id, status: 'created' };
    subscriptions.set(id, sub);
    invoices.set(id, []);
    return json(res, 200, sub);
  }
  const { pathname, searchParams: q } = new URL(url, 'http://localhost');
  if (method === 'GET' && pathname === '/razorpay/invoices') {
    const all = invoices.get(q.get('subscription_id')) ?? [];
    const skip = Number(q.get('skip') ?? 0);
    return json(res, 200, {
      items: [...all].reverse().slice(skip, skip + Number(q.get('count') ?? 10)),
    });
  }
  const [, , , id, action] = pathname.split('/');
  const sub = subscriptions.get(id);
  if (!sub) return refused(res, 'Unknown subscription');
  if (action === 'silent' || action === 'resume') sub.silent = action === 'silent';
  else if (sub.silent) return json(res, 503, {});
  else if (method === 'POST') {
    if (['completed', 'expired', 'cancelled'].includes(sub.status))
      return refused(res, 'The subscription is over');
    const list = invoices.get(id);
    if (action === 'cancel') {
      if (data.cancel_at_cycle_end !== false) return refused(res, 'Cancel immediately');
      sub.status = 'cancelled';
    } else if (['pending', 'halted', 'completed', 'expired'].includes(action)) sub.status = action;
    else if (action === 'pay' || action === 'charge') {
      const first = !list.length;
      if (first !== (action === 'pay')) return refused(res, 'Wrong cycle');
      const item = (first && sub.addons?.[0].item) || plans.get(sub.plan_id);
      const at = data.at ?? Math.floor(Date.now() / 1000);
      list.push({
        subscription_id: id,
        status: 'paid',
        payment_id: 'pay_' + id + '_' + list.length,
        amount_paid: data.amount ?? item.amount,
        currency: data.currency ?? item.currency,
        paid_at: at,
      });
      sub.status = first && sub.start_at ? 'authenticated' : 'active';
      sub.current_end = data.nextAt ?? (first ? sub.start_at : null);
    } else return refused(res, 'Unknown action');
  }
  return json(res, 200, sub);
}

const refused = (res, description) =>
  json(res, 400, { error: { code: 'BAD_REQUEST_ERROR', description } });
/**
 * Razorpay's payment pages. A test pays on one with POST /payment_links/<id>/pay, which stands for
 * the buyer; the message Razorpay sends about it is the test's own business, or gets lost.
 */
function razorpay({ method, url }, res, body) {
  if (!url.startsWith('/razorpay/payment_links')) return recurring(method, url, res, body);
  const [, id, action, reference] =
    /^\/razorpay\/payment_links(?:\/(plink_\w+)(?:\/(cancel|pay))?|\/\?reference_id=(.+))?$/.exec(
      url,
    ) ?? [];
  if (method === 'POST' && url === '/razorpay/payment_links') {
    const { amount, currency, reference_id: order, expire_by: until } = JSON.parse(body);
    const number = createHash('sha256').update(order).digest('hex').slice(0, 24);
    if (pages.has(`plink_${number}`))
      return refused(res, 'payment link with given reference_id already exists');
    const page = {
      id: `plink_${number}`,
      short_url: `https://rzp.io/i/fixture_${number}`,
      reference_id: order,
      status: 'created',
      amount,
      amount_paid: 0,
      currency,
      expire_by: until,
      payments: null,
    };
    pages.set(page.id, page);
    return json(res, 200, page);
  }
  if (method === 'GET' && reference)
    return json(res, 200, {
      payment_links: [...pages.values()].filter((page) => page.reference_id === reference),
    });
  const page = pages.get(id);
  if (!page) return refused(res, 'The id provided does not exist');
  if (method === 'POST' && page.status !== 'created')
    return refused(res, `Payment link is already ${page.status}`);
  if (method === 'POST' && action === 'cancel') page.status = 'cancelled';
  if (method === 'POST' && action === 'pay')
    Object.assign(page, {
      status: 'paid',
      amount_paid: page.amount,
      payments: [
        {
          payment_id: `pay_${id.slice(6)}`,
          amount: page.amount,
          status: 'captured',
          method: 'upi',
          created_at: Math.floor(Date.now() / 1000),
        },
      ],
    });
  return json(res, 200, page);
}
const isJpeg = (url) => url?.startsWith('data:image/jpeg;base64,');
/** Groq answers in OpenAI's format. Only Qwen can look at pictures, or be told to hide its thoughts. */
function groq(res, { model, messages, max_tokens: most, ...settings }) {
  const content = messages.at(-1).content;
  const system = messages.length > 1 ? messages[0].content : '';
  const qwen = model === 'qwen/qwen3.8-27b';
  const right =
    (qwen || settings.reasoning_format === undefined) &&
    (settings.reasoning_effort !== 'none' || qwen) &&
    (!Array.isArray(content) ||
      (qwen &&
        content
          .filter((part) => part.type === 'image_url')
          .every((part) => isJpeg(part.image_url?.url))));
  if (!right || !MODELS.groq.includes(model) || !(most > 0))
    return json(res, 400, { error: { message: 'not what Groq takes' } });
  return openAi(res, reply(system));
}
function anthropic(req, res, { model, system, messages }) {
  const content = messages.at(-1).content;
  const pictures = Array.isArray(content) ? content.filter((part) => part.type === 'image') : [];
  if (
    !req.headers['x-api-key']?.startsWith('sk-ant-') ||
    !MODELS.anthropic.includes(model) ||
    !pictures.every((part) => part.source.media_type === 'image/jpeg')
  )
    return json(res, 400, { error: { message: 'not what Anthropic takes' } });
  const said = reply(system?.[0]?.text ?? '');
  return claude(res, said === ANSWER ? [`• ${model} answers this one.\n`] : said);
}
function own(req, res, { model, messages }) {
  if (req.headers.authorization !== 'Bearer fixture-own-key' || !MODELS.own.includes(model))
    return json(res, 401, { error: { message: 'not the key of this user' } });
  const said = reply(messages.length > 1 ? messages[0].content : '');
  return openAi(res, said === ANSWER ? ['• Your own key answers this one.\n'] : said);
}
export function fakeProviders() {
  const server = createServer(async (req, res) => {
    if (/wrong/.test(req.headers.authorization ?? '')) {
      json(res, 401, { error: { message: 'no such key' } });
      return;
    }
    const list = /^\/(\w+)\/models(\?|$)/.exec(req.url);
    if (list && MODELS[list[1]]) {
      json(res, 200, { data: MODELS[list[1]].map((id) => (typeof id === 'string' ? { id } : id)) });
      return;
    }
    if (req.url === '/openrouter/key') {
      json(res, 200, { data: { limit_remaining: 18.4 } });
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [, speech] = /^\/deepgram(\/.*)$/.exec(req.url) ?? [];
    if (speech) {
      deepgram(res, speech, req.headers.authorization ?? '');
      return;
    }
    // The account of somebody with their own key.
    if (req.url === '/v1/auth/grant') {
      json(res, 200, { access_token: 'fake-short-lived-grant', expires_in: 60 });
      return;
    }
    if (req.url.startsWith('/razorpay/')) {
      razorpay(req, res, Buffer.concat(chunks).toString());
      return;
    }
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      res.statusCode = 400;
      res.end();
      return;
    }
    if (req.url === '/groq/chat/completions') await groq(res, body);
    else if (req.url === '/anthropic/messages') await anthropic(req, res, body);
    else if (req.url === '/own/chat/completions') await own(req, res, body);
    else json(res, 404, { error: { message: 'Unknown fixture route' } });
  });
  const sockets = new WebSocketServer({
    server,
    path: EAR,
    verifyClient: ({ req }, answer) =>
      answer(!req.headers.authorization?.includes(FULL), 429, 'Too Many Requests'),
  });
  sockets.on('connection', (socket) => {
    let received = false;
    socket.on('message', (_data, binary) => {
      if (!binary || received) return;
      received = true;
      socket.send(
        JSON.stringify({
          type: 'Results',
          channel_index: [0, 1],
          channel: {
            alternatives: [
              {
                transcript: 'How do you design reliable software?',
                words: [{ word: 'software', start: 0, end: 0.02 }],
              },
            ],
          },
          is_final: true,
          speech_final: true,
        }),
      );
    });
  });
  server.listen(8787, '127.0.0.1');
  return async () => {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    await new Promise((resolve) => server.close(resolve));
  };
}
if (process.argv[1]?.endsWith('fake-providers.mjs')) {
  fakeProviders();
  console.log('Fake Groq, Claude and Deepgram on 127.0.0.1:8787; never use with production.');
}
