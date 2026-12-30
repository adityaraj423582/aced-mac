import type { Profile } from '../contracts';
import {
  asksExperience,
  asksOwnStory,
  hasWord,
  profileCovers,
  shortNamesIn,
  subjectWords,
} from './question-kinds';
import { kindOf, type QuestionKind } from './shapes';

/**
 * What the user's own resume, role and job advert do for an answer.
 *
 * Which part of the resume is sent with a question is decided here, in code, because it decides
 * whether the answer is true: given a resume that says nothing about the question, a model pinned
 * invented projects on the employers in it. So a question about the user gets the whole resume when
 * the resume can answer it, a question about a subject gets only the lines that prove the user has
 * done it, and everything else gets none of it.
 */

// --- The resume, line by line -------------------------------------------------------------

export interface ResumeLine {
  text: string;
  /** The job or project it stands under: "Lumen Pay, Senior Engineer, 2021 to now". */
  where: string;
}

const MARK = /^\s*(?:[•●▪◦‣∙·*–—-]|\d{1,2}[.)])\s+/;
const ENDS = /[.!?:;]$/;
/** A line ending in one of these goes on in the next: a PDF breaks a sentence where the page ends. */
const GOES_ON =
  /(?:[,&(/-]|\b(?:and|or|of|the|a|an|to|for|with|in|on|at|by|from|into|that|using|via|per|as))$/i;
const YEAR = /\b(?:19|20)\d{2}\b/;
const SECTION =
  /^(?:professional |work |employment |career |key |technical |core |relevant |academic )*(?:summary|profile|objective|about( me)?|career|experience|history|education|skills|projects|certifications?|awards|languages|interests|hobbies|references|publications|training|qualifications|achievements|volunteering)\W*$/i;
const CONTACT = /@|https?:|www\.|linkedin|\+?\d[\d ()-]{8,}/i;

/** A line that says how to reach somebody. "2018 - 2020" looks like a phone number and is none. */
const isContact = (text: string): boolean =>
  /\S@\S/.test(text) || (CONTACT.test(text) && !YEAR.test(text));

/** The resume as whole statements, each with the job it belongs to. Headings and lists are left out. */
export function resumeLines(resume: string): ResumeLine[] {
  const whole: Array<{ text: string; marked: boolean }> = [];
  let gap = true;
  for (const raw of resume.split(/\r?\n/)) {
    const marked = MARK.test(raw);
    const text = raw.replace(MARK, '').replace(/\s+/g, ' ').trim();
    const last = whole[whole.length - 1];
    if (text && !marked && isContact(text)) whole.push({ text, marked });
    else if (text && last && !gap && !marked && !ENDS.test(last.text) && /^[a-z(%&]/.test(text))
      last.text += last.text.endsWith('-') ? text : ` ${text}`;
    else if (text && last && !gap && !marked && GOES_ON.test(last.text)) last.text += ` ${text}`;
    else if (text) whole.push({ text, marked });
    gap = !text;
  }
  const lines: ResumeLine[] = [];
  let heads: string[] = [];
  let where = '';
  for (const { text, marked } of whole) {
    // "Engineer | Lumen Pay | 2018 - 2020": the marks between them are no words.
    const words = text.split(' ').filter((word) => /[\p{L}\d]/u.test(word)).length;
    if (
      SECTION.test(text) ||
      (text.length > 3 && text === text.toUpperCase() && !YEAR.test(text))
    ) {
      heads = [];
      where = '';
    } else if (!marked && isContact(text)) {
      // What stood above it is a name and an address, unless it is the heading of a job.
      if (!heads.some((head) => YEAR.test(head))) heads = [];
    } else if (!marked && words <= 14 && !/[.!]$/.test(text)) {
      heads.push(text);
    } else {
      if (heads.some((head) => YEAR.test(head))) where = heads.slice(-3).join(', ');
      heads = [];
      const list = (text.match(/,/g) ?? []).length + 1 > words * 0.4;
      if (words >= 4 && !list && !CONTACT.test(text)) lines.push({ text, where });
    }
  }
  return lines;
}

/** Words that any line of any resume has: alone they prove nothing about the question. */
const WEAK = new Set(
  (
    'design build built create develop manage manager handle lead leading leader make improve change plan team teams ' +
    'people project projects system systems process problem question start first best different important company job ' +
    'role year years month week large small high deal call give take help need want show keep move part task level ' +
    'number value good result results data user users customer customers client clients product products service ' +
    'services business right someone would could should will your with sure happens happen approach steps step tell ' +
    'explain describe difference between which better example time times main able new work working using used ' +
    'patient patients resident residents student students pupil pupils guest guests colleague colleagues manager'
  ).split(' '),
);

const stemOf = (word: string): RegExp =>
  new RegExp(
    `(?<![a-z0-9])${word.slice(0, Math.max(4, word.length - 3)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
    'i',
  );

interface Clue {
  found: (line: string) => boolean;
  weight: number;
}
function clues(text: string, strong: number, weak: number): Clue[] {
  const words = [...new Set(subjectWords(text))].map((word) => {
    const stem = stemOf(word);
    return { found: (line: string) => stem.test(line), weight: WEAK.has(word) ? weak : strong };
  });
  const names = [...new Set(shortNamesIn(text))].map((name) => ({
    found: (line: string) => hasWord(line, name),
    weight: strong,
  }));
  return [...words, ...names];
}

/** Below this a line merely shares an everyday word with the question. */
const ABOUT_IT = 1.5;

/**
 * The lines of the resume that have most to do with a question, best first. With `fits` "question"
 * a line must be about the question's own subject; with "job" the ones the job asks for will do.
 */
export function closestLines(
  profile: Profile,
  turn: string,
  fits: 'question' | 'job',
  max = 2,
): ResumeLine[] {
  const lines = resumeLines(profile.resume);
  const asked = clues(turn, 2, 0.75);
  const wanted = clues(`${profile.role}\n${profile.advert ?? ''}`, 0.4, 0.15);
  // A word that stands in most lines tells them apart no better than one that stands in none.
  const rarity = (clue: Clue): number => {
    const holding = lines.filter(({ text }) => clue.found(text)).length;
    return holding > Math.max(3, lines.length / 2) ? 0.4 : 1;
  };
  const weigh = (all: Clue[]) =>
    all.map((clue) => ({ ...clue, weight: clue.weight * rarity(clue) }));
  const askedFor = weigh(asked);
  const wantedFor = weigh(wanted);
  const sum = (all: Clue[], line: string): number =>
    all.reduce((total, clue) => total + (clue.found(line) ? clue.weight : 0), 0);
  return lines
    .map((line) => {
      const direct = sum(askedFor, line.text);
      const job = Math.min(1.2, sum(wantedFor, line.text));
      const proof = /\d/.test(line.text) ? 0.3 : 0;
      return { line, direct, about: direct + job, score: direct + job + proof };
    })
    .filter(({ direct, about }) => fits === 'job' || (direct > 0 && about >= ABOUT_IT))
    .sort((a, b) => b.score - a.score)
    .slice(0, max)
    .map(({ line }) => line);
}

const quoted = ({ text, where }: ResumeLine): string => `- ${where ? `[${where}] ` : ''}${text}`;

// --- What rides along ---------------------------------------------------------------------

/**
 * Asked of the user as a whole. The question names nothing that stands in a resume ("why should we
 * hire you?", "why do you want this job?"), and yet the resume is exactly what answers it.
 */
const AS_A_WHOLE =
  /\b(strengths?|hire you|choose you|sets you apart|makes you|good at|best at|proud(est)?|achievements?|accomplishments?|success(es|ful)?|qualif\w+|qualities|(good|right|great|strong|perfect|best) (fit|match|person|candidate|choice)|suit(ed|able|s you)|bring to|contribute|skill ?sets?|your skills|relevant experience|career|next step|see yourself|yourself|motivat\w+|drives you|excites you|interest(s|ed)|attract(s|ed)|appeal\w*|appl(y|ied|ying)|leav(e|ing)|left|looking for|typical day|day.to.day|your (current|last|latest|previous|present|most recent) (job|role|position|company|employer|work|project))\b|\bwhy (do|did|would) you (want|choose|become|like)\b|\bwhat do you do( now| currently| at work)?\W*$/i;
/**
 * Something that went badly or between people. A resume does not tell such things, and asked for "a
 * disagreement with your manager" with the resume attached, a model made one out of a project in it.
 */
const HARD_STORY =
  /\b(weakness(es)?|mistakes?|fail(ure|ures|ed)?|conflicts?|disagree\w*|argu(ment|ed)|criticism|criticised|criticized|regrets?|difficult (person|people|colleague|coworker|customer|client|situation|decision|conversation)|angry|stress\w*|under pressure|missed|went wrong|let (someone|anyone) down|unethical|unpopular)\b/i;
/** ...unless it says so in as many words. */
const toldInResume = (turn: string, resume: string): boolean => {
  const word = HARD_STORY.exec(turn)?.[1] ?? '';
  return /^(conflict|disagree|criti)/i.test(word) && stemOf(word.toLowerCase()).test(resume);
};

/** Kinds that are about a subject: there the resume is at most a proof. */
const ABOUT_SUBJECT: QuestionKind[] = [
  'approach',
  'diagnose',
  'case',
  'compare',
  'opinion',
  'explain',
];
/** Kinds where nothing about the user belongs in the answer. */
const NOT_ABOUT_USER: QuestionKind[] = [
  'calculate',
  'estimate',
  'write-code',
  'ask-them',
  'playful',
  'remark',
];
const REFERS_BACK: QuestionKind[] = ['follow-up', 'repeat', 'challenge', 'added'];

/** What of the resume goes with a question: all of it, the lines that prove a point, or nothing. */
export type FromResume = { all: true } | { all: false; lines: ResumeLine[] };
const NOTHING: FromResume = { all: false, lines: [] };

export function fromResume(
  profile: Profile,
  turn: string,
  kind: QuestionKind,
  /** The question before this one, which a follow-up belongs to. */
  previous = '',
): FromResume {
  if (REFERS_BACK.includes(kind)) {
    // "What was the hardest part?" is about whatever was just told, "why?" about the last answer.
    const about = kindOf(previous, { role: profile.role });
    const told = previous && !REFERS_BACK.includes(about);
    return told && fromResume(profile, previous, about).all ? { all: true } : NOTHING;
  }
  if (NOT_ABOUT_USER.includes(kind)) return NOTHING;
  const personal =
    kind === 'personal' || kind === 'introduction' || kind === 'closing' || asksOwnStory(turn);
  if (personal && HARD_STORY.test(turn) && !toldInResume(turn, profile.resume)) return NOTHING;
  if (kind === 'introduction' || kind === 'closing') return { all: true };
  if (personal && AS_A_WHOLE.test(turn)) return { all: true };
  if (ABOUT_SUBJECT.includes(kind))
    return { all: false, lines: closestLines(profile, turn, 'question') };
  return profileCovers(turn, profile.resume) ? { all: true } : NOTHING;
}

/** The lines of the resume sent as proof for a question about a subject. */
export const proofNote = (lines: ResumeLine[]): string =>
  lines.length === 0
    ? ''
    : "THE USER'S OWN PROOF (from their resume, the lines closest to this question):\n" +
      `${lines.map(quoted).join('\n')}\n` +
      'This is all that is known about the user. If one of them really is about this question, use that ONE in ONE ' +
      'point after the direct answer, in the first person, with its exact names and figures and nothing added to it. ' +
      'If none does, leave the user out.';

/** Points at the facts worth choosing when the whole resume rides along. */
export function bestFactsNote(profile: Profile, turn: string): string {
  // "Why should we hire you?" is answered by what the job asks for, "have you used Kafka?" by Kafka.
  const lines = closestLines(profile, turn, AS_A_WHOLE.test(turn) ? 'job' : 'question', 3);
  return lines.length === 0
    ? ''
    : `THE FACTS IN ABOUT THE USER THAT SEEM TO FIT THIS QUESTION AND THIS JOB BEST:\n${lines.map(quoted).join('\n')}`;
}

// --- The level of the job -----------------------------------------------------------------

const LEADS =
  /\b(head|director|vp|vice president|chief|c[etofim]o|president|team ?lead(er)?|supervisor|foreman|principal (teacher|of)|headteacher|matron|charge nurse|nurse in charge|ward sister|(engineering|people|sales|office|store|shop|restaurant|hotel|ward|nurse|general|branch|regional|area|shift|operations|plant|production|warehouse|kitchen|human resources|hr|finance|marketing|it|support|customer service|contact cent(er|re)|call cent(er|re)) manager|head chef|sous chef)\b/i;
const SENIOR =
  /\b(senior|sr|staff engineer|lead|principal|expert|specialist lead|architect|partner)\b/i;
const STARTING =
  /\b(junior|jr|intern(ship)?|graduate|grad|trainee|apprentice\w*|entry.level|student|newly qualified|placement|werkstudent)\b/i;

/** How much the interviewers expect, taken from the job's own title. */
export function levelNote(role: string): string {
  if (STARTING.test(role))
    return (
      'LEVEL: this is a starting job. Show sound basics, careful work and that the user checks and asks early. Do not ' +
      'speak as if they ran the place.'
    );
  if (LEADS.test(role))
    return (
      'LEVEL: this job leads people. Show how the user sets direction, decides and gets results through others, not ' +
      'only what they do with their own hands.'
    );
  if (SENIOR.test(role))
    return (
      'LEVEL: this is a senior job. Show judgement: the trade-off, what the user would NOT do and why, and how others ' +
      'are brought along. Skip what every beginner knows.'
    );
  return '';
}

// --- Not used this one, but that one -------------------------------------------------------

/** Things that do much the same job, so that knowing one says something about another. */
const ALIKE: string[][] = [
  ['Kubernetes', 'Docker', 'OpenShift', 'Nomad', 'ECS', 'EKS', 'GKE', 'AKS'],
  ['AWS', 'Azure', 'Google Cloud', 'GCP', 'Oracle Cloud'],
  ['PostgreSQL', 'MySQL', 'MariaDB', 'SQL Server', 'Oracle Database', 'SQLite', 'Aurora'],
  ['MongoDB', 'DynamoDB', 'Cassandra', 'CouchDB', 'Firestore', 'Cosmos DB'],
  ['Kafka', 'RabbitMQ', 'Pulsar', 'Kinesis', 'SQS', 'ActiveMQ', 'NATS'],
  ['React', 'Vue', 'Angular', 'Svelte'],
  ['Java', 'Kotlin', 'C#', 'Scala'],
  ['Go', 'Rust', 'C++'],
  ['Python', 'R', 'MATLAB', 'Julia', 'SAS', 'SPSS', 'Stata'],
  ['Django', 'Flask', 'FastAPI', 'Rails', 'Laravel', 'Spring', 'Express'],
  ['Spark', 'Flink', 'Hadoop', 'Beam', 'Databricks'],
  ['Snowflake', 'BigQuery', 'Redshift', 'Synapse', 'Databricks'],
  ['Airflow', 'Dagster', 'Prefect', 'Luigi'],
  ['PyTorch', 'TensorFlow', 'Keras', 'JAX'],
  ['XGBoost', 'LightGBM', 'CatBoost', 'scikit-learn'],
  ['Jenkins', 'GitHub Actions', 'GitLab CI', 'CircleCI', 'Azure DevOps', 'TeamCity'],
  ['Terraform', 'CloudFormation', 'Pulumi', 'Ansible', 'Puppet'],
  ['Selenium', 'Cypress', 'Playwright', 'Appium', 'Puppeteer'],
  ['Grafana', 'Datadog', 'Prometheus', 'New Relic', 'Splunk', 'Kibana'],
  ['Tableau', 'Power BI', 'Looker', 'Qlik', 'Metabase'],
  ['Excel', 'Google Sheets'],
  ['Salesforce', 'HubSpot', 'Zoho CRM', 'Pipedrive', 'Microsoft Dynamics', 'SugarCRM'],
  ['SAP', 'Oracle', 'NetSuite', 'Microsoft Dynamics', 'Workday', 'Odoo'],
  ['QuickBooks', 'Xero', 'Sage', 'Tally', 'FreshBooks', 'DATEV', 'MYOB'],
  ['IFRS', 'US GAAP', 'UK GAAP', 'HGB', 'Ind AS'],
  ['Photoshop', 'Illustrator', 'InDesign', 'Affinity', 'Canva'],
  ['Figma', 'Sketch', 'Adobe XD'],
  ['Premiere', 'Final Cut', 'DaVinci Resolve', 'After Effects'],
  ['AutoCAD', 'SolidWorks', 'Revit', 'CATIA', 'Inventor', 'Fusion 360', 'SketchUp'],
  ['Jira', 'Asana', 'Trello', 'ClickUp', 'Linear', 'MS Project'],
  ['Scrum', 'Kanban', 'SAFe', 'PRINCE2'],
  ['Lean', 'Six Sigma', 'Kaizen'],
  ['Epic', 'Cerner', 'Meditech', 'Allscripts', 'SystmOne'],
  ['Zendesk', 'Freshdesk', 'Intercom', 'ServiceNow'],
  ['Shopify', 'WooCommerce', 'Magento', 'BigCommerce'],
  ['Google Ads', 'Meta Ads', 'Facebook Ads', 'LinkedIn Ads', 'TikTok Ads'],
  ['Google Analytics', 'Adobe Analytics', 'Mixpanel', 'Amplitude'],
  ['WordPress', 'Drupal', 'Webflow', 'Wix', 'Squarespace'],
  ['Moodle', 'Canvas', 'Blackboard', 'Google Classroom'],
  ['Mews', 'Cloudbeds', 'Protel', 'Fidelio'],
  ['Siemens', 'Allen-Bradley', 'Schneider', 'Omron'],
  ['iOS', 'Android', 'Flutter', 'React Native'],
  ['REST', 'GraphQL', 'gRPC', 'SOAP'],
];

/** Names that are everyday words too: "linear models" is no Linear. */
const ALSO_WORDS = new Set(
  (
    'Go React Angular Flask Rails Spring Express Spark Beam Synapse Prefect Nomad Aurora Julia Puppet Excel Oracle ' +
    'Sage Tally Affinity Illustrator Sketch Premiere Inventor Linear SAFe Lean Epic Intercom Amplitude Canvas REST SOAP'
  ).split(' '),
);
const NOT_USED = /\b(never|not|no|without|learning|learn|interested|basics?|want to)\b/i;
/** Whether the resume says that they work with it, not that they never did or would like to. */
const worksWith = (resume: string, name: string): boolean =>
  resume.split(/\n|(?<=[.!?;])\s+/).some((line) => {
    if (!hasWord(line, name) || NOT_USED.test(line)) return false;
    if (!ALSO_WORDS.has(name)) return true;
    // Spelt as the name is, and standing where a name stands: in a list, or after "in" or "with".
    return new RegExp(
      `(?:^|[,;:|/•(]|\\b(?:in|with|using|on|and|or))\\s*${name}(?=\\s*(?:$|[,;:|/.)]|(?:and|or|for|to)\\b))`,
    ).test(line);
  });

/**
 * A true line to open with when they ask about something the resume does not have but has a close
 * relative of: it names the relative, which is in the resume, and leaves the rest to the user. "" when
 * there is none.
 */
export function nearestLine(turn: string, resume: string): string {
  for (const group of ALIKE) {
    const asked = group.find((name) => hasWord(turn, name));
    if (!asked) continue;
    const known = group.filter((name) => name !== asked && worksWith(resume, name)).slice(0, 2);
    if (known.length > 0)
      return (
        `• I have worked with ${known.join(' and ')}, which ${known.length > 1 ? 'do' : 'does'} a similar job; ` +
        `with ${asked} itself, [say how far you have used it].\n`
      );
  }
  return '';
}

/** Whether a question is about experience that the resume does not show. */
export const unprovenExperience = (turn: string, about: FromResume, memory: string): boolean =>
  !about.all && about.lines.length === 0 && asksExperience(turn, memory);

// --- Misheard names -----------------------------------------------------------------------

/** Names and tools: capitals inside or after another word, and words with a digit, + or #. */
function termsIn(text: string): string[] {
  const inside = text.match(/\b[a-z]*[A-Z][a-z]*[A-Z]\w*\b|\b[A-Za-z]\w*[+#]+/g) ?? [];
  const named = [...text.matchAll(/(?<=[a-z,(/] )[A-Z][a-z]{3,}(?: [A-Z][a-z]{2,})?\b/g)].map(
    (match) => match[0],
  );
  return [...new Set([...inside, ...named])];
}

/** How a word sounds, roughly: spelling, vowels and spaces are what speech recognition gets wrong. */
const soundOf = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/[cq]/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 's')
    .replace(/[aeiouhwy]/g, '')
    .replace(/(.)\1+/g, '$1');
const lettersOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '');

export interface Misheard {
  heard: string;
  means: string;
}

/**
 * Words of the question that sound like a name the user gave, but are written differently:
 * "coober netties" for Kubernetes. It is worked out here, on the user's computer; only what matched is
 * mentioned to the model, which decides whether it fits.
 */
export function misheardIn(turn: string, profile: Profile, words: string[] = []): Misheard[] {
  const terms = [
    ...words,
    profile.company,
    ...termsIn(`${profile.role}\n${profile.advert ?? ''}\n${profile.resume}`),
  ];
  const spoken = turn.match(/[\p{L}\p{N}+#'.-]+/gu) ?? [];
  const found: Misheard[] = [];
  for (const term of new Set(terms)) {
    if (hasWord(turn, term)) continue;
    const letters = lettersOf(term);
    const sound = soundOf(term);
    for (let size = 1; size <= 4; size += 1) {
      const at = spoken.findIndex((_, i) => {
        const piece = spoken.slice(i, i + size);
        if (piece.length < size) return false;
        const heard = lettersOf(piece.join(''));
        if (letters.length >= 3 && heard === letters) return true;
        // Three sounds or fewer fit too many ordinary words.
        return sound.length >= 4 && heard.length >= 5 && soundOf(heard) === sound;
      });
      if (at < 0) continue;
      const heard = spoken
        .slice(at, at + size)
        .join(' ')
        .replace(/[.'-]+$/, '');
      if (heard !== term) found.push({ heard, means: term });
      break;
    }
    if (found.length >= 4) break;
  }
  return found;
}

/** The question with what was misheard put right, for deciding what it is about. */
export const putRight = (turn: string, misheard: Misheard[]): string =>
  misheard.reduce((text, { heard, means }) => text.replace(heard, means), turn);

export const misheardNote = (misheard: Misheard[]): string =>
  misheard.length === 0
    ? ''
    : `PROBABLY MISHEARD: ${misheard.map(({ heard, means }) => `"${heard}" may be ${means}`).join('; ')}.`;
