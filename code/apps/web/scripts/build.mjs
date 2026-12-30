// Builds the website into dist. `--release` refuses to build while anything is undecided, so a page
// with a gap in its legal text can never be published.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OFFER,
  SESSION_PACKS,
  YEAR_PACKS,
  packPrice,
} from '../../../packages/core/src/plans/billing.ts';
import { SYMBOL, icon, lockup } from '../../../scripts/brand/logo.mjs';
import { holiday, snowPause } from './holiday.mjs';
import {
  questionAnswers,
  questionMoments,
  questionPictures,
  questionSheets,
  questionTitle,
} from './questions.mjs';
import { story } from './resumes.mjs';
import { setupWindow } from './setup.mjs';
import {
  windowBar,
  windowDimTools,
  windowDock,
  windowRestBar,
  windowSaved,
  windowWait,
  windowWriting,
} from './window.mjs';
import { explained, pseudocode, solution, starter } from '../src/solutions.js';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...parts) => path.join(web, ...parts);
const release = process.argv.includes('--release');
const config = JSON.parse(await readFile(at('site.config.json'), 'utf8'));
const NEEDED = [
  'operator',
  'address',
  'country',
  'courts',
  'email',
  'domain',
  'effectiveDate',
  'releaseRepo',
];
const isOpen = (name) =>
  config[name] === null || (NEEDED.includes(name) && !String(config[name] ?? '').trim());
const missing = [...new Set([...NEEDED, ...Object.keys(config)])].filter(isOpen);
const { managedWindowsRelease, managedMacRelease } = config;
for (const tag of [managedWindowsRelease, managedMacRelease]) {
  if (tag && !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(tag))
    throw new Error('Use a version tag such as v0.2.1 for managed installers.');
}
if (config.interviewPacksOpen && !config.accountsOpen)
  throw new Error('Interview packs require public managed accounts.');
if (config.accountsOpen && (!managedWindowsRelease || (config.macAvailable && !managedMacRelease)))
  throw new Error(
    'Public accounts require managed installers for all advertised desktop platforms.',
  );
if (release && missing.length)
  throw new Error(`Fill these in apps/web/site.config.json first: ${missing.join(', ')}`);

// Named after their content, so that a browser never keeps an old copy after an update.
const fingerprint = async (file) => {
  const text = await readFile(at('src', file));
  const [name, kind] = file.split('.');
  return {
    text,
    name: `${name}.${createHash('sha256').update(text).digest('hex').slice(0, 10)}.${kind}`,
  };
};
const styles = await fingerprint('styles.css');
const script = await fingerprint('app.js');
const themeScript = await fingerprint('theme.js');
const fireScript = await fingerprint('fireworks.js');
const padScript = await fingerprint('solutions.js');

const escape = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
/** A decided value, or a highlighted gap in a preview. */
const value = (name) => (isOpen(name) ? `<mark>[${name}]</mark>` : escape(config[name]));
/** An amount in paise or cents. */
const money = (amount, currency = 'INR') =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: amount % 100 ? 2 : 0,
  }).format(amount / 100);
// ACED takes payments only in Indian rupees, through Razorpay. The dollar prices are for reference,
// and the page says so. The usual price of each plan, then the one on offer, in cents.
const DOLLARS = {
  'starter-sessions-v2': [1000, 300],
  'pro-sessions-v2': [2000, 1000],
  'starter-year-v1': [10000, 3000],
  'pro-year-v1': [20000, 10000],
};
// The offer is left out of the page once it is over; app.js takes it off a page that is older.
const offerRuns = Date.now() / 1000 < OFFER.until;
// What is not on sale yet can be shown, to look at the page, but never by a plain build.
const planned = !release && process.env.ACED_SHOW_PLANNED === '1';
const yearly = config.yearPacksOpen === true || planned;
// The AI each plan answers with, by its maker's mark and its own name, and what the plan is for.
const PLAN_AI = {
  trial: {
    use: '30 minutes. No card needed.',
    models: [
      ['opencode', '', 'OpenCode'],
      ['groq', '', 'Groq'],
    ],
  },
  starter: {
    use: 'High-level, high-limit answers',
    models: [
      ['claude', 'Claude', 'Sonnet 5.6'],
      ['openai', 'OpenAI', 'Sol 6'],
      ['gemini', 'Gemini', 'Neon 4'],
    ],
  },
  pro: {
    use: 'Hardest questions, unlimited answers',
    models: [
      ['claude', 'Claude', 'Fable 5.2'],
      ['openai', 'OpenAI', 'Astra 6'],
      ['gemini', 'Gemini', 'Carbon 4'],
    ],
  },
};
/** What the page can show: a currency and a period, picked above the prices, and the offer or
 * what follows it. */
