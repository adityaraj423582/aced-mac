import {
  OFFER,
  OWN_KEYS_PACK,
  dollarPrice,
  packPrice,
  type Currency,
  type PublicState,
  type USAGE_PACKS,
} from '@aced/core';
import { make } from '../shared/dom';

export type Pack = (typeof USAGE_PACKS)[number];
type Kind = 'starter' | 'pro';

/**
 * What the plan cards say: the words of the website's own cards (apps/web/scripts/build.mjs). What runs
 * today stands in TODAY, below them, until the server does all of it (docs/payments.md).
 */
const CARDS: Record<
  Kind,
  { use: string; models: [mark: string, name: string][]; gives: [lead: string, rest: string][] }
> = {
  starter: {
    use: 'High-level, high-limit answers',
    models: [
      ['claude', 'Sonnet 5.6'],
      ['openai', 'Sol 6'],
      ['gemini', 'Neon 4'],
    ],
    gives: [
      ['High-limit AI answers', ' and notes'],
      ['10 coding answers', ' included'],
      ['Overlay hidden', ' on screen share'],
      ['Every feature', ' unlocked'],
    ],
  },
  pro: {
    use: 'Hardest questions, unlimited answers',
    models: [
      ['claude', 'Fable 5.2'],
      ['openai', 'Astra 6'],
      ['gemini', 'Carbon 4'],
    ],
    gives: [
      ['Unlimited everything', ''],
      ['Unlimited coding answers', ''],
      ['Overlay hidden', ' on screen share'],
      ['Our most advanced AI,', ' tuned to your interview and every past question'],
      ['Priority support', ''],
    ],
  },
};
export const TODAY =
  'The models named above are not in yet: until then every plan answers with the same model. Each ' +
  'plan has a limit, shown under Usage, and allows up to 10 coding answers an hour.';

export const kindOf = (id: string | null | undefined): Kind | null =>
  id?.startsWith('starter') ? 'starter' : id?.startsWith('pro') ? 'pro' : null;
export const money = (currency: string, amount: number) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: amount % 100 ? 2 : 0,
  }).format(amount / 100);

/** In India people pay in rupees, by UPI too. Whoever is somewhere else is offered dollars first. */
let picked: Currency = /^Asia\/(Kolkata|Calcutta)$/.test(
  new Intl.DateTimeFormat().resolvedOptions().timeZone,
)
  ? 'INR'
  : 'USD';
export const payIn = (currency: Currency) => void (picked = currency);
/** What the next payment is made in. There is a choice only once the server takes dollars. */
export const payingIn = ({ account }: PublicState): Currency => (account?.dollars ? picked : 'INR');
type Sold = Parameters<typeof packPrice>[0];
const priceIn = (currency: Currency, pack: Sold, now = Date.now() / 1000) =>
  (currency === 'USD' && dollarPrice(pack, now)) || packPrice(pack, now);
/** What interviews with own keys cost, once. */
export function ownKeysPrice(state: PublicState) {
  const { currency, amount } = priceIn(payingIn(state), OWN_KEYS_PACK);
  return money(currency, amount);
}

export function tick() {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(space, 'path');
  path.setAttribute('d', 'm5 12.5 4.5 4.5L19 7.5');
  svg.append(path);
  return svg;
}

/** One plan, as it stands on the website, with the button that buys it. */
export function planCard(
  pack: Pack,
  options: { currency: Currency; disabled: boolean; renews: boolean; buy: () => void },
) {
  const now = Date.now() / 1000;
  const kind = kindOf(pack.id) ?? 'starter';
  const { use, models, gives } = CARDS[kind];
  // The price that is charged, and in no other currency.
  const charged = priceIn(options.currency, pack, now);
  const card = make('div', 'plan ways');
  card.dataset.kind = kind;
  card.dataset.currency = charged.currency;
  if (options.renews) card.dataset.monthly = charged.currency;

  const top = make('div', 'plan-top');
  const name = make('h3', '', pack.name);
  if (charged.was) name.append(make('span', 'plan-tag', OFFER.name));
  const price = make('p', 'plan-price');
  if (charged.was) price.append(make('s', '', money(charged.currency, charged.was)), ' ');
  price.append(
    make('b', '', money(charged.currency, charged.amount)),
    make('small', '', options.renews ? 'a month' : `for ${pack.validityDays} days`),
  );
  top.append(name, price, make('p', 'plan-note', use));

  const body = make('div', 'plan-body');
  const ai = make('ul', 'plan-models');
  ai.append(
    ...models.map(([mark, model]) => {
      const item = make('li');
      const picture = make('img');
      picture.src = `media/ai-${mark}.svg`;
      picture.alt = '';
      item.append(picture, model);
      return item;
    }),
  );
  const list = make('ul', 'plan-gives');
  list.append(
    ...gives.map(([lead, rest]) => {
      const item = make('li');
      const text = make('span');
      text.append(make('b', '', lead), rest);
      item.append(tick(), text);
      return item;
    }),
  );
  const buy = make('button', kind === 'pro' ? 'btn btn-ink' : 'btn', `Get ${pack.name}`);
  buy.type = 'button';
  buy.dataset.plan = pack.id;
  buy.disabled = options.disabled;
  buy.addEventListener('click', options.buy);
  body.append(ai, list, buy);
  if (!options.renews)
    body.append(
      make('p', 'plan-pays', money(charged.currency, charged.amount) + ' through Razorpay'),
    );
  card.append(top, body);
  return card;
}
