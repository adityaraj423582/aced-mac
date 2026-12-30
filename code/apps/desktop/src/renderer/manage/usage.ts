import { TRIAL_SECONDS, type PublicState } from '@aced/core';
import { button, byId, plural } from '../shared/dom';
import { kindOf, ownKeysPrice } from './plans';
import { NAMES } from './who';

const TRIAL_MINUTES = TRIAL_SECONDS / 60;

/** What the Usage page says. */
export interface Used {
  lede: string;
  /** How much, in a card that looks like the plan. */
  card?: {
    look: 'trial' | 'starter' | 'pro' | '';
    kind: string;
    number: string;
    unit: string;
    /** How far the bar goes, in percent. */
    bar?: number;
    notes: string[];
  };
  /** Below it, what goes with that and where it can be changed. */
  more?: { title: string; say?: string; go: 'plans' | 'mode'; now?: true };
}

const day = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, { dateStyle: 'long' });

export function usedOf(state: PublicState): Used {
  const { account, accountRead, managedConfigured, mode, ownKeys } = state;
  if (!account && managedConfigured) return { lede: 'Sign in to see how much is left.' };

  const own = mode === 'byok' || !account;
  const trial = account?.tier === 'trial';
  const minutes = Math.ceil((account?.remainingSeconds ?? 0) / 60);
  const interviews = account?.sessionPacks ? (account.paidSessions ?? 0) : 0;
  const usage = account?.usage;
  const kind = kindOf(account?.plan);
  const plan = kind ? NAMES[kind] : 'Paid';
  const left = usage
    ? `${usage.percent}% used`
    : interviews
      ? `${plural(interviews, 'interview')} left`
      : `${plural(minutes, 'minute')} left`;

  if (own) {
    const due = ownKeys === 'due';
    return {
      lede: 'ACED answers with your own keys.',
      card: {
        look: '',
        kind: 'Your own keys',
        number: due ? ownKeysPrice(state) : 'Unlimited',
        unit: due ? 'once to start' : 'interviews',
        notes: ['You pay the AI companies directly.'],
      },
      ...(account &&
        accountRead && {
          more: {
            title: 'ACED’s AI',
            say: `${trial ? 'Free trial' : plan}: ${left}.`,
            go: 'mode' as const,
          },
        }),
    };
  }
  // The server has not been reached yet: what is left is not known, which is not nothing.
  if (!accountRead)
    return {
      lede: 'How much of your plan is used.',
      card: {
        look: '',
        kind: 'Your plan',
        number: '–',
        unit: '',
        notes: ['Not read yet. Refresh asks for it again.'],
      },
    };

  const flagged = account.flagged
    ? [
        'A refund or dispute is being looked at. Write to support@aced.co.in before your next interview.',
      ]
    : [];
  if (trial)
    return {
      lede: 'How much of your free trial is left.',
      card: {
        look: 'trial',
        kind: 'Free trial',
        number: String(minutes),
        unit: `of ${TRIAL_MINUTES} minutes left`,
        bar: Math.min(100, (minutes / TRIAL_MINUTES) * 100),
        notes: [
          minutes
            ? 'Spoken answers only. At zero ACED stops, also during an interview.'
            : 'Used up. Choose a plan for your next interview.',
          ...flagged,
        ],
      },
      more: {
        title: 'Starter and Pro',
        say: 'More time, and every feature unlocked.',
        go: 'plans',
        ...(!minutes && { now: true }),
      },
    };

  const over = usage ? usage.percent >= 100 : account.remainingSeconds <= 0;
  const earlier = Math.floor((account.paidSeconds ?? 0) / 60);
  const spare = Math.ceil((account.trialSeconds ?? 0) / 60);
  return {
    lede: usage ? 'How much of your plan is used.' : 'How much of your plan is left.',
    card: {
      look: kind ?? 'pro',
      kind: `${plan} plan`,
      number: usage ? `${usage.percent}%` : String(interviews || minutes),
      unit: usage
        ? 'used'
        : interviews
          ? `${interviews === 1 ? 'interview' : 'interviews'} left`
          : `${minutes === 1 ? 'minute' : 'minutes'} left`,
      ...(usage && { bar: usage.percent }),
      notes: [
        over
          ? 'Used up. Choose a plan for your next interview.'
          : usage
            ? 'If the bar fills up during an interview, you can still finish it.'
            : '',
        (interviews || usage) && spare ? `${plural(spare, 'trial minute')} as well.` : '',
        account.sessionPacks && earlier ? `${plural(earlier, 'minute')} from an earlier pack.` : '',
        ...flagged,
      ].filter(Boolean),
    },
    more: {
      title: account.periodEnd ? `Runs until ${day(account.periodEnd)}` : `${plan} plan`,
      go: 'plans',
      ...(over && { now: true }),
    },
  };
}

/** The Usage page: how much of the plan or the trial is used, and what comes after it. */
export function createUsage(deps: {
  state: () => PublicState;
  /** Asks the server again. */
  check: () => Promise<void>;
  /** To the plans, or to what ACED answers with. */
  go: (where: 'plans' | 'mode') => Promise<void>;
  showError: (error: unknown) => void;
}) {
  let where: 'plans' | 'mode' = 'plans';

  function render() {
    const { lede, card, more } = usedOf(deps.state());
    byId('usage-lede').textContent = lede;
    byId('account-minutes').hidden = !card;
    byId('usage-more').hidden = !more;
    if (card) {
      byId('account-minutes').dataset.plan = card.look;
      byId('minutes-kind').textContent = card.kind;
      byId('minutes-left').textContent = card.number;
      byId('minutes-unit').textContent = card.unit;
      byId('minutes-bar').hidden = card.bar === undefined;
      byId('minutes-bar').style.setProperty('--fill', `${card.bar ?? 0}%`);
      byId('minutes-used').textContent = card.notes.join(' ');
      // Own keys have nothing that is counted.
      button('account-refresh').hidden = card.look === '' && !!card.unit;
    }
    if (more) {
      where = more.go;
      byId('usage-title-more').textContent = more.title;
      byId('usage-say').textContent = more.say ?? '';
      const go = button('usage-go');
      go.textContent = more.go === 'plans' ? 'See plans' : 'Change';
      go.classList.toggle('btn-ink', !!more.now);
    }
  }
  const on = (id: string, work: () => Promise<void>) =>
    button(id).addEventListener('click', () => void work().catch(deps.showError));
  on('account-refresh', deps.check);
  on('usage-go', () => deps.go(where));
  return { render };
}
