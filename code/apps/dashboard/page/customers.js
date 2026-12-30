import { $, call, clock, copyOf, isToday, run, twice } from './common.js';

const KINDS = {
  free: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  keys: 'Own keys',
  ended: 'Ended',
  held: 'On hold',
  open: 'Not confirmed',
};
/** So many lines stand there at first, and more only when they are asked for. */
const LINES = 200;

let view;
/** Which kind of account is shown, or all of them. */
let only = null;
let lines = LINES;
/** Who was there at the last look, and with how many payments, so that what is new can be seen. */
let known;
const mark = ({ email, payments }) => `${email} ${payments.length}`;

const day = (ms) =>
  isToday(ms)
    ? `Today, ${clock(ms)}`
    : new Date(ms).toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
        ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
      });
const money = (amount, currency) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: amount % 100 ? 2 : 0,
  }).format(amount / 100);

/** What has really come in, less what went back: rupees first, and dollars if there are any. */
function sum(payments) {
  const of = (currency) =>
    payments
      .filter((payment) => !payment.test && payment.currency === currency)
      .reduce((all, { amount, refunded }) => all + amount - refunded, 0);
  const [rupees, dollars] = [of('INR'), of('USD')];
  return [rupees || !dollars ? money(rupees, 'INR') : '', dollars ? money(dollars, 'USD') : '']
    .filter(Boolean)
    .join(' + ');
}
const real = ({ payments }) => payments.filter(({ test }) => !test);

/** With what somebody uses ACED now. A plan and own keys can go together. */
function kindsOf({ confirmed, plan, until, ownKeys, held }) {
  if (!confirmed) return ['open'];
  if (held) return ['held'];
  const lasts = plan && until > Date.now();
  const kinds = [lasts && plan, ownKeys && 'keys', plan && !lasts && !ownKeys && 'ended'];
  const found = kinds.filter(Boolean);
  return found.length ? found : ['free'];
}

function cell(row, main, more = '') {
  const [first, second] = row.children;
  first.replaceChildren(...[main].flat());
  second.textContent = more;
}
const chip = (kind) => {
  const it = document.createElement('span');
  it.className = 'chip';
  it.dataset.kind = kind;
  it.textContent = KINDS[kind];
  return it;
};

function lineOf(customer) {
  const row = copyOf('customer');
  const [number, who, plan, paid, joined] = row.children;
  const kinds = kindsOf(customer);
  number.textContent = customer.number;
  const open = document.createElement('button');
  Object.assign(open, { type: 'button', textContent: customer.email || 'No email' });
  open.addEventListener('click', () => details(customer));
  cell(who, open, customer.name);
  const before = customer.plan && ['ended', 'held'].includes(kinds[0]);
  cell(
    plan,
    kinds.map(chip),
    kinds.includes(customer.plan)
      ? customer.renewal
        ? customer.renewal === 'cancelling'
          ? 'cancellation requested'
          : customer.renewal +
            ' ' +
            new Date(customer.until).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              timeZone: 'Asia/Kolkata',
            })
        : `until ${day(customer.until)}`
      : before
        ? `${KINDS[customer.plan]}${kinds[0] === 'ended' ? `, ${day(customer.until)}` : ''}`
        : '',
  );
  const got = real(customer);
  const [last] = got;
  const back = got.some(({ refunded }) => refunded > 0);
  if (last) {
    const disputed = got.some((payment) => payment.disputed);
    cell(paid, sum(got), disputed ? 'Disputed' : back ? 'Refunded' : day(last.at));
    paid.dataset.warning = disputed || back;
  } else if (customer.payments.length) cell(paid, 'Test', 'No money');
  paid.dataset.none = !last;
  cell(
    joined,
    ...(isToday(customer.joined) ? ['Today', clock(customer.joined)] : [day(customer.joined)]),
  );
  row.dataset.fresh = !!known && !known.has(mark(customer));
  return row;
}