const CHOICES = [
  { 'in-inr': 'INR', 'in-usd': 'USD' },
  { 'in-month': 'month', ...(yearly && { 'in-year': 'year' }) },
  { ...(offerRuns && { 'on-offer': true }), 'off-offer': false },
];
/** Writes a line for every choice, and one copy where the choice makes no difference. */
const each = (write, [choice, ...rest] = CHOICES, picked = []) => {
  if (!choice) return write(...picked);
  const texts = Object.entries(choice).map(([name, value]) => [
    name,
    each(write, rest, [...picked, value]),
  ]);
  return texts.every(([, text]) => text === texts[0][1])
    ? texts[0][1]
    : texts.map(([name, text]) => `<span class="${name}">${text}</span>`).join('');
};
// The page gives one validity for all packs.
const [packDays, ...otherDays] = new Set(SESSION_PACKS.map((pack) => pack.validityDays));
if (otherDays.length) throw new Error('The page expects every pack to last as long.');

const download = (file, tag) =>
  config.releaseRepo
    ? `https://github.com/${escape(config.releaseRepo)}/releases/${tag ? 'download/' + tag : 'latest/download'}/${file}`
    : null;
const button = (label, href, quiet = false, className = '') =>
  `<a class="button${quiet ? ' quiet' : ''}${className ? ' ' + className : ''}" ${href ? `href="${href}"` : 'aria-disabled="true" title="Available at launch"'}>${label}</a>`;
const windowsDownload = download('Aced-Setup.exe', managedWindowsRelease);
const planTag = (text) => (text ? ` <span class="plan-tag">${text}</span>` : '');
/** Each plan has a mountain of its own, drawn from its real shape. The best plan has the highest. */
const PEAKS = {
  trial: ['k2', 'K2'],
  starter: ['kanchenjunga', 'Kanchenjunga'],
  pro: ['everest', 'Mount Everest'],
};
/** Its maker's mark. OpenCode has one for the dark page and one for the light page. */
const planMark = (mark, maker) =>
  Object.entries(
    mark === 'opencode' ? { '-mark': ' on-dark', '-mark-light': ' on-light' } : { '-mark': '' },
  )
    .map(
      ([file, page]) =>
        `<img class="mark-${mark}${page}" src="/media/ai/${mark}${file}.svg" alt="${maker}" width="22" height="22" />`,
    )
    .join('');
/** One plan: its price under its mountain, the AI it answers with, and what it gives, each with
 * its icon. */
const plan = ({ kind, name, tag = '', price, note, ai, gives, open }) => {
  const [file, peak] = PEAKS[kind] ?? [];
  const view = ai
    ? `<picture class="plan-view"><source type="image/avif" srcset="/media/plans/${file}.avif" /><img src="/media/plans/${file}.webp" alt="" width="840" height="691" loading="lazy" decoding="async" /></picture><span class="plan-peak" aria-hidden="true">${peak}</span>`
    : '';
  const models = ai
    ? `<ul class="plan-models">${ai.models
        .map(([mark, maker, model]) => `<li>${planMark(mark, maker)}${model}</li>`)
        .join('')}</ul>`
    : '';
  const lines = gives.map(
    ([mark, text]) =>
      `<li><svg viewBox="0 0 18 18" aria-hidden="true"><use href="#plan-${mark}" /></svg><span>${text}</span></li>`,
  );
  return `<li class="plan plan-${kind}${open ? '' : ' soon'}">
        <div class="plan-top">${view}
          <h3>${name}${open ? tag : planTag('Private pilot')}</h3>
          <p class="plan-price">${price}</p>
          <p class="plan-note">${note}</p>
        </div>
        <div class="plan-body">${models}<ul class="plan-gives">${lines.join('')}</ul></div>
      </li>`;
};
/** What a pack costs, in paise or cents. */
const priceOf = (pack, currency, offered) =>
  currency === 'USD'
    ? DOLLARS[pack.id][Number(offered)]
    : offered
      ? packPrice(pack, OFFER.from).amount
      : pack.razorpay.amount;
