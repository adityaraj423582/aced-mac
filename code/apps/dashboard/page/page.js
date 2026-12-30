import { $, call, clock, copyOf, isToday, run as runOnce, twice } from './common.js';
import { look } from './customers.js';

const PLANS = {
  trial: { name: 'Free', picture: 'k2' },
  starter: { name: 'Starter', picture: 'kanchenjunga' },
  pro: { name: 'Pro', picture: 'everest' },
};
const nameOf = (place) => PLANS[place]?.name ?? 'the backup';
/** What a key is like, in one word where that will do. */
const STATES = {
  none: 'No key',
  unknown: 'Checking…',
  works: 'Works',
  ready: 'Ready',
  used: 'In use',
  refused: 'Not accepted',
  empty: 'Empty',
  unreachable: 'No reply',
  blocked: 'Off',
};
const CLOSED = {
  'provider-spend': 'Deepgram counted more than a day may cost.',
  'unexpected-provider-api':
    'A Deepgram key was used for something ACED never does. Look there first, and make a new key if you do not know why.',
};
const EXAMPLE = 'How do you handle a delivery that is going to be late?';
/** The page looks again this often, so that nothing on it is old: customers first of all. */
const LOOK_MS = 15_000;
const REFRESH_MS = 60_000;
/** Every so many times the companies are asked about their keys again, too. */
const CHECK_EVERY = 10;

let view;
/** The page of the dashboard that shows. */
let tab = 'customers';

