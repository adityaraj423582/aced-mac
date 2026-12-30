import type { AnswerLength } from '../contracts';
import { asksOwnStory, EXPERIENCE } from './question-kinds';
import {
  asksSimply,
  asksWatertight,
  commonNote,
  kindOf,
  shapeOf,
  SIMPLY_NOTE,
  WATERTIGHT_NOTE,
  type QuestionKind,
} from './shapes';

/**
 * The instructions for one question: how long, in which shape, and what may be said about the user, the
 * company and today. They are the last thing the model reads, which is where they work best.
 */

/** Plainly the employer, whatever else the question says. */
const OUR_COMPANY =
  /\bour (company|organi[sz]ation|firm|business|team|bank|store|brand)\b|\bwork (for|with) us\b|\bjoin(ing)? us\b|\bwhy (us|here)\b|\bknow about us\b|\bwhy (this|the) (role|job|position|company|firm)\s*[.?!]*\s*$|\bwhat (does )?(this|the) (company|organi[sz]ation|firm) (do|does|sells?|makes?)\b/i;
/**
 * Words that are the employer or the job only in some questions: "the role of the kernel", "hedge
 * the position", "the bank's hedging" and "the job scheduler" are none of them about this job.
 */
const PERHAPS_COMPANY =
  /\b(this|the) (company|organi[sz]ation|firm|business|team|bank|store|brand)\b|\b(this|the) (role|job)\b(?! (of|scheduler|queue|runner|server|control))|(?<!\b(close|hedge|open|exit|enter|size|unwind|hold|keep|cut|reduce|increase|liquidate|roll|scale|take|add to|monitor|value|price) )\b(this|the) position\b(?! (of|siz\w+|limits?|in the|at))/i;
/** ...and it is, when the question is about the person wanting it, knowing it or being right for it. */
const WANTS_JOB =
  /\b(attract\w*|interest(s|ed)|appeal\w*|want|apply\w*|applied|join\w*|excit\w*|motivat\w*|drew you|draws you|fit (for|in|into)|suit(s|ed|able)\b.*|right (person|candidate|fit)|hire you|choose you|your (expectations?|goals?|understanding|idea|impression)|do you expect|know about|heard (of|about)|find out about|understand (about )?(the|this) (role|job|position)|bring to|qualif\w*|good (at|for)|succeed in|see yourself|like (about|most)|think (of|about)|change about|improve (about|at)|leav\w+|stay (with|at))\b/i;

/** About the employer or the job itself, of which nothing is known. */
function asksAboutCompany(turn: string): boolean {
  return (
    OUR_COMPANY.test(turn) ||
    (PERHAPS_COMPANY.test(turn) && /\b(you|your)\b/i.test(turn) && WANTS_JOB.test(turn))
  );
}

const PERSON = '(customer|client|caller|guest|patient|passenger|shopper|resident)';
const SCENARIO_PERSON = new RegExp(
  `\\b(an?|the|one|your|another)( [\\w-]+){0,2} ${PERSON}s? (says?|said|tells|told|complains?|complained|demands?|demanded|shouts?|threatens?|insists?|refuses to|starts|calls? (in|you|to|us|and)|called (in|you|to|us|and)|asks? (you|to|for (an?|the|their) (refund|discount|manager|supervisor|compensation))|wants? (to|you|an?|their)|is (very |really |so |being )?(angry|upset|unhappy|rude|furious|frustrated|shouting|crying|aggressive|abusive|waiting|complaining|demanding|threatening|confused|late|unwell|in pain))\\b`,
  'i',
);
/** What the employee would actually SAY; "what would you say is the best database" is an opinion. */
const SCENARIO_REPLY =
  /\bwhat (do|would|will|should) you (say|tell|reply|respond)( (to|back to))?( (him|her|them|that person|(the|this|that|your|a) (\w+ )?(customer|client|caller|guest|patient|passenger|manager|boss|colleague|coworker|person)))?\s*[.?!]*\s*$|\bwants? (a|their) (refund|money back)\b/i;