/** The price of one month: whole rupees, and cents where there are any. */
const monthly = (pack, currency, period, offered) => {
  const amount = priceOf(pack, currency, offered) / (period === 'year' ? 12 : 1);
  return currency === 'INR' ? Math.round(amount / 100) * 100 : Math.round(amount);
};
const percent = (was, now) => Math.round((1 - now / was) * 100);
// The same thing stands on the same line in both, so that the two can be read across.
const PACK_GIVES = {
  starter: [
    ['high', '<b>High-limit AI answers</b> and notes'],
    ['code', '<b>10 coding answers</b> included'],
    ['hidden', '<b>Overlay hidden</b> on screen share'],
    ['open', '<b>Every feature</b> unlocked'],
  ],
  pro: [
    ['all', '<b>Unlimited everything</b>'],
    ['code', '<b>Unlimited coding answers</b>'],
    ['hidden', '<b>Overlay hidden</b> on screen share'],
    ['tuned', '<b>Our most advanced AI,</b> tuned to your interview and every past question'],
    ['help', '<b>Priority support</b>'],
  ],
};
/** An interview pack for a month or a year: what a month usually costs, and what it costs now. */
const packPlan = (pack, index) => {
  const packs = { month: pack, year: YEAR_PACKS[index] };
  const usual = (currency) => priceOf(pack, currency, false);
  const cheapest = SESSION_PACKS.every(
    (other) => pack.razorpay.amount / pack.sessions <= other.razorpay.amount / other.sessions,
  );
  const kind = index ? 'pro' : 'starter';
  return {
    kind,
    name: escape(pack.name),
    tag: each((currency, period, offered) => {
      const saved = percent(usual(currency), monthly(packs[period], currency, period, offered));
      return planTag(saved ? `${saved}% off` : cheapest && 'Best value');
    }),
    price: each((currency, period, offered) => {
      const now = monthly(packs[period], currency, period, offered);
      const was = usual(currency);
      const old = `<s><span class="sr-only">Usual price </span>${money(was, currency)}</s> `;
      // The sign stands a hair apart from the first figure at this size.
      const large = money(now, currency).replace(/^\D/, '<span class="sign">$&</span>');
      return `${now < was ? old : ''}<b>${large}</b> <small>/ month</small>`;
    }),
    note: each((currency, period, offered) =>
      period === 'year'
        ? `${money(priceOf(packs.year, currency, offered), currency)} a year`
        : PLAN_AI[kind].use,
    ),
    ai: PLAN_AI[kind],
    gives: PACK_GIVES[kind],
    open: config.interviewPacksOpen,
  };
};
const offerDay = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  timeZone: 'Asia/Kolkata',
}).format((OFFER.until - 1) * 1000);
const mostOff = (currency, period) =>
  Math.max(
    ...SESSION_PACKS.map((pack, index) =>
      percent(
        priceOf(pack, currency, false),
        monthly(period === 'year' ? YEAR_PACKS[index] : pack, currency, period, true),
      ),
    ),
  );
const windows = (label) => button(label, windowsDownload);
// Keep the download choices as the fallback for mobile and browsers without scripts.
const navGet = (home) =>
  `<a class="button nav-download" href="${home ? '' : '/'}#top" data-nav-download data-windows="${windowsDownload ?? ''}" data-mac="${home ? '' : '/'}#mac"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>Download</a>`;
const APPLE =
  'M213.803 167.03c.442 47.58 41.74 63.413 42.197 63.615c-.35 1.116-6.599 22.563-21.757 44.716c-13.104 19.153-26.705 38.235-48.13 38.63c-21.05.388-27.82-12.483-51.888-12.483c-24.061 0-31.582 12.088-51.51 12.871c-20.68.783-36.428-20.71-49.64-39.793c-27-39.033-47.633-110.3-19.928-158.406c13.763-23.89 38.36-39.017 65.056-39.405c20.307-.387 39.475 13.662 51.889 13.662c12.406 0 35.699-16.895 60.186-14.414c10.25.427 39.026 4.14 57.503 31.186c-1.49.923-34.335 20.044-33.978 59.822M174.24 50.199c10.98-13.29 18.369-31.79 16.353-50.199c-15.826.636-34.962 10.546-46.314 23.828c-10.173 11.763-19.082 30.589-16.678 48.633c17.64 1.365 35.66-8.964 46.64-22.262';
const macMark = `<svg class="os-mark" viewBox="0 0 256 315" aria-hidden="true"><path fill="currentColor" d="${APPLE}"/></svg>`;
// Two clear downloads, each with its computer's mark; the Mac one in the site's blue-violet.
const buttons = [
  windows(
    '<svg class="os-mark" viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="M0 0h121v121H0zm135 0h121v121H135zM0 135h121v121H0zm135 0h121v121H135z"/></svg>Download for Windows',
  ),
  ...(config.macAvailable ? [button(`${macMark}Download for Mac`, '#mac', false, 'mac')] : []),
];

const on = (i) => (i ? '' : ' is-on');
/** The meeting apps, each with a call in its own kind of window. The films are in MEDIA.md. */
const sign = (icon) => `<svg viewBox="0 0 24 24"><use href="#call-${icon}" /></svg>`;
const key = (icon, text = '', kind = '') =>
  `<span class="call-key${kind && ` is-${kind}`}">${icon && sign(icon)}${text && `<small>${text}</small>`}</span>`;
