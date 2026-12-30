import { randomBytes } from 'node:crypto';
import { Told } from './google.mjs';

/** The two accounts that hear, the second one when the first cannot. */
const SPEECH = ['deepgram', 'deepgramBackup'];
export const PLACES = [...SPEECH, 'trial', 'starter', 'pro', 'backup'];
const BACKUPS = ['deepgramBackup', 'backup'];
const SECRET = 'KEYS_SECRET';
const PILOT = 'config/pilot';
const SELLING = 'config/livePayments';
const DEEPGRAM = 'https://api.deepgram.com';
const LIMIT_MS = 12_000;
/** What dayMoney needs of a day. */
const SPENT = [
  'spentMicro',
  'reservedMicro',
  'providerObservedMicro',
  'llmSpentMicro',
  'trialSpentMicro',
  'trialReservedMicro',
];
const DOLLAR = 1e6;
const MOST_DOLLARS = 1_000;

/** What a purchase was for, by its name on the server: "starter-usage-v3" is Starter. */
const kindOf = (plan) =>
  plan.startsWith('own-keys') ? 'keys' : plan.startsWith('pro') ? 'pro' : 'starter';

const without = (object, name) =>
  Object.fromEntries(Object.entries(object).filter(([key]) => key !== name));

/** Somebody to answer for when a plan is tried. Not a real person. */
const SAMPLE = {
  resume:
    'Project coordinator at a mid-sized furniture maker for four years. Planned deliveries for 120 shops, ' +
    'cut late deliveries from 14 to 5 percent, and trained six new colleagues. Degree in business studies.',
  role: 'Operations Manager',
  company: 'Northfield Home',
};

/**
 * The work behind the dashboard. Keys come in here and go to their own company and, sealed, to ACED's
 * database. They never go back to the window, which only gets what `view` says, and who the
 * customers are.
 */
export class Desk {
  #rules;
  #cloud;
  #standIns;
  #service;
  #keys = {};
  #secret = null;
  #docs = {};
  /** What each day has cost, since the first. */
  #days = [];
  /** What the companies said about each key, by place. */
  #found = new Map();
  #today = '';

  constructor({ rules, cloud, standIns }) {
    this.#rules = rules;
    this.#cloud = cloud;
    this.#standIns = standIns;
    this.#service = new rules.ServiceKeys(async () => this.#keys, standIns);
  }

  /** What is saved now, and what has been used so far. */
  async load() {
    await this.#read();
    return this.view();
  }

