import { opensLikeRequest } from '../turn/turn-detector';

/**
 * Questions that need more than the general rules.
 *
 * These are handled in code because a rule in the prompt is not reliable enough for them: asked
 * about the user's own life, a model told plainly that it knows nothing still invented years of
 * Kubernetes experience, and a smaller one reported a central-bank decision it could not have seen.
 */

/** Somebody else's: a candidate's salary, a customer's rate. */
const THEIRS = /\b(candidate|applicant|employee|customer|client|patient|staff)s?\b/i;

/** Said word for word, at once, without asking a model: there is nothing to work out. */
const FIXED: Array<{ pattern: RegExp; line: string; unless?: RegExp }> = [
  {
    // A package can also be one of Java's, and "how much do you expect" the start of any forecast.
    pattern:
      /\byour (current |expected |last |desired |base |total )?(salary|compensation|comp|pay|ctc)\b(?! (structure|philosophy|model|plan|policy|for|system))|\byour (current|expected|last|desired|base|total) package\b|\bwhat('s| is) your package\b|\b(salary|compensation|comp|pay) expectations?\b|\bhow much (do|would|did) you (earn|make|get paid)\b|\bhow much (do|would) you (expect|want)( to (earn|make|get|be paid)\b| for this\b| (per|an?) (year|month|week|day|hour)\b|\W*$)|\bwhat (salary|pay|compensation|package|rate) (do|would|are|did) you (expect|want|like|look|hop|hav|need|earn|get|mak|charg)|\bwhat are you expecting\W*$/i,
    unless: THEIRS,
    line: "I'd be happy to discuss that once I understand the role and the full package.",
  },
  {
    pattern:
      /\bare you (married|single|religious)\b|\byour (wife|husband|spouse|girlfriend|boyfriend|birthday|date of birth|home address)\b|\b(what|how)('s| is) your (religion|health)\b|\b(tell (me|us)|ask) about your (religion|health)\b|\b(problems?|issues?) with your health\b|\bhow old are you\b|\bwhat('s| is) your age\b|\bdo you have (any )?(kids|children)\b|\bwho (do|did) you vote\b/i,
    unless: THEIRS,
    line: "I'd rather keep that private, but I'm happy to talk about anything to do with the work.",
  },
  {
    pattern:
      /(?<!\ban? )\bnotice period\b|\b(when|how soon) (can|could) you (join|start)\b|\bjoining date\b/i,
    line: "My notice period is [your notice period], and I'm flexible on the exact start date.",
  },
  {
    // Only the user knows which hours they can work; a model asked this said yes and invented a
    // history of rotating shifts.
    pattern:
      /\b(are|would) you (be )?(comfortable|willing|able|available|ok|okay|happy|open) (with |to |for )?(work\w* |do\w* )?(on |at )?(nights?|night shifts?|weekends?|shifts?|overtime|public holidays|late|early)\b|\bcan you (work|do) (nights?|night shifts?|weekends?|shifts?|overtime)\b/i,
    line: "[Yes / say which hours work for you] - I'm flexible when the team needs cover.",
  },
  {
    pattern:
      /\b(would|could|can|are) you (be )?(willing |open |able |happy )?(to )?(relocate|relocating)\b/i,
    line: "I'm open to discussing it; [say what would work for you].",
  },
  {
    pattern:
      /^\W*(hi|hello|hey|good (morning|afternoon|evening))?[\s,!.]*(so )?how are you( doing| feeling)?( today)?\s*[?.!]*\s*$/i,
    line: "I'm doing well, thank you - how about you?",
  },
  {
    pattern: /\bhow was your (day|week|weekend|trip|journey|flight)\b/i,
    line: 'Good, thank you - how was yours?',
  },
  // Plain facts: a model asked for one of these produced a number.
  {
    // People, not the requests or the faults that a team has.
    pattern:
      /\bhow many (\w+ )?(people|staff|employees|engineers|developers|nurses|teachers|agents|members|colleagues)\b.{0,30}\b(you|your)\b.{0,20}\b(manag\w*|led|lead|team|supervis\w*|hired)\b|\bhow many (direct reports|reports (do|did) you have)\b|\bhow (big|large)\b.{0,30}\b(your\b.{0,20}\bteam|team\b.{0,20}\byou (manag\w*|led|lead|ran|had|have))\b/i,
    line: "I've led [number] people at [company], and [one line on how the team did].",
  },
  {
    // Not "how many years must records be kept", nor "how long have you been living here".
    pattern:
      /\bhow long have you (worked|been (an?|in|with|at|doing|working|teaching|nursing|driving))\b|\bhow many years (of (\w+ ){0,2}experience|have you (worked|been|done|spent|taught))\b/i,
    line: "I've been doing this for [how long], most recently at [company] as [your role].",
  },
  {
    pattern:
      /\bwhere (did|do) you (study|go to (university|college|school))|\bwhat did you study\b|\bwhat('s| is) your (degree|education|university)\b/i,
    line: 'I studied [your degree] at [your university], finishing in [year].',
  },
];

/** Where one request ends and the next begins: after a sentence, or at "and what", "but tell me". */
const NEXT_REQUEST =
  /(?<=[.?!])\s+|,?\s+(?:and|but|so|then)\s+(?=(?:(?:then|also|please|just) )*(?:what|why|how|when|where|which|who|can|could|would|will|do|did|are|is|have|tell|walk|describe|explain|give|introduce)\b)/i;
/** The members of a list: "your current salary, your notice period and your experience". */
const LISTED = /,\s*|\s+(?:and|or)\s+/i;
/** A member that wants something of its own to be said. */
const WANTS_MORE = /\b(your|yourself|about|experience|background|skills?)\b/i;

/** The ready-made lines for one request, or none when any part of it needs a real answer. */
function linesFor(request: string): string[] {
  const hits = FIXED.flatMap(({ pattern, line, unless }) => {
    const hit = unless?.test(request) ? null : pattern.exec(request);
    return hit ? [{ line, from: hit.index, to: hit.index + hit[0].length }] : [];
  });
  let at = 0;
  for (const member of request.split(LISTED)) {
    const from = request.indexOf(member, at);
    at = from + member.length;
    if (WANTS_MORE.test(member) && !hits.some((hit) => hit.from < at && hit.to > from)) return [];
  }
  return hits.map(({ line }) => line);
}

/**
 * The ready-made lines for this turn, or "" when it needs a real answer: "How was your day? Tell me
 * about yourself." must not get a word about the day alone.
 */
export function fixedReply(turn: string, knowsUser = false): string {
  if (turn.length > 200) return '';
  const requests = turn
    .split(NEXT_REQUEST)
    .filter((part) => /\?/.test(part) || opensLikeRequest(part));
  const each = (requests.length > 0 ? requests : [turn]).map(linesFor);
  if (each.some((lines) => lines.length === 0)) return '';
  const lines = [...new Set(each.flat())];
  // A line with a [blank] is a fact about the user: with a profile, the model may know it.
  if (knowsUser && lines.some((line) => line.includes('['))) return '';
  return lines.map((line) => `• ${line}\n`).join('');
}

/** What the user has personally done: only they can say, so the model must not. */
export const EXPERIENCE =
  /\b(have|did) you (ever |actually |personally |already )?(put|build|built|deploy\w*|use|used|work\w*|train\w*|develop\w*|design\w*|manage\w*|lead|led|hire\w*|publish\w*|implement\w*|ship\w*|contribut\w*|write|written|wrote|code|coded|study|studied|graduate\w*)\b|\bdo you (have|know|use|code|program|write)\b.{0,40}\b(experience|python|rust|java|javascript|typescript|go|sql|aws|azure|docker|kubernetes|react|c\+\+|pytorch|tensorflow|language|framework|librar\w+)|\bwhat (do|did) you do (at|in)\b|\byour (own |hands.on |previous |current )?(experience|track record|involvement|contributions?|publications?|role) (with|in|on|of|at)\b|\bhow long have you\b|\bwhere (did|do) you (work|live)\b/i;

/** After some code has been given, "what data structure did you use?" is about that code. */
const ABOUT_THE_CODE =
  /\b(data structures?|complexity|algorithm|this code|that code|the code|your code|your solution|the solution|(this|that|your) approach|function|variable|loop|heap|hash ?map|dictionary|recursion|edge cases?|line \d+|test case)\b/i;

export function asksExperience(turn: string, sessionMemory?: string): boolean {
  if (sessionMemory?.includes('CODING SOLUTION') && ABOUT_THE_CODE.test(turn)) return false;
  // "How would you..." asks about approach even when it contains these words.
  return EXPERIENCE.test(turn) && !/\b(how|what|why) would you\b/i.test(turn);
}

/** Words of a question that say nothing about WHAT is being asked about. */
const ASKING_WORDS = new Set(
  (
    'about actually already also been before could does doing done ever experience from have having ' +
    'into just kind know like long many much personally please production really some tell that ' +
    'their them then there these thing things this those time used using what when where which with ' +
    'work worked working would your yourself years hands live real world role roles past previous current ' +
    'explain describe talk walk give think thing can could light heavy little more most good great'
  ).split(' '),
);

/**
 * Names of three letters or fewer, which the word rule below skips and which experience questions
 * are so often about. Capitals mark most of them (AWS, SQL, R); the rest are listed. "Go" counts
 * only inside a sentence, where it cannot be the verb.
 */
const SHORT_NAMES =
  /(?<![\w+#-])(C\+\+|C#|F#|[A-Z][A-Z0-9]{1,2}|[BCDFGHJ-Z]|K8s|dbt|git|Git|php|ios|vue|Vue|css|npm|aws|sql|gcp|sap|(?<=[a-z,] )Go)(?![\w+#-])/g;
/** Capitals that are not a subject: "CV" is the whole profile, the rest are just talk. */
const NOT_NAMES = new Set(['CV', 'OK', 'HR', 'US', 'UK', 'EU', 'TV', 'PM', 'AM']);

/** Asks for the user's career as a whole, which is exactly what a profile is. */
const WHOLE_STORY =
  /\b(yourself|resume|r\u00e9sum\u00e9|cv|background|career|journey|your (story|profile)\b|your experience\b(?! (with|in|on|of|at|using|around|building|running|working|doing)\b))/i;

/**
 * Whether the user's profile says anything about what this question asks. "Have you used
 * Kubernetes?" with a profile that never mentions it must NOT go to the model with the profile
 * attached: measured, it answered "Yes" and pinned an invented migration on an employer taken
 * from the notes, which is worse than inventing one outright because it sounds documented. Asked for
 * "a disagreement with your manager", it built one out of a project in the notes, whatever the
 * prompt said. So a question the profile does not cover is sent WITHOUT the profile and is answered
 * exactly as if there were none; that also spares every technical question its cost.
 */
export function profileCovers(turn: string, profile: string): boolean {
  const notes = profile.toLowerCase();
  const subjects = subjectWords(turn);
  const shortNames = shortNamesIn(turn);
  // Nothing specific was asked ("what do you do?", "walk me through your CV"): the notes as a
  // whole are the answer.
  if ((subjects.length === 0 && shortNames.length === 0) || WHOLE_STORY.test(turn)) return true;
  if (shortNames.some((name) => hasWord(profile, name))) return true;
  if ([...SAME_THING, ...ONE_OF].some(([asked, has]) => asked.test(turn) && has.test(profile)))
    return true;
  // The first letters are compared, from the start of a word, so "managed" finds "manage" and
  // "teams" finds "team", but "light" does not find "highlight".
  return subjects.some((word) => {
    const stem = word.slice(0, Math.max(4, word.length - 3)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${stem}`).test(notes);
  });
}

/** The words of a question that say what it is about. */
export const subjectWords = (turn: string): string[] =>
  (turn.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) ?? [])
    .map((word) => word.replace(/[.-]+$/, ''))
    .filter((word) => word.length >= 4 && !ASKING_WORDS.has(word));

/** The names of three letters or fewer in it. */
export const shortNamesIn = (turn: string): string[] =>
  [...turn.matchAll(SHORT_NAMES)].map((match) => match[1]!).filter((name) => !NOT_NAMES.has(name));

/** Two names for one thing: said one way in the interview, written the other way in a resume. */
const SAME_THING: Array<[RegExp, RegExp]> = (
  [
    [/\bk8s\b/i, /\bkubernetes\b/i],
    [/\bjs\b/i, /\bjavascript\b/i],
    [/\bts\b/i, /\btypescript\b/i],
    [/\bgcp\b/i, /\bgoogle cloud\b/i],
    [/\baws\b/i, /\bamazon web services\b/i],
    [/\bgolang\b/i, /\bGo\b/],
    [/\bml\b/i, /\bmachine learning\b/i],
    [/\bai\b/i, /\bartificial intelligence\b/i],
    [/\bci\/?cd\b/i, /\bcontinuous (integration|delivery|deployment)\b/i],
  ] as Array<[RegExp, RegExp]>
).flatMap(([one, other]) => [
  [one, other],
  [other, one],
]);
/** "Which databases have you used?" is answered by "PostgreSQL", though the word is not there. */
const ONE_OF: Array<[RegExp, RegExp]> = [
  [
    /\bdatabases?\b/i,
    /\b(postgres\w*|mysql|mariadb|sql server|oracle|sqlite|mongodb|dynamodb|cassandra|redis|firestore)\b/i,
  ],
  [/\bcloud\b/i, /\b(aws|azure|gcp|google cloud|amazon web services)\b/i],
  [
    /\b(programming|coding|scripting) languages?\b|\blanguages? (do|have|did|are) you\b/i,
    /\b(python|java|javascript|typescript|c\+\+|c#|ruby|php|kotlin|swift|rust|scala|matlab)\b|\bGo\b/i,
  ],
  [/\b(containers?|orchestration)\b/i, /\b(docker|kubernetes|openshift|ecs)\b/i],
  [/\b(message queues?|queues?|streaming)\b/i, /\b(kafka|rabbitmq|pulsar|kinesis|sqs)\b/i],
  [/\bversion control\b/i, /\b(git|github|gitlab|bitbucket|svn)\b/i],
  [/\bci\/?cd\b|\bpipelines?\b/i, /\b(jenkins|github actions|gitlab ci|circleci|azure devops)\b/i],
  [/\b(front.?end|web) frameworks?\b/i, /\b(react|vue|angular|svelte|next\.js)\b/i],
  [/\bcrms?\b/i, /\b(salesforce|hubspot|pipedrive|zoho|dynamics|sugarcrm)\b/i],
  [/\berps?\b/i, /\b(sap|netsuite|dynamics|odoo|workday)\b/i],
  [
    /\b(accounting|bookkeeping) (software|systems?|tools?|packages?)\b/i,
    /\b(quickbooks|xero|sage|tally|sap|netsuite|datev|myob)\b/i,
  ],
  [
    /\b(bi|reporting|visuali[sz]ation|dashboard\w*) (tools?|software)?\b/i,
    /\b(tableau|power ?bi|looker|qlik|metabase)\b/i,
  ],
  [/\bspreadsheets?\b/i, /\b(excel|google sheets)\b/i],
  [/\bdesign (tools?|software)\b/i, /\b(figma|sketch|photoshop|illustrator|indesign|canva)\b/i],
  [
    /\b(stud(y|ied)|degree|university|college|education|graduated?|qualifications?|qualified)\b/i,
    /\b(university|college|institute|school|bsc|msc|ba|ma|mba|phd|bachelor\w*|master'?s?|diploma|degree)\b/i,
  ],
  [/\bcad\b/i, /\b(autocad|solidworks|revit|catia|inventor|fusion 360|sketchup)\b/i],
  [/\bagile\b/i, /\b(scrum|kanban|sprints?)\b/i],
  [
    /\b(test|testing) (tools?|automation|frameworks?)\b/i,
    /\b(selenium|cypress|playwright|jest|pytest|junit)\b/i,
  ],
  [
    /\b(foreign|other) languages?\b|\blanguages? do you speak\b/i,
    /\blanguages\b|\b(fluent|native|bilingual)\b/i,
  ],
];

/** A short name has to be there whole: "git" is not in "digital", nor "SQL" in "NoSQL". */
export function hasWord(text: string, name: string): boolean {
  const literal = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // One letter, or a word that is also English ("Go"), must match its capital.
  const flags = name.length === 1 || name === 'Go' ? '' : 'i';
  return new RegExp(`(?<![\\w+#-])${literal}(?![\\w+#-])`, flags).test(text);
}

/** A question about the code already written, which cannot be answered without it. */
const ABOUT_CODE =
  /\b(code|solution|pseudo ?code|complexity|algorithm|approach|function|method|loop|variable|recursi\w+|line \d+|edge cases?|bugs?|optimi[sz]e\w*|refactor\w*|big[- ]o)\b/i;

export function asksAboutCode(turn: string): boolean {
  return ABOUT_CODE.test(turn);
}

/** Shown first for an experience question; the model only adds general expertise under it. */
export const EXPERIENCE_CUE =
  '• [Say what you have really done here: where, for how long, and the result.]\n';

export const EXPERTISE_PROMPT =
  'You are an expert adviser. You are NOT a person with a career and you make no statement about ' +
  "anyone's past. Given a question, write 3 points of general expertise on its SUBJECT. Every line " +
  "starts with '• ' and then exactly one of: 'I would', 'The key is', 'What matters is', 'The main " +
  "risk is'. One speakable sentence each, at most 25 words, plain text. Never answer yes or no, never " +
  'use the past tense, never name an employer.';

const ADVICE_LINE = /^•\s*(I would|I['’]d|The key is|What matters is|The main risk is)\b/i;
const CLAIMS_HISTORY =
  /\b(I|we)(['’]ve| have| had| did| was| were| built| led| used| deployed| worked| ran| developed| designed| managed| achieved| learned| currently)\b|\b(my|our) (role|experience|team|firm|company|previous|current|work|career)\b/i;

/** Forwards only complete lines that are phrased as advice and claim nothing about the user. */
export function adviceOnly(onText: (text: string) => void): {
  push: (text: string) => void;
  end: () => void;
  reset: () => void;
} {
  let buffer = '';
  const line = (raw: string): void => {
    const text = raw.trim();
    if (ADVICE_LINE.test(text) && !CLAIMS_HISTORY.test(text)) onText(text + '\n');
  };
  return {
    push: (text) => {
      buffer += text;
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        line(buffer.slice(0, at));
        buffer = buffer.slice(at + 1);
      }
    },
    end: () => {
      line(buffer);
      buffer = '';
    },
    reset: () => (buffer = ''),
  };
}

/** "Tell me about a time...", "walk me through your resume": a story only the user has. */
const STORY =
  /\b(about yourself|introduce yourself|your (resume|cv|background|career|story|journey))\b|\b(biggest|largest|worst|hardest|toughest|proudest|greatest|best) (loss|mistake|failure|challenge|achievement|accomplishment|success|strength|weakness|decision|project|disagreement|conflict|argument)\b|\b(tell (me|us) about|describe|give (me|us)) (a|an|one|some|your|the|that|any)( [\w-]+){0,2} (time|situation|instance|occasion|case|project|conflict|challenge|problem|mistake|failure|achievement|accomplishment|success)\b|\bhave you ever\b|\ba time (when|you)\b|\bcan you (work|cope|perform|deliver) under pressure\b|\bwhy (are|did|do|would) you (want to )?(leav\w*|join\w*|work here|chang\w*|mov\w*)|\byour (hobbies|interests|strengths?|weakness(es)?|favou?rite (book|film|movie|music|band|song|food|dish|sport|team|place|city|holiday|hobby|subject|teacher|memory|podcast|author))\b|\bwhat do you do (for fun|in your free time)\b/i;

const EXAMPLE =
  /\b(give|share|tell|describe)( me| us)?( about)? (an|one|some|another)( [\w-]+)? examples?\b/i;
/** "...an example of leadership", "...of a time you", "...where you": about the person. */
const OWN_EXAMPLE =
  /\bexamples? (of|when|where|from|about|that shows)\b.*\b(you|your|you've|you'd|time|leadership|team ?work|conflict|disagreement|initiative|failure|success|achievement|accomplishment|mistake|feedback|pressure|stress|challenge|setback|adaptability|flexibility|creativity|deadline|goal|going above)\b/i;
/** The question itself is about a subject, so "give an example" means an example of that. */
const SUBJECT_ASKED =
  /\b(explain|define|difference between|what (is|are|does)|how (does|do|is|are)(?! you))\b/i;

/**
 * "Can you work under pressure? Give an example." wants the user's story; "Give an example of a
 * deadlock." wants a deadlock. Answered as a story, a technical question comes back as blanks.
 */
function asksForOwnExample(turn: string): boolean {
  if (!EXAMPLE.test(turn)) return false;
  if (OWN_EXAMPLE.test(turn)) return true;
  // No "of ..." after it: it belongs to what was asked before.
  return (
    /\bexamples?\s*[.?!]*\s*$/i.test(turn) &&
    !SUBJECT_ASKED.test(turn) &&
    /\b(you|your)\b/i.test(turn)
  );
}

/** What the user has lived through, which only they can tell. */
export function asksOwnStory(turn: string): boolean {
  return STORY.test(turn) || asksForOwnExample(turn);
}