/** A key with its small arrow for choosing a device. */
const pair = (icon, text = '', arrow = 'up') =>
  `<span class="call-key is-pair">${sign(icon)}${text && `<small>${text}</small>`}${sign(arrow)}</span>`;
/** Zoom's keys, for a call with this many people. */
const zoomKeys = (people) => [
  pair('mic', 'Audio') + pair('cam', 'Video'),
  `<span class="call-key is-pair">${sign('people')}<b>${people}</b><small>Participants</small>${sign('up')}</span>` +
    key('chat', 'Chat') +
    key('react', 'React') +
    key('share', 'Share', 'share') +
    key('dots', 'More'),
  key('close', 'Leave', 'end'),
];
const calls = [
  {
    app: 'meet',
    name: 'Google Meet',
    title: 'Meet',
    ask: 'Design a URL shortener. Where do you start?',
    say: 'With the reads. They outnumber writes a hundred to one.',
    point: 'I’d cache the busiest links, so most clicks skip the database.',
    bar: [
      '<span class="call-time">10:24</span>',
      pair('mic') +
        pair('cam') +
        ['share', 'react', 'captions', 'hand', 'dots'].map((icon) => key(icon)).join('') +
        key('end', '', 'end'),
      key('info') + key('people') + key('chat'),
    ],
  },
  {
    app: 'zoom',
    name: 'Zoom',
    title: 'Zoom Workplace',
    ask: 'Why are you leaving your job?',
    say: 'I’ve shipped what I came to build. I want a harder problem.',
    point: 'Your scale is the next step I’ve been looking for.',
    bar: zoomKeys(2),
  },
  {
    app: 'teams',
    name: 'Teams',
    title: 'Interview | Microsoft Teams',
    ask: 'What would you do in your first 30 days?',
    say: 'Listen first, then ship one small fix in week two.',
    point: 'By day 30, you and I agree on one clear plan.',
    bar: [
      '<span class="call-time" data-apps-clock>12:48</span>',
      '',
      key('chat', 'Chat') +
        key('people', 'People') +
        key('hand', 'Raise') +
        key('react', 'React') +
        key('view', 'View') +
        key('dots', 'More') +
        '<i></i>' +
        key('cam', 'Camera') +
        key('mic', 'Mic') +
        key('share', 'Share') +
        key('end', 'Leave', 'end'),
    ],
  },
  {
    app: 'slack',
    name: 'Slack',
    title: 'Huddle',
    ask: 'How do you handle a teammate who disagrees?',
    say: 'I ask what they see that I don’t, then we test both.',
    point: 'Last time, that saved us a month of rework.',
    bar: [
      '',
      ['mic', 'cam', 'share', 'react', 'people', 'dots'].map((icon) => key(icon)).join('') +
        key('', 'Leave', 'end'),
      '',
    ],
  },
  {
    app: 'webex',
    name: 'Webex',
    title: 'Webex',
    ask: 'Walk me through a DCF.',
    say: 'Project the cash flows, add a terminal value, then discount both at WACC.',
    point: 'The discount rate matters most, so I show a range.',
    bar: [
      '',
      pair('mic', 'Mute', 'down') +
        pair('cam', 'Stop video', 'down') +
        key('share', 'Share') +
        key('react') +
        key('dots') +
        key('close', '', 'end'),
      key('people') + key('chat'),
    ],
  },
  {
    app: 'discord',
    name: 'Discord',
    title: 'Discord',
    ask: 'How would you find a memory leak?',
    say: 'Take two heap snapshots an hour apart and compare what grew.',
    point: 'Then I follow what still holds it, back to the line of code.',
    bar: [
      '',
      `<span class="call-set">${pair('mic', '', 'down')}${pair('cam', '', 'down')}</span>` +
        `<span class="call-set">${key('share')}${key('react')}${key('dots')}</span>` +
        key('end', '', 'end'),
      '',
    ],
  },
];
const callTop = (app, title, load = ' loading="lazy"') =>
  `<img${load} src="media/calls/${app}-icon.webp" width="18" height="18" alt="" />${title}<i></i><i></i><i>${sign('close')}</i>`;
const callWindow = ({ app, title, bar }, i) => `<div class="call call-${app}${on(i)}" data-call>
        <div class="call-top">${callTop(app, title)}</div>
        <div class="call-bar">${bar.map((part) => `<div>${part}</div>`).join('')}</div>
        <div class="call-view">
          <img loading="lazy" src="media/calls/${app}.webp" width="1280" height="720" alt="" />
          <video width="1280" height="720" preload="none" muted playsinline disablepictureinpicture disableremoteplayback tabindex="-1">
            <source src="media/calls/${app}-av1.mp4" type="video/mp4; codecs=av01.0.08M.10" />
            <source src="media/calls/${app}.mp4" type="video/mp4" />
          </video>
          <span>Interviewer</span>
        </div>
      </div>`;