  async #read() {
    const { KEYS_DOC, KEYS_IN_USE_DOC, openKeys } = this.#rules;
    this.#today = `spend/${new Date().toISOString().slice(0, 10)}`;
    const [docs, days, secret] = await Promise.all([
      this.#cloud.read([KEYS_DOC, KEYS_IN_USE_DOC, PILOT, this.#today]),
      this.#cloud.find('spend', null, SPENT),
      (!this.unreadable && this.#secret) || this.#cloud.secret(SECRET),
    ]);
    const { sealed } = docs[KEYS_DOC]?.data ?? {};
    let keys = {};
    this.unreadable = false;
    if (sealed)
      try {
        keys = openKeys(sealed, secret ?? '');
      } catch {
        this.unreadable = true;
      }
    for (const place of PLACES)
      if (keys[place]?.key !== this.#keys[place]?.key) this.#found.delete(place);
    this.#docs = docs;
    this.#days = days;
    this.#secret = secret;
    this.#keys = keys;
  }

  /**
   * Everybody with an account, the newest first: the plan as the server has it now, and the money
   * that has really come in. It is read anew each time, and nothing of it is kept.
   */
  async customers() {
    const { KEYS_IN_USE_DOC } = this.#rules;
    const [people, plans, ownKeys, held, orders, refunds, docs] = await Promise.all([
      this.#cloud.people(),
      this.#cloud.find('entitlements', ['tier', 'EQUAL', 'paid'], ['plan', 'periodEnd', 'renewal']),
      this.#cloud.find('entitlements', ['ownKeys', 'EQUAL', true], ['ownKeys']),
      this.#cloud.find('entitlements', ['flagged', 'EQUAL', true], ['flagged']),
      this.#cloud.find(
        'orders',
        ['credited', 'EQUAL', true],
        ['uid', 'planId', 'amount', 'currency', 'status', 'paidAt', 'paymentId', 'razorpayLive'],
      ),
      this.#cloud.find(
        'billingPayments',
        ['refundedAmount', 'GREATER_THAN', 0],
        ['orderId', 'refundedAmount'],
      ),
      this.#cloud.read([SELLING, KEYS_IN_USE_DOC]),
    ]);
    const planOf = new Map(plans.map((plan) => [plan.id, plan]));
    const [withKeys, onHold] = [ownKeys, held].map((found) => new Set(found.map(({ id }) => id)));
    const back = new Map(refunds.map(({ orderId, refundedAmount }) => [orderId, refundedAmount]));
    const payments = Map.groupBy(
      orders.map((order) => ({
        uid: order.uid,
        what: kindOf(order.planId),
        at: order.paidAt * 1000,
        amount: order.amount,
        refunded: back.get(order.id) ?? 0,
        currency: order.currency,
        disputed: order.status === 'disputed',
        // Paid with the test keys of Razorpay: nobody has given any money.
        test: order.razorpayLive !== true,
        id: order.paymentId,
      })),
      ({ uid }) => uid,
    );
    return {
      customers: people
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(({ localId, email, emailVerified, createdAt, displayName, providerUserInfo }, i) => {
          const plan = planOf.get(localId);
          return {
            number: i + 1,
            email: email ?? '',
            name: displayName || providerUserInfo?.find((it) => it.displayName)?.displayName || '',
            // Until the link in the email is opened, there is no trial and nothing can be bought.
            confirmed: emailVerified === true,
            joined: Number(createdAt),
            plan: plan ? kindOf(plan.plan) : null,
            until: plan ? (plan.renewal?.nextAt ?? plan.periodEnd) * 1000 : null,
            ...(plan?.renewal
              ? {
                  renewal: plan.renewal.ending
                    ? 'ends'
                    : plan.renewal.cancelling
                      ? 'cancelling'
                      : 'renews',
                }
              : {}),
            ownKeys: withKeys.has(localId),
            // After a refund or a dispute the server lets nobody go on by itself.
            held: onHold.has(localId),
            payments: (payments.get(localId) ?? [])
              .map((payment) => without(payment, 'uid'))
              .sort((a, b) => b.at - a.at),
          };
        })
        .reverse(),
      // The server that runs today may not know about dollars yet.
      renews: docs[KEYS_IN_USE_DOC] ? docs[SELLING]?.data.renews === true : null,
      dollars: docs[KEYS_IN_USE_DOC] ? docs[SELLING]?.data.dollars === true : null,
    };
  }

  async renews(on) {
    const { [SELLING]: doc } = await this.#cloud.read([SELLING]);
    if (!doc) throw new Told("ACED's settings for payments were not found on the server.");
    await this.#cloud.change(SELLING, { renews: on === true }, doc.version);
    return this.customers();
  }

  /** Whether buyers abroad pay in dollars. Razorpay has to allow foreign cards first. */
  async dollars(on) {
    const { [SELLING]: doc } = await this.#cloud.read([SELLING]);
    if (!doc) throw new Told("ACED's settings for payments were not found on the server.");
    await this.#cloud.change(SELLING, { dollars: on === true }, doc.version);
    return this.customers();
  }

  /** Refresh metadata in parallel without building an intermediate model list. */
  async check() {
    await this.#read();
    await Promise.all(
      PLACES.map(async (place) => {
        const entry = this.#keys[place];
        if (!entry) return;
        const result = await this.#ask(place, entry);
        if (this.#keys[place]?.key === entry.key) this.#found.set(place, result);
      }),
    );
    return this.view();
  }

  /**
   * Saves a key once its company has accepted it. A key that does not say whose it is comes back with
   * a question, because trying one company after another would hand it to all of them.
   */
  async save(place, { key, company, url, model }) {
    const { savedKeys, looksLikeDeepgram, detectVendor, vendorOf, PLANS } = this.#rules;
    this.#known(place);
    // As it is copied out of a settings file: with a name in front of it, or in quotation marks.
    const text = String(key ?? '')
      .trim()
      .replace(/^[A-Z][A-Z0-9_]*\s*=\s*/, '')
      .replace(/^(["'])(.*)\1$/, '$2');
    if (!/^\S{8,400}$/.test(text)) throw new Told('That is not a whole key. Copy it again.');
    const speech = SPEECH.includes(place);
    if (speech && detectVendor(text)) throw new Told('This key is for answers. Paste it above.');
    // The same key twice fails twice.
    const others = speech ? SPEECH : place === 'backup' ? PLANS : ['backup'];
    if (others.some((other) => other !== place && this.#keys[other]?.key === text))
      throw new Told(
        BACKUPS.includes(place)
          ? 'This key is in use already. A backup has to be another one.'
          : 'This key is the backup already. Remove it there first.',
      );
    if (!speech && !company && !url && !detectVendor(text)) {
      if (looksLikeDeepgram(text)) throw new Told('This key is for hearing. Paste it below.');
      return { ...(await this.view()), ask: 'company' };
    }
    const entry = speech
      ? { key: text }
      : {
          key: text,
          ...(company ? { company } : {}),
          ...(url ? { url: String(url).trim().replace(/\/+$/, '') } : {}),
          ...(model ? { model: String(model).trim() } : {}),
        };
    if (!savedKeys.safeParse({ [place]: entry }).success)
      throw new Told('An own address has to begin with https:// and needs the name of its model.');
    const found = await this.#ask(place, entry);
    if (found.state === 'refused') throw new Told(found.text);
    if (found.state === 'unreachable') throw new Told(`${found.text} Nothing was saved.`);
    if (speech && found.project) entry.project = found.project;
    // A new key of the same company goes on with the model that was picked.
    const before = this.#keys[place];
    if (!speech && !entry.model && before?.model && found.ids.includes(before.model))
      if (vendorOf(before).id === vendorOf(entry).id) entry.model = before.model;
    await this.#write({ ...this.#keys, [place]: entry });
    this.#found.set(place, found);
    return this.view();
  }

  async remove(place) {
    this.#known(place);
    await this.#write(without(this.#keys, place));
    this.#found.delete(place);
    return this.view();
  }

  /** The model that answers in one place. Null is the best one the key can reach, whichever that is. */
  async choose(place, model) {
    this.#known(place);
    const entry = this.#keys[place];
    if (!entry || SPEECH.includes(place)) throw new Told('Paste a key first.');
    const rest = without(entry, 'model');
    if (model !== null) {
      const { ids } = await this.#service.reach(entry);
      if (!ids.includes(model)) throw new Told('This key cannot reach that model any more.');
    }
    await this.#write({ ...this.#keys, [place]: model === null ? rest : { ...rest, model } });
    return this.view();
  }

  /** Only the local emulator can run a complete synthetic question. */
  async tryOnce(place, question) {
    if (!this.#standIns) throw new Told('Use Check to verify access without sending a question.');
    const { AiEngine, costMicro, modelName, toAiError } = this.#rules;
    this.#known(place);
    const text = String(question ?? '').trim();
    if (text.length < 5 || text.length > 500) throw new Told('Type a question first.');
    const accounts = (await this.#service.accounts())[place] ?? [];
    if (accounts.length === 0) throw new Told('Paste a key first.');
    const uses = [];
    const started = performance.now();
    const since = () => Math.round(performance.now() - started);
    const out = { text: '', firstMs: 0, readyMs: 0, by: '', instead: '' };
    const engine = new AiEngine(
      () => accounts,
      () => {},
      { service: true, onUse: (use) => uses.push(use) },
    );
    try {
      await engine.answer({
        profile: SAMPLE,
        question: text,
        memory: '',
        transcript: '',
        signal: AbortSignal.timeout(60_000),
        onDelta: (piece) => {
          out.firstMs ||= since();
          out.text += piece;
        },
        onRestart: () => (out.text = ''),
        onServed: ({ model, label, reason }) => {
          out.by = `${modelName(model)} on ${label}`;
          // Why it was not the first choice.
          out.instead = reason ?? '';
        },
        onWritten: () => (out.readyMs = since()),
        onFixed: (better) => (out.text = better),
      });
    } catch (error) {
      throw new Told(`No answer came: ${toAiError(error).message}`);
    }
    out.readyMs ||= since();
    return {
      tried: { ...out, dollars: uses.reduce((all, use) => all + costMicro(use), 0) / DOLLAR },
    };
  }

  /** What ACED may spend in a day, and how much of it people without a plan. */
  async limit(day, free) {
    if (![day, free].every((sum) => Number.isFinite(sum) && sum >= 0) || day < 1 || free > day)
      throw new Told(
        'The limit for a day is at least $1, and Free cannot have more than all of it.',
      );
    if (day > MOST_DOLLARS)
      throw new Told(`More than $${MOST_DOLLARS} a day is not possible here.`);
    await this.#pilot({
      dailyBudgetMicro: Math.round(day * DOLLAR),
      trialDailyBudgetMicro: Math.round(free * DOLLAR),
    });
    return this.load();
  }

  /** Lets people in again after ACED has closed itself. */
  async reopen() {
    await this.#pilot({ enabled: true, circuitReason: undefined, circuitAt: undefined });
    return this.load();
  }

  async #pilot(fields) {
    const doc = this.#docs[PILOT];
    if (!doc) throw new Told("ACED's settings were not found on the server.");
    await this.#cloud.change(PILOT, fields, doc.version);
  }

  #known(place) {
    if (!PLACES.includes(place)) throw new Told('That place for a key does not exist.');
  }

  async #write(keys) {
    const { KEYS_DOC, sealKeys } = this.#rules;
    // One that is there is never replaced: the server that runs now is tied to it.
    if (!this.#secret) {
      const secret = randomBytes(32).toString('base64');
      await this.#cloud.makeSecret(SECRET, secret);
      this.#secret = secret;
    }
    const sealed = sealKeys(keys, this.#secret);
    await this.#cloud.change(
      KEYS_DOC,
      { sealed, savedAt: Date.now() },
      this.#docs[KEYS_DOC]?.version,
    );
    await this.load();
  }

  async #ask(place, entry) {
    if (SPEECH.includes(place)) return this.#hearing(entry.key);
    const { vendorOf, keyCredit, shortLabel } = this.#rules;
    if (this.#rules.disabledForService(entry))
      return { state: 'blocked', text: 'Gemini is off for ACED interviews.', ids: [] };
    const vendor = vendorOf(entry);
    const name = shortLabel(vendor.label);
    const { ids, failed } = await this.#service.reach(entry);
    // An own address need not have a list of its models.
    if (!failed || (vendor.id === 'custom' && !['auth', 'billing'].includes(failed))) {
      const credit = await keyCredit(this.#service.account(entry)).catch(() => null);
      return { state: 'works', text: '', credit, ids };
    }
    if (failed === 'auth')
      return { state: 'refused', text: `${name} does not accept this key.`, ids };
    if (failed === 'billing') return { state: 'empty', text: `Add money at ${name}.`, ids };
    return { state: 'unreachable', text: `${name} did not answer just now.`, ids };
  }

  /** Deepgram: whether the key may let ACED's users in, whether any money is left, and its project. */
  async #hearing(key) {
    const base = this.#standIns ? `${this.#standIns}/deepgram` : DEEPGRAM;
    const ask = async (path, body) => {
      const response = await fetch(`${base}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Token ${key}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(LIMIT_MS),
      });
      return { status: response.status, body: await response.json().catch(() => ({})) };
    };
    const tooFewRights = {
      state: 'refused',
      text: 'This key may do too little. Make one with the role Member at Deepgram.',
    };
    const silent = { state: 'unreachable', text: 'Deepgram did not answer just now.' };
    try {
      const [listed, pass] = await Promise.all([
        ask('/v1/projects'),
        ask('/v1/auth/grant', { ttl_seconds: 1 }),
      ]);
      if (listed.status === 401)
        return { state: 'refused', text: 'Deepgram does not accept this key.' };
      const project = listed.body.projects?.[0]?.project_id;
      if (pass.status === 403) return tooFewRights;
      if (listed.status !== 200 || pass.status !== 200 || !project) return silent;
      // Only the local simulator accepts audio probes. Project access, grants and
      // visible balances never require a production transcription request.
      const [money, hears] = await Promise.all([
        ask(`/v1/projects/${project}/balances`).catch(() => null),
        this.#standIns ? this.#rules.canHear(base, key) : null,
      ]);
      // Hearing permission and permission to read a project's credit are independent.
      const balances = money?.status === 200 ? money.body?.balances : null;
      const amounts = Array.isArray(balances)
        ? balances
            .filter((b) => /^usd$/i.test(b?.units))
            .map(({ amount }) =>
              typeof amount === 'string' && amount.trim() ? Number(amount) : amount,
            )
        : [];
      const credit =
        amounts.length && amounts.every(Number.isFinite)
          ? amounts.reduce((all, amount) => all + amount, 0)
          : null;
      const balance = { project, credit, billingDenied: money?.status === 403 };
      if (hears === 'empty' || (credit !== null && credit <= 0))
        return { state: 'empty', text: 'Add money at Deepgram.', ...balance };
      if (hears === 'refused') return tooFewRights;
      if (hears === 'unreachable') return { ...silent, ...balance };
      return { state: 'works', text: '', ...balance, accessOnly: !this.#standIns };
    } catch {
      return silent;
    }
  }

  /** Everything the window may know. No key is in it, only how each one ends. */
  async view() {
    const {
      ANSWERING,
      PLANS,
      NEW_UNTIL,
      dayMoney,
      VENDORS,
      vendorOf,
      shortLabel,
      menuFor,
      modelName,
      answerPrice,
      KEYS_DOC,
      KEYS_IN_USE_DOC,
    } = this.#rules;
    const accounts = await this.#service.accounts();
    const told = (place) => {
      const found = without(this.#found.get(place) ?? { state: 'unknown', text: '' }, 'ids');
      return { end: this.#keys[place].key.slice(-4), ...found };
    };
    const answers = (place) => {
      const entry = this.#keys[place];
      const [first] = accounts[place];
      const model = first?.models.answer[0];
      const vendor = entry && vendorOf(entry);
      const ids = this.#found.get(place)?.ids ?? [];
      return {
        key: entry ? { company: shortLabel(vendor.label), ...told(place) } : null,
        chosen: entry?.model ?? null,
        models:
          vendor && !this.#rules.disabledForService(entry)
            ? menuFor(vendor, place, ids).map((id) => ({
                id,
                name: modelName(id),
                price: answerPrice(id, vendor.id),
              }))
            : [],
        // Now, and with whose key: that may be another one than its own.
        now: model
          ? { name: modelName(model), price: answerPrice(model, first.vendor.id), from: first.from }
          : null,
      };
    };
    const speech = (place) => (this.#keys[place] ? { company: 'Deepgram', ...told(place) } : null);
    const [main, backup] = SPEECH.map(speech);
    const can = (key) => key && !['refused', 'empty'].includes(key.state);
    const company = (place) => {
      const entry = this.#keys[place];
      const vendor = entry && vendorOf(entry);
      return vendor?.id === 'custom' ? entry.url : vendor?.id;
    };
    const pilot = this.#docs[PILOT]?.data;
    const { all, gone, trial, trialGone } = dayMoney(pilot, this.#docs[this.#today]?.data);
    const used = this.#days.map((day) => {
      const { gone, trialGone } = dayMoney(pilot, day);
      const deepgram = day.providerObservedMicro ?? 0;
      // Deepgram counts whatever runs on its key. What ACED's own interviews did not hear is other use.
      const heard = (day.spentMicro ?? 0) - (day.llmSpentMicro ?? 0);
      const other = Math.max(0, deepgram - heard);
      return { day: day.id, all: gone, free: trialGone, deepgram, other };
    });
    const everything = (name) => used.reduce((sum, day) => sum + day[name], 0) / DOLLAR;
    const saved = this.#docs[KEYS_DOC]?.data.savedAt ?? null;
    const inUse = this.#docs[KEYS_IN_USE_DOC]?.data ?? null;
    return {
      simulator: Boolean(this.#standIns),
      // Whom a key can belong to that does not say it itself.
      companies: Object.values(VENDORS)
        .filter(({ id }) => id !== 'custom')
        .map(({ id, label }) => ({ id, name: shortLabel(label) })),
      answers: Object.fromEntries(ANSWERING.map((place) => [place, answers(place)])),
      hearing: { main, backup, now: can(main) ? 'main' : can(backup) ? 'backup' : null },
      // A backup that will fail together with what it stands behind.
      tied: {
        answers: !!company('backup') && PLANS.some((plan) => company(plan) === company('backup')),
        hearing: !!main?.project && main.project === backup?.project,
      },
      saved: {
        at: saved,
        usedSince: inUse && inUse.savedAt === saved ? inUse.at : null,
        ever: !!inUse,
      },
      unreadable: this.unreadable,
      money: pilot && {
        // Of all days together.
        used: {
          all: everything('all'),
          free: everything('free'),
          deepgram: everything('deepgram'),
          other: everything('other'),
          since: used
            .filter(({ all }) => all > 0)
            .map(({ day }) => day)
            .sort()[0],
        },
        // What a day may cost. From newUntil on nobody can start an interview, or nobody in Free.
        newUntil: NEW_UNTIL,
        day: all / DOLLAR,
        free: trial / DOLLAR,
        full: gone >= all * NEW_UNTIL,
        freeFull: trialGone >= trial * NEW_UNTIL,
        open: pilot.enabled === true,
        closedBecause: pilot.enabled === true ? null : (pilot.circuitReason ?? null),
        closedAt: pilot.enabled === true ? null : (pilot.circuitAt ?? null),
      },
    };
  }
}