/** A sum for one answer keeps the digits that matter, everything else is dollars and cents. */
const small = (sum) => (sum >= 0.1 ? `$${sum.toFixed(2)}` : `$${Number(sum.toPrecision(2))}`);
const money = (sum) =>
  `$${sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (ms) =>
  isToday(ms)
    ? clock(ms)
    : new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'long' }) + `, ${clock(ms)}`;
const each = (price) => (price === null ? 'Price not known' : `About ${small(price)} an answer`);

/** What goes wrong may have failed because something else is saved by now. */
const run = (button, problem, work) =>
  runOnce(button, problem, work, () => view && void refresh().catch(() => {}));

function notice(text, does, work) {
  const box = $('notice');
  box.hidden = !text;
  if (!text) return;
  const [words, button] = box.children;
  words.textContent = text;
  button.textContent = does;
  button.onclick = () => run(button, words, work);
}
function label(state, kind, text = STATES[kind]) {
  state.dataset.state = kind;
  state.textContent = text;
}

/* ---------- Places for keys ---------- */
/** Words with links to the pages on which keys are made: { groq: 'Groq' } is one of them. */
function say(target, ...words) {
  target.replaceChildren(
    ...words.map((word) => {
      if (typeof word === 'string') return word;
      const [[site, name]] = Object.entries(word);
      const link = document.createElement('button');
      Object.assign(link, { type: 'button', className: 'quiet', textContent: name });
      link.addEventListener('click', () => window.desk.link(site));
      return link;
    }),
  );
}

/** A field while there is no key, and one quiet line once there is. */
function keyPart(place, name) {
  const part = copyOf('key');
  const [has, replace, form, hint, more, problem] = part.children;
  const [title, left] = has.children;
  const [cancel, remove] = more.children;
  const [field, save] = form.children;
  field.setAttribute('aria-label', `Key for ${name}`);
  const close = () => {
    field.value = problem.textContent = '';
    part.dataset.mode = 'saved';
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void run(save, problem, () => send(place, field, close));
  });
  replace.addEventListener('click', () => {
    part.dataset.mode = 'replacing';
    calm();
    field.focus();
  });
  cancel.addEventListener('click', close);
  field.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape' && part.dataset.mode === 'replacing') close();
  });
  const calm = twice(
    remove,
    () => 'Remove key',
    () => 'Really remove it?',
    () =>
      run(remove, problem, async () => {
        const answer = await call('remove', place);
        close();
        show(answer);
      }),
  );
  return {
    part,
    /** `where` says where to get one, and `warning` what is the matter with the one that is there. */
    show(key, where, warning) {
      if (!key) part.dataset.mode = 'empty';
      else if (part.dataset.mode === 'empty') part.dataset.mode = 'saved';
      field.placeholder = key ? 'Paste the new key' : 'Paste a key';
      hint.dataset.warning = !!key;
      if (!key) {
        title.textContent = left.textContent = '';
        return say(hint, ...where);
      }
      title.textContent = `${key.company} ····${key.end}`;
      left.textContent = Number.isFinite(key.credit) ? `${money(key.credit)} left` : '';
      const hearing = place === 'deepgram' || place === 'deepgramBackup';
      if (hearing && !left.textContent && key.state !== 'unknown')
        left.textContent = key.billingDenied ? 'Balance hidden' : 'Balance unavailable';
      hint.textContent =
        key.text ||
        warning ||
        (key.billingDenied ? 'This key needs permission to read the Deepgram balance.' : '');
    },
  };
}

/** The key leaves the page here. The field is empty again as soon as it is saved. */
async function send(place, field, close, more = {}) {
  if (!field.value.trim()) throw new Error('Paste the key first.');
  const answer = await call('save', place, { key: field.value, ...more });
  if (answer.ask) return askWhose((company) => send(place, field, close, company));
  close();
  show(answer);
}

/* ---------- Answers: the plans, and the backup behind them ---------- */
const cards = {};
for (const place of [...Object.keys(PLANS), 'backup']) {
  const card = place === 'backup' ? $('backup') : copyOf('plan');
  if (place !== 'backup') {
    card.dataset.picture = PLANS[place].picture;
    card.querySelector('h3').textContent = PLANS[place].name;
    $('backup').before(card);
  }
  const key = keyPart(place, nameOf(place));
  card.append(key.part);
  card.querySelector('[data-do=pick]').addEventListener('click', () => pick(place));
  const test = card.querySelector('[data-do=try]');
  test.addEventListener('click', () => {
    if (view?.simulator) return tryOnce(place);
    const started = performance.now();
    void run(test, key.part.querySelector('.problem'), async () => {
      show(await call('check'));
      test.textContent = `${Math.round(performance.now() - started)} ms`;
    });
  });
  cards[place] = { card, key };
}

function showAnswers(place) {
  const { card, key } = cards[place];
  const { key: own, now, models } = view.answers[place];
  const [model, price] = card.querySelector('.model').children;
  model.textContent = now?.name ?? 'No answers yet';
  price.textContent = now
    ? each(now.price)
    : own?.state === 'blocked'
      ? ''
      : 'Paste a key to start';
  const [change, test] = card.querySelectorAll('.does button');
  if (!view.simulator) test.textContent = 'Check';
  change.disabled = models.length === 0;
  test.disabled = !now;
  key.show(own, ['From ', { groq: 'Groq' }, ' or ', { openrouter: 'OpenRouter' }]);
  const state = card.querySelector('.state');
  if (now && now.from !== place)
    label(
      state,
      'helped',
      now.from === 'backup' ? 'On the backup' : `On the key of ${nameOf(now.from)}`,
    );
  else label(state, own?.state ?? 'none');
}

function showBackup() {
  const { card, key } = cards.backup;
  showAnswers('backup');
  const { key: own } = view.answers.backup;
  const plans = Object.keys(PLANS).map((plan) => view.answers[plan]);
  card.dataset.empty = !own;
  if (own?.company === 'OpenRouter' && own.state === 'works')
    label(card.querySelector('.state'), 'stored', view.simulator ? 'Ready to test' : 'Stored');
  else if (own?.state === 'works')
    label(
      card.querySelector('.state'),
      plans.some(({ now }) => now?.from === 'backup') ? 'used' : 'ready',
    );
  const others = new Set(plans.map((plan) => plan.key?.company));
  key.show(own, [
    'Best from another company: ',
    others.has('OpenRouter') ? { groq: 'Groq' } : { openrouter: 'OpenRouter' },
  ]);
  const about = card.querySelector('.about p');
  about.dataset.warning = view.tied.answers;
  about.textContent =
    own?.state === 'blocked'
      ? 'This backup is off.'
      : own?.company === 'OpenRouter'
        ? 'For all three, if a key fails. Currently off for interviews.'
        : view.tied.answers
          ? `Also ${own.company}: no help when ${own.company} is down`
          : 'For all three, if a key fails';
}

/* ---------- Hearing ---------- */
const ears = Object.fromEntries(
  [
    ['main', 'deepgram', 'Main'],
    ['backup', 'deepgramBackup', 'Backup'],
  ].map(([ear, place, name]) => {
    const row = copyOf('ear');
    const key = keyPart(place, `hearing, ${name}`);
    row.firstElementChild.textContent = name;
    row.append(key.part);
    $('hearing').append(row);
    return [ear, { state: row.querySelector('.state'), key }];
  }),
);
function showHearing() {
  const { main, backup, now } = view.hearing;
  label(ears.main.state, main?.state ?? 'none');
  if (main?.accessOnly && main.state === 'works') ears.main.state.textContent = 'Access OK';
  ears.main.key.show(main, ['From ', { deepgram: 'Deepgram' }]);
  const spare = now === 'backup' ? 'used' : 'ready';
  label(ears.backup.state, backup?.state === 'works' ? spare : (backup?.state ?? 'none'));
  ears.backup.key.show(
    backup,
    ['From a second ', { deepgram: 'Deepgram' }, ' account'],
    view.tied.hearing && 'Same account as Main: both run out together',
  );
}

/* ---------- Money ---------- */
const cents = (sum) => (sum > 0 && sum < 0.005 ? 'Under $0.01' : money(sum));
/** What the sliders stop at, in dollars a day. Anything else can be typed. */
const STOPS = [0, 0.5, 1, 1.5, 2, 3, 5, 7.5, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 500, 1000];
/** About what one costs: hearing it, and with the answers. What is set aside comes first (ledger.ts). */
const TRIAL = { hears: 0.277, costs: 0.29 };
const HOUR = { hears: 0.554, costs: 0.75 };
/** How many begin on one day: only while less than `newUntil` of the limit is gone. */
const fits = (limit, newUntil, { hears, costs }) =>
  Math.max(0, Math.floor((limit * newUntil - hears) / costs + 1e-9) + 1);
const many = (n, one, more) => `About ${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const limits = $('limits');
const [forAll, forFree] = [...limits.querySelectorAll('.limit')].map((box) => ({
  box,
  field: box.querySelector('.sum input'),
  slide: box.querySelector('.slide'),
  says: box.querySelector('p'),
}));
const typed = ({ field }) => Number(field.value.replace(',', '.') || NaN);
/** Puts the slider and the words to what stands in the fields. */
function showLimits() {
  for (const it of [forAll, forFree]) {
    const sum = typed(it);
    const after = STOPS.findIndex((stop) => stop >= sum);
    const at = after < 0 ? STOPS.length - 1 : after;
    it.slide.max = STOPS.length - 1;
    it.slide.value = at;
    it.slide.style.setProperty('--at', at / (STOPS.length - 1));
    it.slide.setAttribute('aria-valuetext', `$${it.field.value} a day`);
    it.field.style.width = `${Math.max(1, it.field.value.length)}ch`;
    const n = Number.isFinite(sum)
      ? fits(sum, view.money.newUntil, it === forAll ? HOUR : TRIAL)
      : 0;
    it.says.textContent =
      it === forAll
        ? many(n, 'hour of interviews', 'hours of interviews')
        : many(n, 'full free trial', 'full free trials');
  }
}
/** Free is a part of all of it: the one that was moved leads. */
function keepOrder(it) {
  if (typed(forFree) > typed(forAll))
    (it === forAll ? forFree : forAll).field.value = it.field.value;
  showLimits();
}
limits.addEventListener('input', ({ target }) => {
  limits.dataset.changed = '';
  const it = [forAll, forFree].find(({ slide }) => slide === target);
  if (!it) return showLimits();
  it.field.value = STOPS[Number(target.value)];
  keepOrder(it);
});
// What is typed counts once it is finished: the 1 of a 15 is no limit yet.
for (const it of [forAll, forFree]) it.field.addEventListener('change', () => keepOrder(it));
function showMoney() {
  const it = view.money;
  $('money').hidden = limits.hidden = !it;
  if (!it) return;
  const { since, other, ...used } = it.used;
  $('since').textContent = since
    ? `Since ${new Date(`${since}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`
    : '';
  // One scale for all three, so that their lengths can be compared. There is no limit to it.
  const most = Math.max(...Object.values(used));
  const part = (sum) => `${most ? (sum / most) * 100 : 0}%`;
  for (const row of document.querySelectorAll('.spend')) {
    const sum = used[row.dataset.of];
    row.querySelector('b').textContent = cents(sum);
    const bar = row.querySelector('.bar');
    const [own, others] = bar.children;
    own.style.width = part(others ? sum - other : sum);
    if (others) others.style.width = part(other);
    bar.setAttribute('aria-valuemax', most.toFixed(2));
    bar.setAttribute('aria-valuenow', sum.toFixed(2));
  }
  $('other').textContent = other >= 0.005 ? `${money(other)} of it Other use and tests` : '';
  limits.querySelector('.full').textContent = it.full
    ? 'No new interview can start today. Raise the limit to go on.'
    : it.freeFull
      ? 'Nobody in Free can start today. Raise the limit to go on.'
      : '';
  if (!('changed' in limits.dataset)) {
    forAll.field.value = it.day;
    forFree.field.value = it.free;
    showLimits();
  }
}
limits.addEventListener('submit', (event) => {
  event.preventDefault();
  void run(limits.querySelector('button'), limits.querySelector('.problem'), async () => {
    const answer = await call('limit', typed(forAll), typed(forFree));
    delete limits.dataset.changed;
    show(answer);
  });
});

/* ---------- All of it ---------- */
/** What stands at the top right: of the customers, how new it is, and of the keys, since when. */
const says = { customers: 'One moment…', keys: 'One moment…' };
function tell(page, text) {
  says[page] = text;
  $('saved').textContent = says[tab];
}

function show(next) {
  view = next;
  $('keys').dataset.state = 'ready';
  for (const plan of Object.keys(PLANS)) showAnswers(plan);
  showBackup();
  showHearing();
  showMoney();
  const { at, usedSince, ever } = view.saved;
  tell(
    'keys',
    !at
      ? 'No keys yet'
      : usedSince
        ? `Live since ${when(usedSince)}`
        : `Saved ${when(at)}, live ${ever ? 'within a minute' : 'with the next version'}`,
  );
  // Seen from the other page too: a key that does not work, or a day whose money is gone.
  const all = [
    ...Object.values(view.answers).map(({ key }) => key),
    view.hearing.main,
    view.hearing.backup,
  ];
  document.querySelector('[data-tab=keys]').dataset.warning =
    all.some((key) => ['refused', 'empty'].includes(key?.state)) ||
    !!(view.money?.full || view.money?.freeFull);
  const { open, closedAt, closedBecause } = view.money ?? { open: true };
  if (view.unreadable)
    notice('The saved keys cannot be read. Paste them again.', 'Look again', async () =>
      show(await call('load')),
    );
  else if (!open)
    notice(
      [
        `Nobody can start an interview: ACED is closed${closedAt ? ` since ${when(closedAt * 1000)}` : ''}.`,
        CLOSED[closedBecause],
      ]
        .filter(Boolean)
        .join(' '),
      'Open again',
      async () => show(await call('reopen')),
    );
  else notice('');
}

/* ---------- Windows over the page ---------- */
for (const link of document.querySelectorAll('[data-link]'))
  link.addEventListener('click', () => window.desk.link(link.dataset.link));
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('.close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => event.target === dialog && dialog.close());
}
const line = (name, about, click, now) => {
  const button = document.createElement('button');
  button.type = 'button';
  const title = document.createElement('b');
  title.textContent = name;
  const more = document.createElement('span');
  more.textContent = about;
  button.append(title, more);
  if (now) button.setAttribute('aria-current', 'true');
  button.addEventListener('click', () => click(button));
  const item = document.createElement('li');
  item.append(button);
  return item;
};

function pick(place) {
  const dialog = $('pick');
  const { models, chosen, key } = view.answers[place];
  const [title, about, search, list] = dialog.children;
  title.textContent = `Model for ${nameOf(place)}`;
  const say = `${models.length} from ${key.company}`;
  search.value = '';
  const choose = (model) => (button) =>
    run(button, about, async () => {
      show(await call('choose', place, model));
      dialog.close();
    });
  const fill = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const fits = ({ id, name }) =>
      words.every((word) => `${id} ${name}`.toLowerCase().includes(word));
    list.replaceChildren(
      ...(words.length ? [] : [line('Automatic', `now ${models[0].name}`, choose(null), !chosen)]),
      ...models
        .filter(fits)
        .map(({ id, name, price }) => line(name, each(price), choose(id), id === chosen)),
    );
    about.textContent = list.children.length ? say : 'No model has that name.';
  };
  search.oninput = fill;
  fill();
  dialog.showModal();
}

/** A key that does not say whose it is: it goes to nobody until that has been picked. */
function askWhose(sendTo) {
  const dialog = $('whose');
  const problem = dialog.querySelector('.problem');
  const form = dialog.querySelector('form');
  problem.textContent = '';
  form.reset();
  const use = (more) => async () => {
    await sendTo(more);
    dialog.close();
  };
  dialog
    .querySelector('ul')
    .replaceChildren(
      ...view.companies.map(({ id, name }) =>
        line(name, '', (button) => run(button, problem, use({ company: id }))),
      ),
    );
  form.onsubmit = (event) => {
    event.preventDefault();
    const more = { url: form.elements.url.value, model: form.elements.model.value };
    void run(form.querySelector('button'), problem, use(more));
  };
  dialog.showModal();
}

function tryOnce(place) {
  const dialog = $('try');
  const [title, about, form, answer, facts, problem] = dialog.children;
  const { price } = view.answers[place].now;
  title.textContent = `Test ${nameOf(place)}`;
  about.textContent = `One real question${price === null ? '' : `, for about ${small(price)}`}`;
  const question = form.querySelector('textarea');
  question.value = EXAMPLE;
  answer.textContent = facts.textContent = problem.textContent = '';
  form.onsubmit = (event) => {
    event.preventDefault();
    answer.textContent = facts.textContent = '';
    void run(form.querySelector('button'), problem, async () => {
      const { tried } = await call('tryOnce', place, question.value);
      answer.textContent = tried.text;
      const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
      facts.textContent = [
        tried.by,
        `first words ${seconds(tried.firstMs)}`,
        `done ${seconds(tried.readyMs)}`,
        small(tried.dollars),
      ].join(' · ');
      if (tried.instead) problem.textContent = `The first choice failed: ${tried.instead}`;
    });
  };
  dialog.showModal();
}

/* ---------- From the start on ---------- */
async function refresh() {
  show(await call('load'));
  const { answers, hearing } = view;
  const keys = [hearing.main, hearing.backup, ...Object.values(answers).map(({ key }) => key)];
  if (keys.some((key) => key?.state === 'unknown')) show(await call('check'));
}
/** The customers as they are now. When they cannot be read, the page says how old it is. */
let seen = 0;
async function lookAgain() {
  try {
    await look();
    seen = Date.now();
    tell('customers', `Up to date, ${clock(seen)}`);
  } catch (error) {
    tell('customers', seen ? `${error.message} This is from ${clock(seen)}.` : '');
    throw error;
  }
}
/** Without a sign-in there is nothing to show. */
async function begin() {
  const answers = await Promise.allSettled([lookAgain(), refresh()]);
  const [failed] = answers.filter(({ status }) => status === 'rejected');
  if (!failed) return;
  const { message } = failed.reason;
  const signIn = /^Sign in/.test(message);
  if (signIn || !view) tell('keys', '');
  notice(message, signIn ? 'Sign in with Google' : 'Try again', async () => {
    if (signIn) await call('signIn');
    await Promise.all([lookAgain(), refresh()]);
  });
}
const tabs = [...document.querySelectorAll('[data-tab]')];
for (const button of tabs)
  button.addEventListener('click', () => {
    tab = button.dataset.tab;
    for (const other of tabs) {
      other.toggleAttribute('aria-current', other === button);
      $(other.dataset.tab).hidden = other !== button;
    }
    $('again').textContent = tab === 'customers' ? 'Refresh' : 'Check again';
    $('saved').textContent = says[tab];
    scrollTo(0, 0);
    if (tab === 'customers') void lookAgain().catch(() => {});
  });
$('again').addEventListener('click', () =>
  run($('again'), $('saved'), async () =>
    tab === 'customers' ? lookAgain() : show(await call('check')),
  ),
);

const quiet = () => document.hidden || document.querySelector('dialog[open]');
const lookNow = () => {
  if (tab === 'customers' && seen && !quiet()) void lookAgain().catch(() => {});
};
setInterval(lookNow, LOOK_MS);
// Back from Razorpay, say: what has just been paid is there at once.
addEventListener('focus', lookNow);
let looks = 0;
setInterval(() => {
  if (view && !quiet() && !document.querySelector('button:disabled:not(.does *)'))
    void (++looks % CHECK_EVERY ? refresh() : call('check').then(show)).catch(() => {});
}, REFRESH_MS);
void begin();