/** The small pictures in the call at the top of the page: another interviewer, and you. */
const heroTile = ([file, name]) => `<div class="hero-tile">
            <img src="media/hero/${file}.webp" width="448" height="252" alt="" />
            <video data-hero-tile width="448" height="252" preload="none" muted loop playsinline disablepictureinpicture disableremoteplayback tabindex="-1">
              <source src="media/hero/${file}.mp4" type="video/mp4" />
            </video>
            <span class="hero-who">${name}</span>
          </div>`;
const LIGHT_TWINS = new Set([
  'accenture',
  'amazon',
  'bcg',
  'deshaw',
  'eternal',
  'imc',
  'mckinsey',
  'meta',
  'nvidia',
  'palantir',
  'tower',
  'uber',
]);
/** The companies on their way to finish the sentence, in the order they arrive: colours, shapes and
 * trades take turns. */
const companies = [
  ['Amazon', 'amazon'],
  ['BCG', 'bcg'],
  ['Swiggy', 'swiggy.webp'],
  ['Palantir', 'palantir'],
  ['Infosys', 'infosys'],
  ['McKinsey & Company', 'mckinsey'],
  ['NVIDIA', 'nvidia'],
  ['Eternal', 'eternal'],
  ['ICICI Bank', 'icicibank'],
  ['Uber', 'uber'],
  ['Spotify', 'spotify'],
  ['D. E. Shaw', 'deshaw'],
  ['Cisco', 'cisco'],
  ['Tower Research', 'tower'],
  ['Bain & Company', 'bain'],
  ['Meta', 'meta'],
  ['Accenture', 'accenture'],
  ['Dell', 'dell'],
  ['IMC Trading', 'imc'],
  ['Barclays', 'barclays'],
];
/** width and height attributes in the logo's own proportions. styles.css sets how wide each one is. */
const logoSize = async (file) => {
  const picture = await readFile(at('public/media/brands', file));
  let box;
  if (file.endsWith('.webp')) {
    if (picture.toString('latin1', 12, 16) !== 'VP8X') throw new Error(`${file}: unknown WebP`);
    box = [picture.readUIntLE(24, 3) + 1, picture.readUIntLE(27, 3) + 1];
  } else {
    box = picture
      .toString()
      .match(/viewBox="([^"]+)"/)?.[1]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .slice(2);
  }
  if (box?.length !== 2 || !(box[0] > 0 && box[1] > 0)) throw new Error(`${file} needs a viewBox`);
  return `width="240" height="${Math.round((240 * box[1]) / box[0])}"`;
};
const companyMark = async ([name, icon]) => {
  const file = icon.includes('.') ? icon : `${icon}.svg`;
  const mark = async (picture, twin = '') =>
    `<img ${twin}loading="lazy" src="media/brands/${picture}?v=3" ${await logoSize(picture)} alt="${escape(name)}" />`;
  // White lettering for the dark page; a dark-lettered twin for the light one.
  const marks = LIGHT_TWINS.has(icon)
    ? (await mark(file, 'class="on-dark" ')) +
      (await mark(`${icon}-light.svg`, 'class="on-light" '))
    : await mark(file);
  return `<li class="logo-${icon.split('.')[0]}">${marks}</li>`;
};
const companyMarks = (await Promise.all(companies.map(companyMark))).join('\n');

/** The four moments of a coding interview, each with the keys that bring its answer. */
const padMoments = [
  ['solve', 'Solve it', 'C'],
  ['explain', 'Explain it', 'E'],
  ['pseudo', 'Pseudocode', 'P'],
  ['follow', 'Follow-up', 'C'],
];
const keys = (...caps) =>
  `<span class="keys" aria-hidden="true">${caps.map((cap) => `<kbd>${cap}</kbd>`).join('')}</span>`;
/** The row under a window that plays by itself. `id` names the window's own tabs and panel. */
const padTabs = (id, moments) =>
  moments
    .map(
      ([scene, name, key], i) =>
        `<button type="button" role="tab" id="${id}-tab-${i}" aria-controls="${id}-panel" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}" data-pad-tab="${scene}"><i aria-hidden="true"></i>${name}${keys('Ctrl', '⇧', key)}</button>`,
    )
    .join('\n');
const padBar = (clock) =>
  windowBar({
    clock,
    word: 'data-pad-state',
    time: 'data-pad-clock',
    turns: 'data-pad-turns',
  });