function show() {
  const { customers, dollars } = view;
  const words = $('find').value.toLowerCase().split(/\s+/).filter(Boolean);
  const count = {};
  for (const customer of customers)
    for (const kind of kindsOf(customer)) count[kind] = (count[kind] ?? 0) + 1;
  if (only && !count[only]) only = null;

  /* The sums above. */
  const [accounts, paying, received] = $('totals').children;
  const tell = (tile, main, more) => {
    tile.children[1].textContent = main;
    tile.children[2].textContent = more;
  };
  const month = new Date();
  month.setHours(0, 0, 0, 0);
  month.setDate(1);
  const since = (ms) => ms >= month.getTime();
  const inMonth = (what) => `${what} in ${month.toLocaleDateString([], { month: 'long' })}`;
  const confirmed = customers.filter((customer) => customer.confirmed);
  tell(
    accounts,
    confirmed.length.toLocaleString(),
    inMonth(confirmed.filter(({ joined }) => since(joined)).length),
  );
  const now = confirmed.filter(
    (customer) =>
      real(customer).length && !['free', 'ended', 'held'].includes(kindsOf(customer)[0]),
  );
  tell(
    paying,
    now.length.toLocaleString(),
    ['starter', 'pro', 'keys']
      .map((kind) => [now.filter((customer) => kindsOf(customer).includes(kind)).length, kind])
      .filter(([many]) => many)
      .map(([many, kind]) => `${many} ${KINDS[kind]}`)
      .join(', ') || 'Nobody yet',
  );
  const all = customers.flatMap(real);
  tell(received, sum(all), inMonth(sum(all.filter(({ at }) => since(at)))));
  const [, abroad, about] = $('abroad').children;
  abroad.textContent = dollars ? 'Pay in dollars' : 'Pay in rupees';
  about.textContent = dollars === null ? 'Dollars: next version' : '';
  turn.hidden = dollars === null;
  monthly.hidden = view.renews == null;
  calmMonthly();
  calm();

  /* Whom to show. */
  $('kinds').replaceChildren(
    ...[null, ...Object.keys(KINDS)]
      .filter((kind) => kind === null || kind === 'free' || count[kind])
      .map((kind) => {
        const button = document.createElement('button');
        const many = document.createElement('small');
        many.textContent = (kind ? (count[kind] ?? 0) : customers.length).toLocaleString();
        button.type = 'button';
        button.append(kind ? KINDS[kind] : 'All', many);
        button.setAttribute('aria-pressed', String(only === kind));
        button.addEventListener('click', () => {
          only = kind;
          lines = LINES;
          show();
        });
        return button;
      }),
  );
  const fits = customers.filter(
    (customer) =>
      (!only || kindsOf(customer).includes(only)) &&
      words.every((word) => `${customer.email} ${customer.name}`.toLowerCase().includes(word)),
  );
  $('people').tBodies[0].replaceChildren(...fits.slice(0, lines).map(lineOf));
  $('people').hidden = fits.length === 0;
  $('nobody').textContent = fits.length
    ? ''
    : customers.length
      ? 'Nobody fits that.'
      : 'Nobody yet. The first account shows up here by itself.';
  $('more').hidden = fits.length <= lines;
  $('more').textContent = `Show all ${fits.length.toLocaleString()}`;
}

/** One customer, with every payment and its number at Razorpay. */
function details({ email, name, joined, confirmed, payments }) {
  const dialog = $('one');
  const [title, about, list] = dialog.children;
  title.textContent = email || 'No email';
  about.textContent = [
    name,
    `Joined ${day(joined)}`,
    !confirmed && 'The link in the email is not opened yet',
  ]
    .filter(Boolean)
    .join(' · ');
  list.replaceChildren(
    ...payments.map(({ what, at, amount, currency, refunded, disputed, test, id }) => {
      const item = copyOf('payment');
      const [plan, paid, when, number] = item.children;
      plan.textContent = KINDS[what];
      paid.textContent = money(amount, currency);
      when.textContent = [
        `${day(at)}${isToday(at) ? '' : `, ${clock(at)}`}`,
        test && 'only a test, no money',
        refunded > 0 && `${money(refunded, currency)} refunded`,
        disputed && 'disputed',
      ]
        .filter(Boolean)
        .join(' · ');
      number.textContent = id ?? '';
      return item;
    }),
  );
  if (!payments.length) {
    const none = document.createElement('li');
    none.textContent = 'No payment yet.';
    list.append(none);
  }
  dialog.showModal();
}

$('find').addEventListener('input', () => {
  lines = LINES;
  if (view) show();
});
$('more').addEventListener('click', () => {
  lines = Infinity;
  show();
});
const [, , , turn, problem, monthly, monthlyProblem] = $('abroad').children;
const calmMonthly = twice(
  monthly,
  () => (view?.renews ? 'Back to single payments' : 'Renew every month'),
  () => (view.renews ? 'Really?' : 'Razorpay allows subscriptions now'),
  () => run(monthly, monthlyProblem, async () => keep(await call('renews', !view.renews))),
);
const calm = twice(
  turn,
  () => (view?.dollars ? 'Back to rupees' : 'Allow dollars'),
  () => (view.dollars ? 'Really?' : 'Razorpay takes foreign cards now'),
  () => run(turn, problem, async () => keep(await call('dollars', !view.dollars))),
);

/** Draws only what has changed, so that nothing jumps under the mouse. */
let drawn = '';
function keep(next) {
  view = next;
  const now = `${new Date().toDateString()} ${JSON.stringify([next.customers, next.dollars, next.renews])}`;
  if (now !== drawn) show();
  drawn = now;
  known = new Set(next.customers.map(mark));
  $('customers').dataset.state = 'ready';
}
export const look = async () => keep(await call('customers'));