/** A client that is a program, not a person. */
const MACHINE_CLIENT =
  /\bclient\b.*\b(servers?|requests?|responses?|sockets?|protocol|https?|tcp|udp|dns|api|endpoint|databases?|packets?|cache|threads?|tokens?|browser|certificate|tls|ssl|load balancer|handshake|latency|message queue|order ?book|exchange)\b|\b(servers?|https?|tcp|dns|api|websocket)\b.*\bclient\b/i;

/** A role-play: "a customer says...", "what would you say?". */
function isScenario(turn: string): boolean {
  if (MACHINE_CLIENT.test(turn)) return false;
  return SCENARIO_PERSON.test(turn) || SCENARIO_REPLY.test(turn);
}

/** Something happening now, which no model can know. */
const LIVE =
  /\b(current(ly)? (price|rate|trading|weather)|latest (news|score|price|rate)|(stock|share) price (of|now|today)|(what|how much)('s| is) (?!an? )[^?]{0,40}\b(stock|share) price|(any|the) (recent |latest )?news (about|on|of|from)|trading at|(the|how is|what is) weather( (like|today|now|tomorrow)|\W*$)|who won (the|yesterday|last)\b.{0,30}\b(match|game|election|cup|final|series|race|title|award)|breaking news)\b/i;
/** With the time it is a sign as well: "what is gold at today?", but not "thanks for coming today". */
const NOW = /\b(right now|at the moment|today|tonight|yesterday|last night|this (morning|week))\b/i;
const OF_THE_WORLD =
  /\b(prices?|rates?|markets?|index|news|headlines?|happen\w*|going on|won|win|score|stocks?|shares?|gold|oil|bitcoin|crypto|currency|rupee|dollar|euro|inflation|election|match|game|weather|temperature|who (is|are))\b/i;

const DATE_ASKED =
  /\bwhat (day|date|month|year) is it\b|\bwhat('s| is) (the|today's) (day|date|month|year)\b/i;

/** Answered by one fact or one worked number. */
const SHORT =
  /^\W*(so |and |ok(ay)? |now )*(what('s| is) \d|what('s| is) the (capital|square root|population|boiling|chemical|probability|expected|minimum|maximum|value|answer|sum|product|derivative|integral)|who (wrote|invented|discovered|painted|is the|was the)|when (did|was|is)|where is|which (country|city|year)|how (many|much|far|old|tall)|capital of|expected number)|\bprobability\b|\bminimum (number|weighings)|\b(when|where) do they meet\b/i;

/** Wants a plan, a structure or a judgement. */
const DEEP =
  /\b(design|architect\w*|scale|how would you|how do you approach|strategy|strategies|walk (me|us) through|pros and cons|trade.?offs?|end to end|in detail|step by step|explain in depth)\b/i;

/** How many points a kind of question takes: short, normal, long. */
const COUNTS: Partial<Record<QuestionKind, [string, string, string]>> = {
  'ask-them': ['exactly 2 points', 'exactly 3 points', 'exactly 4 points'],
  repeat: ['1 or 2 points', '2 or 3 points', '3 points'],
  challenge: ['1 or 2 points', '2 or 3 points', '4 points'],
  'role-play': ['exactly 2 points', 'exactly 4 points', 'exactly 6 points'],
  introduction: ['exactly 3 points', 'exactly 5 points', 'exactly 7 points'],
  closing: ['exactly 2 points', 'exactly 4 points', 'exactly 6 points'],
  playful: ['1 point', 'exactly 2 points', 'exactly 3 points'],
  calculate: [
    '1 point, or 2 if the working needs it',
    '2 points, or up to 4 if the working needs them',
    '4 points: the result, the working, the check, then what it means',
  ],
  estimate: ['exactly 3 points', 'exactly 5 points', 'exactly 7 points'],
  compare: ['exactly 2 points', 'exactly 4 points', 'exactly 7 points'],
  diagnose: ['exactly 3 points', 'exactly 5 points', 'exactly 8 points'],
  case: ['exactly 3 points', 'exactly 5 points', 'exactly 8 points'],
  'follow-up': ['1 or 2 points', '2 or 3 points', '4 or 5 points'],
  remark: ['1 point', '1 point', '1 point'],
};
const LENGTHS: AnswerLength[] = ['short', 'normal', 'long'];

/**
 * How many points to write. Decided here and given as one plain number: offered a scale to choose
 * from, the model took the top of it every time and padded a multiplication with trivia.
 */
export function pointCount(
  turn: string,
  length: AnswerLength = 'normal',
  kind: QuestionKind = kindOf(turn),
): string {
  const each = length === 'short' ? ', each at most 18 words' : '';
  if (questionsIn(turn) > 1) {
    if (length === 'short') return `one point per question, at most 3 in all${each}`;
    if (length === 'long') return 'two or three points per question, at most 9 in all';
    return 'one or two points per question, at most 5 in all';
  }
  const count = COUNTS[kind]?.[LENGTHS.indexOf(length)];
  if (count) return count + each;
  const deep = DEEP.test(turn) || asksWatertight(turn, kind);
  if (length === 'short') {
    if (deep) return `exactly 3 points${each}`;
    if (SHORT.test(turn)) return `1 point, or 2 if the working needs it${each}`;
    return `exactly 2 points${each}`;
  }
  if (length === 'long') {
    if (deep) return 'exactly 8 points, going into how and why, with an example';
    if (SHORT.test(turn)) return '3 points: the answer, the working, then what it means';
    return 'exactly 6 points, going into how and why, with an example';
  }
  if (deep) return 'exactly 5 points';
  if (SHORT.test(turn)) return '2 points, or 3 if the working needs it: the answer, then why';
  return '3 or 4 points';
}

const questionsIn = (turn: string): number => (turn.match(/\?/g) ?? []).length;

/** These say what the whole turn is, however many questions are in it. */
const WHOLE_TURN: QuestionKind[] = [
  'ask-them',
  'repeat',
  'challenge',
  'role-play',
  'calculate',
  'diagnose',
  'case',
  'follow-up',
  'remark',
];

const ABOUT_THEM: QuestionKind[] = ['personal', 'introduction', 'closing'];
const SAYS_YOU = /\b(you|your|yours|yourself|you've|you're|you'd)\b/i;

const CODE_HINT =
  "THIS ASKS FOR CODE, which they will type. Line 1: one '• ' line with the approach. Then the complete, " +
  'correct code between two ``` lines, the language after the first one, with real line breaks and ' +
  'indentation; never squeezed into one line or split into bullets. Check it on the smallest input and on one odd ' +
  "one before you write it. Last line: one '• ' line with the complexity or an edge case.";

export interface HintContext {
  kind?: QuestionKind;
  /** Lines of the resume ride along as proof, though the question is about a subject. */
  proof?: boolean;
}

/** Extra instructions for this turn, to be the last thing the model reads. */
export function closingHints(
  turn: string,
  knowsUser = false,
  length: AnswerLength = 'normal',
  /** The user pasted the job advert, so the role and the employer are not unknown. */
  knowsJob = false,
  { kind = kindOf(turn), proof = false }: HintContext = {},
): string[] {
  const hints: string[] = [];
  const company = asksAboutCompany(turn);
  if (kind === 'write-code') hints.push(CODE_HINT);
  else {
    // The instructions speak of three to five points; a length the user chose stands above that.
    const chosen =
      length === 'normal' ? '' : ' THE USER CHOSE THIS LENGTH: it replaces any other count above.';
    hints.push(`LENGTH: ${pointCount(turn, length, kind)}.${chosen}`);
  }
  // Two questions of two kinds have no one shape; the general rules cover each part.
  if (questionsIn(turn) < 2 || WHOLE_TURN.includes(kind)) hints.push(shapeOf(kind));
  if (!company) hints.push(commonNote(turn));
  if (asksSimply(turn)) hints.push(SIMPLY_NOTE);
  if (asksWatertight(turn, kind)) hints.push(WATERTIGHT_NOTE);

  if (
    knowsUser &&
    (ABOUT_THEM.includes(kind) ||
      asksOwnStory(turn) ||
      EXPERIENCE.test(turn) ||
      kind === 'follow-up')
  ) {
    hints.push(
      'THIS IS ABOUT THE USER. Answer from ABOUT THE USER, in the first person, with the real names, ' +
        'numbers and results written there, picking what fits this question. EVERY statement about what ' +
        'the user did, used, built, decided or achieved must be written in the notes. Do not add a tool, ' +
        'a number, a process, a colleague, a reaction or an outcome that is not there, however likely ' +
        'it sounds: one true sentence is better than four with invented detail. Once the notes are used ' +
        "up, either stop, or add a point that starts 'I would' or 'What matters is' (a view, not a " +
        'history), or leave a [blank in square brackets] for the user to fill in.',
    );
  } else if (knowsUser && SAYS_YOU.test(turn)) {
    hints.push(
      'If this asks for a fact about the user, take it from ABOUT THE USER; what the notes do not say is ' +
        "a [blank in square brackets]. If it is really about the subject ('how would you...', 'what do " +
        "you think...'), just answer it.",
    );
  } else if (asksOwnStory(turn)) {
    hints.push(
      "THIS ASKS FOR THE USER'S OWN STORY, which you do not know. Write the answer as a ready-to-say " +
        'FRAME: complete first-person sentences in which EVERY specific is a [blank] - role, employer, ' +
        "project, technology, problem, number, duration, outcome. Example: '• At [company], while working " +
        "on [project], I [the mistake you made], and it cost [the consequence].' Do not name any concrete " +
        'problem, technology, figure or result yourself, not even a plausible one.',
    );
  } else if (!proof && SAYS_YOU.test(turn) && kind !== 'ask-them') {
    hints.push(
      'You know nothing about the user. A fact about their own life, work or past is a [blank in square ' +
        "brackets]; claim nothing on their behalf. If the question is really about the subject ('how would " +
        "you...', 'what do you think...'), just answer it, with no blanks.",
    );
  }
  if (company && knowsJob) {
    hints.push(
      'THIS IS ABOUT THE COMPANY OR THE ROLE. Take the reasons from the JOB ADVERT: name two or three ' +
        'things actually written in it (a duty, what it asks for, what it says about the employer) and say ' +
        "why each one suits the user. Do not praise 'innovation', 'culture' or 'growth' unless the advert " +
        'says it, and name nothing about the company that is not written there: that stays a [blank].',
    );
  } else if (company) {
    hints.push(
      "YOU DO NOT KNOW THIS COMPANY OR THIS ROLE. Do not praise its 'innovation', 'culture', 'growth' or " +
        "'impact' as if you knew them, and name no product. Give the reason as a frame the user completes: " +
        "'[what you like about the company]', '[what draws you to the role]', then what they would bring.",
    );
  }
  if (isScenario(turn)) {
    hints.push(
      'THIS IS A SCENARIO: speak as the employee handling it. Apologise, take ownership, say what you will ' +
        'check and do right now and when you will come back to them. Do NOT grant or promise a refund, a ' +
        "credit, a discount or compensation - say you will check what the company's policy allows.",
    );
  }
  hints.push(
    'WORDS: plain, everyday spoken English in short sentences. None of: leverage, stakeholders, high-impact, ' +
      "actionable, alignment, cross-functional, synergy, 'drive growth', 'deliver results', scalable.",
  );
  const happening = NOW.test(turn) && OF_THE_WORLD.test(turn) && !SAYS_YOU.test(turn);
  if ((LIVE.test(turn) || happening) && !DATE_ASKED.test(turn)) {
    hints.push(
      "YOU CANNOT SEE ANYTHING HAPPENING NOW. Point 1 says you don't have the live figure or news in front " +
        'of you. Then say only what is durably true. State NO current or recent price, rate, score, ' +
        'decision, date or news item, not even one you think you remember.',
    );
  }
  return hints.filter(Boolean);
}