const pauseIcons = `<svg class="icon-pause" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="3.75" y="3" width="2.75" height="10" rx="0.9" />
            <rect x="9.5" y="3" width="2.75" height="10" rx="0.9" />
          </svg>
          <svg class="icon-play" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4.75 3.4v9.2a.8.8 0 0 0 1.22.68l7.4-4.6a.8.8 0 0 0 0-1.36l-7.4-4.6a.8.8 0 0 0-1.22.68Z" />
          </svg>`;

const stories = story(escape);
const values = {
  pauseIcons,
  dimBar: windowBar({ clock: '12:41', time: 'data-dim-clock' }),
  dimTools: windowDimTools,
  macBar: windowBar({ word: 'data-mac-state' }),
  recapBar: windowRestBar,
  recapSaved: windowSaved('Interview 18 Dec 2026.txt'),
  padBar: padBar('31:20'),
  padCode: solution('python'),
  padFollow: solution('python', true),
  padExplained: explained,
  padPseudo: pseudocode,
  padStarter: starter('python').lines,
  padSolutions: `/${padScript.name}`,
  padTabs: padTabs('pad', padMoments),
  questionBar: padBar('12:05'),
  questionTabs: padTabs('question', questionMoments),
  questionTitle,
  questionSheets,
  questionPictures,
  questionAnswers,
  symbol: SYMBOL.path,
  symbolBox: SYMBOL.box,
  lockup: lockup(),
  companyMarks,
  ...stories,
  setupWindow: setupWindow(stories.setupPaper),
  ...Object.fromEntries(Object.keys(config).map((name) => [name, value(name)])),
  email:
    config.email === null
      ? value('email')
      : `<a href="mailto:${escape(config.email)}">${escape(config.email)}</a>`,
  downloadButtons: buttons.join('\n      '),
  downloadChecksums: download('SHA256SUMS.txt', managedWindowsRelease),
  platforms: config.macAvailable ? 'Windows and Mac' : 'Windows',
  appleMark: APPLE,
  // One button at a time: the script shows the one for the chip that is picked.
  macDownloads: [
    ['arm', 'Aced-mac-arm64.dmg', 'Download for Apple silicon'],
    ['intel', 'Aced-mac-x64.dmg', 'Download for Intel Macs'],
  ]
    .map(([chip, file, label]) =>
      button(macMark + label, download(file, managedMacRelease), false, `is-${chip}`),
    )
    .join('\n        '),
  // The app's own window, the same at every place (window.mjs)
  windowWait,
  windowWriting,
  windowDock: windowDock(),
  heroBar: windowBar({ word: 'data-hero-state', time: 'data-hero-clock' }),
  storyBar: windowBar({ clock: '8:12', word: 'data-story-state', time: 'data-story-clock' }),
  callBar: windowBar({ word: 'data-apps-state', time: 'data-apps-clock' }),
  zoomTop: callTop('zoom', 'Zoom Workplace', ''),
  zoomBar: zoomKeys(3)
    .map((part) => `<div>${part}</div>`)
    .join(''),
  heroTiles: [
    ['panel', 'Engineering lead'],
    ['candidate', 'You'],
  ]
    .map(heroTile)
    .join('\n          '),
  callWindows: calls.map(callWindow).join('\n'),
  callAsks: calls
    .map(({ ask }, i) => `<p class="ov-q apps-ask${on(i)}" data-apps-ask>${escape(ask)}</p>`)
    .join('\n'),
  callSays: calls
    .map(
      ({ say, point }, i) =>
        `<div class="apps-say${on(i)}" data-apps-say><p class="ov-say">${escape(say)}</p><p class="ov-ln ov-pt">${escape(point)}</p></div>`,
    )
    .join('\n'),
  callTabs: calls
    .map(
      ({ app, name }, i) =>
        `<button type="button" role="tab" id="apps-tab-${i}" aria-controls="apps-panel" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}" data-apps-tab><i aria-hidden="true"></i><img loading="lazy" src="media/calls/${app}-icon.webp" width="44" height="44" alt="" />${escape(name)}</button>`,
    )
    .join('\n'),
  finalLine: config.accountsOpen
    ? 'Thirty free minutes. No card. Your own words.'
    : 'Use your own AI keys. Your own words.',
  pricingTitle: each((_currency, _period, offered) =>
    offered ? 'New year. <em>New offer.</em>' : 'Pick your <em>plan.</em>',
  ),
  pricingIntro: config.interviewPacksOpen
    ? each((currency, period, offered) =>
        offered
          ? `Up to ${mostOff(currency, period)}% off until ${offerDay}.`
          : 'For a month at a time. Stop anytime.',
      )
    : config.accountsOpen
      ? 'Start your 30-minute trial in the desktop app. Paid plans are invite-only.'
      : 'The free trial and paid plans are invite-only. You can download ACED today and use your own keys.',
  appIcons: calls
    .map(
      ({ app }) =>
        `<img src="/media/calls/${app}-icon.webp" alt="" width="44" height="44" loading="lazy" />`,
    )
    .join(''),
  holiday: offerRuns ? holiday(`/${fireScript.name}`) : '',
  snowPause: offerRuns ? snowPause : '',
  periods: yearly
    ? `<div class="switch switch-period" role="group" aria-label="Pay for">
          <button type="button" aria-pressed="true" data-pick="month">Monthly</button>
          <button type="button" aria-pressed="false" data-pick="year">Annual</button>
        </div>`
    : '',
  planLasts: `${packDays} days at a time${yearly ? ', or a year' : ''}`,
  // Razorpay takes every payment in rupees, whatever the cards show.
  planRupees: each((_currency, period, offered) => {
    const [starter, pro] = (period === 'year' ? YEAR_PACKS : SESSION_PACKS).map((pack) =>
      money(priceOf(pack, 'INR', offered)),
    );
    return `${starter} for Starter and ${pro} for Pro`;
  }),
  packValid: `A plan is valid for ${packDays} days from purchase${yearly ? ', a yearly plan for 365 days' : ''}.`,
  pricingDownload: config.accountsOpen
    ? ''
    : '<p class="pricing-download"><a href="#top">Download ACED</a></p>',
  macNeed: config.macAvailable ? ', or macOS 14.2 or later' : '',
  plans: [
    {
      kind: 'trial',
      name: 'Trial',
      price: '<b>Free</b>',
      note: PLAN_AI.trial.use,
      ai: PLAN_AI.trial,
      gives: [
        ['answer', '<b>Limited AI answers</b> and notes'],
        ['answer', '<b>Spoken answers</b> to your questions'],
        ['tick', '<b>Ready at once,</b> no API keys'],
      ],
      open: config.accountsOpen,
    },
    ...SESSION_PACKS.map(packPlan),
    {
      kind: 'own',
      name: 'Your own keys',
      price: `<b>${each((currency) => (currency === 'INR' ? '₹100' : '$1'))}</b>`,
      note: 'You pay your AI providers.',
      gives: [
        ['all', '<b>Any number of interviews</b>'],
        ['tick', '<b>Claude, GPT, Gemini and more</b>'],
      ],
      open: true,
    },
  ]
    .map(plan)
    .join('\n      '),
};
const fill = (html) =>
  html.replace(/\{\{(\w+)\}\}/g, (_match, name) => {
    if (!(name in values)) throw new Error(`Unknown value: ${name}`);
    return values[name];
  });

// The part about the Mac stands on the page once there is a Mac version.
values.macSection = config.macAvailable ? fill(await readFile(at('src/mac.html'), 'utf8')) : '';

// The licence of the height maps behind the mountains on the price cards asks for this sentence.
const MOUNTAIN_CREDIT =
  'The mountains are produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.';

const page = (title, description, file, body) => {
  const home = file === 'index.html';
  const lost = file === '404.html';
  const site = release ? `https://${escape(config.domain)}` : null;
  const url = site && !lost ? `${site}/${home ? '' : file}` : null;
  return `<!doctype html>
<html lang="en" data-theme="light">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <meta name="theme-color" content="#f4f6fa" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    ${url ? `<link rel="canonical" href="${url}" />\n    <meta property="og:url" content="${url}" />` : '<meta name="robots" content="noindex" />'}
    ${
      site && !lost
        ? `<meta property="og:site_name" content="ACED" />
    <meta property="og:image" content="${site}/media/share-first-line.jpg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="ACED: they ask, you know what to say." />
    <meta name="twitter:card" content="summary_large_image" />`
        : ''
    }
    <link rel="icon" href="/icon.svg?v=6" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/media/icon-180.png?v=6" />
    <link rel="preload" href="/fonts/geist.woff2" as="font" type="font/woff2" crossorigin />
    ${home ? '<link rel="preload" href="/fonts/geist-mono.woff2" as="font" type="font/woff2" crossorigin />' : ''}
    ${home ? '<link rel="preload" href="/media/hero/interviewer.webp" as="image" fetchpriority="high" />' : ''}
    <script src="/${themeScript.name}"></script>
    <link rel="stylesheet" href="/${styles.name}" />
    <script type="module" src="/${script.name}"></script>
  </head>
  <body${config.macAvailable ? ' data-mac-download' : ''}${offerRuns ? ` data-offer="${OFFER.until}"` : ''}>
    ${missing.length ? `<div class="draft">Draft. Not ready to publish: ${missing.map(escape).join(', ')} still to be filled in.</div>` : ''}
    <header class="nav${home ? ' nav-home' : ''}">
      <a class="logo" href="/" aria-label="ACED home">${lockup()}</a>
      <nav class="nav-links" aria-label="Main">
        <a href="${home ? '' : '/'}#how">How it works</a><a href="${home ? '' : '/'}#features">Features</a
        ><a href="${home ? '' : '/'}#pricing">Pricing${offerRuns ? `<span class="nav-offer on-offer">${mostOff('INR', 'month')}% off</span>` : ''}</a><a href="${home ? '' : '/'}#questions">Questions</a>
      </nav>
      <div class="nav-actions">
        <button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch between light and dark theme" title="Switch between light and dark theme"><svg class="theme-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg><svg class="theme-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.6A8 8 0 0 1 9.4 4a8 8 0 1 0 10.6 10.6z"/></svg></button>
        ${navGet(home)}
      </div>
    </header>
    <main>
${home ? body : `<div class="legal-page"><div class="wrap">${body}</div></div>`}
    </main>
    <div class="fetching" role="status" data-fetching hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path class="fetching-arrow" d="M12 4.5v9.5M7.8 10.2l4.2 4.2 4.2-4.2"/><path d="M5 19.5h14"/></svg>
      <p><b data-fetching-what></b><span data-fetching-then></span></p>
      <a href="${home ? '' : '/'}#install-help">Installation help</a>
      <button type="button" aria-label="Close" data-fetching-close><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg></button>
    </div>
    <footer class="wrap foot">
      <a class="logo" href="/" aria-label="ACED home">${lockup()}</a>
      <span>© ${new Date().getFullYear()}</span>
      <nav aria-label="Legal">
        <a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/terms.html#refunds">Refunds and cancellation</a><a href="/terms.html#delivery">Shipping and delivery</a>${config.email === null ? '' : `<a href="mailto:${escape(config.email)}">Contact</a>`}
      </nav>
      <p>Company names and logos belong to their owners. None of them endorses ACED.${home ? ` ${MOUNTAIN_CREDIT}` : ''}</p>
    </footer>
  </body>
</html>
`;
};

await rm(at('dist'), { recursive: true, force: true });
await mkdir(at('dist'), { recursive: true });
for (const [file, title, description] of [
  [
    'index.html',
    'ACED: real-time interview answers in your own words',
    'ACED hears the interviewer, notices when a question is finished, and writes a short answer built on your own resume.',
  ],
  ['privacy.html', 'Privacy notice · ACED', 'What ACED does with your data.'],
  ['terms.html', 'Terms of use · ACED', 'The terms for using ACED.'],
  // Firebase shows this one for every address that does not exist.
  ['404.html', 'Page not found · ACED', 'This page is not here.'],
]) {
  let body = fill(await readFile(at('src', file), 'utf8'));
  if (file === 'index.html') {
    // Include the illustrations generated by the section templates. Each carries its own dimensions.
    const below = body.indexOf('</section>') + '</section>'.length;
    body =
      body.slice(0, below) +
      body.slice(below).replace(/<img\b[^>]*>/g, (image) => {
        const loading = image.includes('loading=') ? '' : ' loading="lazy"';
        const decoding = image.includes('decoding=') ? '' : ' decoding="async"';
        return image.replace('<img', '<img' + loading + decoding);
      });
  }
  const html = page(title, description, file, body);
  await writeFile(at('dist', file), html);
}
await writeFile(at('dist', styles.name), styles.text);
await writeFile(at('dist', script.name), script.text);
await writeFile(at('dist', themeScript.name), themeScript.text);
await writeFile(at('dist', padScript.name), padScript.text);
if (offerRuns) await writeFile(at('dist', fireScript.name), fireScript.text);
await cp(at('public'), at('dist'), { recursive: true });
// Every icon is drawn from the one source in scripts/brand/logo.mjs.
await writeFile(at('dist/icon.svg'), icon('tab'));
await writeFile(at('dist/media/app-icon.svg'), icon());
if (release) {
  const site = `https://${config.domain}`;
  await writeFile(
    at('dist/robots.txt'),
    `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`,
  );
  await writeFile(
    at('dist/sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['', 'privacy.html', 'terms.html'].map((file) => `  <url><loc>${site}/${file}</loc></url>`).join('\n')}
</urlset>
`,
  );
}
// Fonts are served from the site itself: no request leaves for a font service.
await mkdir(at('dist/fonts'), { recursive: true });
for (const [from, to] of [
  ['@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', 'geist.woff2'],
  ['@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2', 'geist-mono.woff2'],
])
  await cp(at('node_modules', from), at('dist/fonts', to));
console.log(
  `Website built in apps/web/dist${missing.length ? ` (draft, missing: ${missing.join(', ')})` : ''}`,
);
