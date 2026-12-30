import { lastSentence, opensLikeRequest } from '../turn/turn-detector';
import { kindOf, SAYING, type KindContext, type QuestionKind } from './shapes';

/**
 * "Did they ask for anything?" In a real conversation most of what the other side says is no
 * question: they describe the team, think aloud, talk to each other. The reply to each of those used
 * to push the answer the user was still reading off the screen. Now it stands beside that answer.
 *
 * Taking a question for a remark is the expensive mistake, so this never guesses. A turn is a remark
 * only when BOTH hold:
 *   - nothing in it may be asking: no question mark, no question word or verb in front, no request,
 *     no bare topic, no doubt about the last answer, no made-up case, nothing about the user;
 *   - it ends on a whole sentence that tells something: who or what, and what it does.
 * And what they say right after a question can belong to it (turnKind). One sign to the contrary and it
 * is answered as ever. Even a mistake loses nothing: the reply is always written and always shown, and
 * takes the screen when it turns out to be a real answer.
 */

/** What may stand before the first word that counts: "Okay, so, um, what...". */
const LEAD =
  '(?:(?:and|or|but|so|then|now|because|well|okay|ok|alright|all right|right|yeah|yep|yes|no|sure|great|good|nice|' +
  'perfect|cool|exactly|interesting|also|like|anyway|actually|basically|obviously|naturally|honestly|again|plus|see|' +
  'look|listen|i mean|you know|as i said|of course|in fact|at least|for sure|thanks|thank you|bye|bye.bye|' +
  'hm+|mm+|mhm+|um+|uh+|er+|ah|oh)[,\\s]+)*';
/** A sentence begins. */
const OPENS = `(?:^|[.!;:\\u2026]\\s*)${LEAD}`;
/** A question can also begin inside one: "..., is it", "... so do we". */
const CLAUSE = `(?:^|[.,!;:\\u2026]\\s*|\\s[-\\u2013\\u2014]\\s|\\b(?:and|or|but|so|then|now|because|well|okay|ok|right|yeah|just|maybe)\\s)${LEAD}`;

const AUXILIARY =
  "(?:(?:do|does|did|can|could|would|will|shall|should|have|has|had|are|is|was|were|am|may|might|must)(?:n't)?|can't|won't|shan't)";
const SUBJECT =
  '(?:i|we|you|they|he|she|it|there|this|that|these|those|the|a|an|my|our|your|his|her|their|its|one|any\\w*|some\\w*|every\\w*|people)';
/** Up to two words of what is asked about: "how many people are". */
const THING = `(?: (?!${SUBJECT}\\b)[\\w'-]+){0,2}`;

/** Verbs that ask the user to do something. */
const REQUEST =
  '(?:tell|explain|describe|walk|elaborate|introduce|summari[sz]e|clarify|define|compare|contrast|differentiate|' +
  'distinguish|calculate|compute|derive|prove|solve|implement|write|name|list|give|show|share|pick|choose|convince|' +
  'persuade|pitch|design|draw|sketch|estimate|guess|find|outline|justify|recommend|suggest|propose|rate|rank|discuss|' +
  'talk|sell|demonstrate|count|reverse|sort)';
/** After these the same word asks for nothing: "we design", "to explain", "my name", "the list". */
const NO_REQUEST =
  '(?<!(?:\\b(?:to|we|they|i|he|she|it|can|cannot|will|would|could|should|must|may|might|not|all|both|never|always|usually|mostly|often|only|' +
  'that|who|which|the|a|an|my|our|his|her|their|its|this|these|those|each|every|no|of|in|for|by|from|on|new|good|own|' +
  "interest|exchange)|n't|'ll|'d) )";

const PERSON =
  '(?:customer|client|caller|guest|patient|passenger|shopper|resident|student|pupil|child|kid|parent|colleague|co.?worker|' +
  'team.?mate|team member|employee|manager|boss|user|visitor|tenant|driver|candidate|supplier|vendor|investor|person|man|woman|friend)';
const COUNT = '(?:two|three|four|five|six|seven|eight|nine|ten|twelve|hundred)';

/** Any of these and something may be asked. */
const ASKS = [
  '\\?',

  // --- Questions, with or without their mark ---
  // "Is there...", "so can we...", "do you...", "isn't it", "or not".
  `${CLAUSE}${AUXILIARY} ${SUBJECT}\\b`,
  "\\b(?:do|did|can|could|would|will|shall|should|have|had|are|were)(?:n't)? you\\b|\\b(?:can't|won't) you\\b",
  "n't (?:it|that|you|they|we|he|she|there)\\b|, (?:right|correct|huh|eh|or no)[.!\\s]*$|\\bor not\\b",
  // "What is...", "how many people are", "what's", "how to".
  `\\b(?:what|why|how|when|where|whose|whom)(?:'(?:s|re|d|ll|ve)\\b|${THING} (?:${AUXILIARY}|to)\\b)`,
  `${CLAUSE}who(?:'s|${THING} ${AUXILIARY})\\b`,
  // "Why you left", "how you'd do it", "what they expect from you", "when you left".
  "(?<!\\b(?:that's|this is|that is|which is) )\\b(?:what|why|how|which|who|whom|whose|where)\\b[^.!;]{0,40}?\\byou(?:rs?|rself)?\\b",
  "\\bwhen you(?:'d| had| were| did| left| went| began| started| joined| \\w+ed)\\b",
  // "How it works.", "why it fails.", but not "what we do is..." or "which means...".
  `${OPENS}(?:why|how|who|whose|whom)\\b`,
  `${OPENS}what\\b(?! (?:we|i|they|he|she|it)\\b[^.!;]*\\b(?:is|was)\\b)`,
  `${OPENS}which\\b(?! (?:means?|meant|gives?|makes?|allows?|leads?|brings?|includes?)\\b)`,
  '\\b(?:what|how) (?:if|about|come|so|else|then)\\b|\\bwhy not\\b',

  // --- Requests ---
  `${NO_REQUEST}\\b${REQUEST}\\b(?! (?:is|are|was|were|has|have|will)\\b)`,
  "\\byou(?:'ll|'d| (?:can|could|may|might|should|will|would|want to|need to|have to|get to))(?: (?:also|just|now|maybe|please|then|first|quickly))* " +
    `(?:${REQUEST}|start|begin|go (?:first|ahead|on)|speak|say|take|ask|continue|proceed|type|code|answer|assume|think|try|mention|be)\\b`,
  '\\b(?:want(?:ed)?|like|love|need(?:ed)?|expect(?:ed|ing)?|invite|prefer|ask(?:ed|ing)?|help|get|have|having|let|see|hear|hearing|seeing) (?:from )?you\\b',
  "\\b(?:i|we)(?:'d| would|'ll| will)? (?:\\w+ )?(?:like|love|want|wanted|need|hope|hoping|wish|keen|curious|interested|eager)(?: to)?(?: (?:just|quickly|first|also|really|now|briefly))* " +
    '(?:hear|know|see|understand|learn|ask|discuss|talk|go (?:through|over|into|back|deeper)|start|begin|dig|focus|explore|cover|move on|find out|check (?:if|whether|how))\\b',
  '\\b(?:wonder(?:ing)?|curious|interested in|please|go ahead|over to you|feel free|(?:my|your|his|her) turn|the floor|thoughts?|opinion|once (?:more|again))\\b',
  "\\blet(?:'s| us) (?!(?:face it|be honest|see|hope)\\b|say ?,)(?<!of let's )|\\blet me (?:ask|re\\w+)\\b|\\bsay (?:you|we|that|there|i)\\b|\\bhelp (?:me|us)\\b",
  '\\bask (?:about|if|whether|for your|how|what|why|which|where|when)\\b',
  "\\b(?:would|it'd|it'll|will|that'd) be (?:good|great|nice|helpful|interesting|useful|lovely|perfect|awesome) (?:if|to)\\b",

  // --- Topics ---
  '\\b(?:questions?|topics?|puzzle|riddle|brain.?teaser|exercise|quiz|role.?play|follow.?up|true or false)\\b',
  '\\b(?:is|are|was|sounds|works) (?:fine|okay|ok|enough|good enough|all right|alright)[.!]*$',
  '\\b(?:next|last|another|final|first|second|third|fun|quick|easy|hard|tricky|tough|simple|different|other|harder|easier|this|that) (?:one|problem|challenge|task|case|round|area|section)\\b',
  "\\bhere(?:'s| is| comes) (?:a|an|one|another|the|some|my|two|three)\\b",
  `${OPENS}(?:next|moving|move|turning|coming (?:to|back)|back to|going (?:back|into|to)|onto|on to|as for|regarding|concerning|speaking of|switch\\w*|last(?:ly)?|finally|first(?:ly)?|second(?:ly)?|third(?:ly)?|any)\\b`,
  '\\b(?:such as|for example|for instance|in other words|difference|versus|vs|pros and cons|trade.?offs?|meaning of|any (?:other|more|idea|example|experience|particular|specific|further|chance|reason|comments?|concerns?))\\b',

  // --- About the user: theirs, or something they are, have, did or would do ---
  '\\byour(?:s|self)?\\b',
  "\\byou(?:'re| are|'ve| have(?! (?:to|enough)\\b)| had| were| did| do(?! (?:not|need|have)\\b))\\b",
  '\\byou (?!(?:need|speed|feed|proceed)\\b)\\w+ed\\b',
  '\\byou (?:left|went|built|wrote|said|led|ran|made|took|chose|got|began|quit|spent|saw|told|taught|sold|grew|found|felt|knew|thought|won|met|kept|gave|came|became|dealt|brought|held|drove|spoke|work|live|speak|study|code|come|seem|look|sound|mean|agree|remember|prefer|like|love|enjoy|think|believe|feel)\\b',
  '\\byou know (?!(?:that|the|we|i|it|he|she|they|this|what|how|because|like|when|if|is|are|so|and|there)\\b)\\w',
  '\\byou(?: \\w+){0,3} (?:willing|comfortable|happy|able|open|okay|fine|ready|prepared|free|available|interested|familiar|experienced|sure)\\b',
  // "One thing you would change", "the steps you take".
  "(?<!(?:^|[.,!;:\\u2026]) ?)(?<!\\b(?:and|but|or|so|then|if|when|that|because|as|like|think|know|say|mean|sure|unless|until|once|while|otherwise|now|maybe|yeah|no|yes|right|okay|well|you|for|to|with|tell|give|gives|told|show|allows?) )\\byou(?:'d| would| could| can| might| want| need| like| use| take| do| see| feel)\\b",
  '\\b(?:offer|salary|compensation|notice period|(?:start|joining) date|available|availability|schedule|reschedule|slot|relocat\\w*|works? for (?:me|us|you)|night shifts?|references|minutes left|time left|(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow)\\b',

  // --- Doubt about what was said, which wants an answer ---
  "^but\\b|\\b(?:i|we) (?:don't|do not|wouldn't|would not|would|can't|cannot) (?:think|agree|believe|see|buy|challenge|question)\\b|\\b(?:we|one|it) (?:could|might)\\b",
  '\\b(?:wrong|incorrect|mistaken?s?|flaw\\w*|edge cases?|corner cases?|disagree|convinced|confus\\w+|unclear|vague|surpris\\w+|doubt\\w*|bugs?|not (?:quite |really |entirely |exactly |so )*(?:right|correct|true|sure|clear|enough|what i))\\b',
  "\\b(?:won't|wouldn't|doesn't|does not|will not|would not|can't) (?:scale|work|hold|answer|follow|make sense|sound|look|seem|help|compile|pass|run)\\b",
  '\\b(?:problem|issue|trouble|concern|error)s? (?:with|in|there|here)\\b|\\b(?:faster|better|simpler|cleaner|cheaper|another|different|easier) (?:way|solution|approach|answer|option)\\b',
  "\\bthat(?:'s| is| was| seems| sounds| looks)(?: \\w+){0,2} (?:slow|expensive|long|short|vague|complicated|complex|hard|risky|dangerous|strange|odd|weird|bad|unusual|high|low|unlikely)\\b",
  '\\btoo (?:slow|vague|general|generic|high.level|complex|complicated|long|short|expensive|much)\\b|\\bmore (?:specific|precise|detail\\w*|concrete|depth|about)\\b',
  "\\b(?:don't|do not|didn't|did not|can't|cannot|couldn't) (?:quite |really |fully )*(?:follow|understand|get|catch|hear|see)\\b|\\b(?:hard|difficult) to (?:follow|understand|hear|believe)\\b",
  "\\bi(?:'ve)? (?:heard|read)\\b|\\b(?:they|people|some|many|most|developers|engineers|teams|companies) (?:say|think|believe|claim|argue|prefer)\\b|\\bit(?:'s| is) said\\b",

  // --- A case, told as if it were happening ---
  '\\b(?:imagine|suppose|supposing|assum(?:e|ing)|pretend|picture this|hypothetical\\w*|scenario|given (?:that|a|an|the|two|n))\\b',
  `${OPENS}(?:a|an|one|another|some|several|the|your|${COUNT}) (?:[\\w-]+ ){0,2}${PERSON}s?\\b`,
  `\\b(?:a|an|one|another) (?:[\\w-]+ ){0,2}${PERSON} (?:who|that|with|in|from|whose)\\b|\\bi(?:'m| am) (?:a|an|the|your) (?:[\\w-]+ ){0,3}${PERSON}\\b`,
  `${OPENS}our (?:[\\w-]+ )?(?:clients?|competitors?|users?|customers?|sales|revenues?|profits?|churn|conversion|margins?|costs?|website|system|site)\\b`,
  '\\bmy (?:order|account|bill|package|parcel|flight|room|card|internet|food|refund|payment|delivery|booking)\\b',
  '(?:^|[.!;]\\s*)(?:[\\w]+,? ){0,2}now,? (?:the|it|we|there|with|only|every|each|all|no|if|two|one)\\b',
  '\\b(?:is|are|goes|keeps?) (?:suddenly |now |completely |all |still |very |really |so |quite |extremely )*(?:down|failing|crashing|slow|broken|stuck|leaking|on fire|offline)\\b|\\b(?:stops|fails|crashes|breaks|freezes|hangs|leaks|times out)\\b',
  "(?:\\b(?:does|do|is|are|will|has|have) not|n't|\\bno longer|\\bcannot) (?:reconcile|balance|match|work\\w*|start\\w*|respond\\w*|load\\w*|open\\w*|connect\\w*|arriv\\w*|add up|turn on|print\\w*|fit|sorted)\\b",
  "\\bwe(?:'ve got| have| got| get| are given|'re given) (?:a|an|the|two|three|some|n) (?:[\\w-]+ ){0,2}(?:table|queue|list|array|graph|tree|grid|matrix|file|stream|service|server|cluster|database|api|endpoint|system|machine|website|app|application|data ?set)s?\\b",
  '\\b(?:input|output|function|array|string|integers?|substring|palindrome|linked list|binary|robot|grid)s?\\b',
  "\\bwe(?:'d like| would like| want) to (?:build|design|create|develop|launch|store|support|migrate|replace|reduce|increase|improve|grow|enter)\\b|\\bwe(?:'re| are) (?:building|designing|creating|launching)\\b",
  `\\b(?:\\d+|${COUNT}) (?:\\w+ )?(?:prisoners?|pirates?|doors?|light ?bulbs?|switches|balls?|coins?|eggs?|dice|marbles?|socks?|jugs?|ropes?|horses?|cards?)\\b`,
  // Two figures are the start of a sum; a year is none.
  '(?<![\\d.,])(?!(?:19|20)\\d\\d\\b)\\d[\\d.,]*.*[^\\d.,](?!(?:19|20)\\d\\d\\b)\\d|\\bcosts? \\W?\\d|\\bin total\\b',
  '\\bi say (?:\\w+ )*(?:problem|scenario|situation|task|case|example|story|idea)\\b',
].map((sign) => new RegExp(sign, 'iu'));

/** "Right?" and "you know?" when they went on by themselves: a habit, nobody waited for a reply. */
const WENT_ON = /(^|[.!?,]\s*)(?:right|okay|ok|alright|yeah|you know|you see)\?(?=\s+\S)/gi;

/** A letter of another script: nothing here can judge it. */
const OTHER_SCRIPT = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u;

/** What somebody or something does: without one of these a few words are a topic, not a sentence. */
const DOES =
  "(?:is|are|was|were|am|has|have|had|will|would|can|could|should|may|might|must|does|do|did|isn't|aren't|wasn't|weren't|won't|" +
  "can't|cannot|doesn't|don't|didn't|hasn't|haven't|needs?|gives?|gave|goes|went|runs?|ran|comes?|came|makes?|made|takes?|took|" +
  'gets?|got|works?|worked|looks?|means?|meant|helps?|helped|allows?|uses?|used|wants?|wanted|depends?|belongs?|remains?|' +
  'keeps?|kept|leads?|led|starts?|started|ends?|ended|includes?|covers?|reports?|sits?|seems?|feels?|shows?|showed|happens?|' +
  'happened|moves?|moved|changes?|changed|grows?|grew|costs?|pays?|paid|lives?|handles?|manages?|owns?|builds?|built|' +
  'provides?|requires?|rose|fell|joined?|left|became|becomes?|trades?|traded|sells?|sold|brings?|brought|matche?s?|struggled?)';
/** Words of who or what it is about. A second one makes it only a part: "the biggest challenge we had". */
const ABOUT =
  '(?: (?:of|in|on|for|with|to|from|at|by|and|or|between|about|over|under|behind|near) (?:the|an?|our|my|his|her|their|its|this|that|these|those)\\b' +
  "| (?!(?:that|which|who|where|when|how|why|what|if|i|we|they|he|she|it|the|an?|our|my|his|her|their|its)\\b)[\\w'%,&/-]+)";
/** A sentence that tells something. */
const TELLS = [
  // "We are...", "it's...", "they moved...".
  "^(?:i|we|they|he|she|it)(?:'(?:m|s|re|ve|ll|d)\\b| \\w)",
  `^(?:this|that|these|those|there|here|every\\w*|nobody|nothing|some\\w*|people|most|many|all|both|each|another|no one|none)(?:'(?:s|re|ll|d)\\b|${ABOUT}{0,8}? ${DOES}\\b)`,
  '^(?:everyone|everybody|nobody|no one|someone|somebody) \\w+s\\b',
  // "The role is...", "our clients want...", but not "the way garbage collection works".
  `^(?:the|a|an|our|my|his|her|their|its|\\d[\\d.,%]*)(?! (?:way|reason|time|moment|day|year)\\b)${ABOUT}{1,8}? ${DOES}\\b`,
  // "Python is...", "remote work has...".
  "^(?!(?:if|when|while|once|unless|until|since|although|though|as|after|before|with|without|for|in|on|at|by|from|to|about|not|one|only|just|even|than|whether|say|think|take|check|make|wait|note|given)\\b)[\\w'-]+(?: [\\w'-]+)? (?:is|are|was|were|has|had|will|would|can|could|should|does|did|isn't|aren't|wasn't|won't|can't)\\b",
  // "You can hedge it", "you need to run it": how things are done, not what this person did.
  "^you (?:can|can't|cannot|need|have to|don't|will|won't|would|should|must|get|want|lose|gain)\\b",
  '^what (?:we|i|they|he|she|it)\\b.*\\b(?:is|was)\\b',
  '^which (?:means?|meant|gives?|makes?|allows?|leads?|brings?|includes?)\\b',
].map((form) => new RegExp(form, 'iu'));
/** "If it stops, we fix it": what it tells comes after the comma. */
const CONDITION =
  /^(?:if|when|while|once|as soon as|since|although|though|even though|even if|after|before|until|unless|as|in|at|for|by|on)\b[^,]*,\s*/iu;
const LEADING = new RegExp(`^${LEAD}`, 'iu');
const ONLY_LEAD = new RegExp(`^${LEAD}$`, 'iu');
/** Broken off here, there is no telling what was coming. */
const BROKEN_OFF =
  /\b(?:and|but|or|so|because|if|the|a|an|to|that|with|for|of|like|when|which|while|as|you|in|on|at|is|are|was|how|what|about|any|other|our|my|his|her|their)\W*$/iu;
/** Fewer words than this are too little to judge. */
const LEAST_WORDS = 3;

const tells = (sentence: string): boolean => {
  const bare = sentence.replace(LEADING, '');
  return [bare, bare.replace(CONDITION, '').replace(LEADING, '')].some((words) =>
    TELLS.some((form) => form.test(words)),
  );
};

/** The turn as it is judged: without habits, and without what they only announce. */
const plainly = (turn: string): string =>
  turn
    .trim()
    .replace(/[\u2018\u2019\u02bc`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(WENT_ON, '$1')
    .replace(SAYING, 'I say')
    .trim();
const mayAsk = (said: string): boolean => ASKS.some((sign) => sign.test(said));

/** Whether they ask for certain: a question with its mark, or a plain request at the end. */
export const asksOutright = (turn: string): boolean =>
  /\?["')\]]*$/.test(turn.trim()) || opensLikeRequest(lastSentence(turn));

/** Whether nothing at all is asked in this turn. Sure of itself, or false. */
export function asksNothing(turn: string): boolean {
  const said = plainly(turn);
  if (said.split(' ').length < LEAST_WORDS) return false;
  if (OTHER_SCRIPT.test(said) || BROKEN_OFF.test(said) || mayAsk(said)) return false;
  const sentences = said
    .split(/(?<=[.!;\u2026])\s+/)
    .map((sentence) => sentence.replace(/[\s.!;:,\u2026]+$/, ''))
    // "Okay." and "Yeah, right." say nothing either way.
    .filter((sentence) => sentence && !ONLY_LEAD.test(`${sentence} `));
  return sentences.length > 0 && tells(sentences.at(-1)!);
}

// --- What they said before ---------------------------------------------------------------

export interface TurnContext extends KindContext {
  /** What they have asked so far, the newest last. */
  before?: string[];
  /** Code has been written in this session. */
  coding?: boolean;
}

/** While one of these is worked on, whatever they say belongs to it. */
const WORKED_ON: QuestionKind[] = ['write-code', 'calculate', 'estimate', 'case', 'diagnose'];
/** To these a condition can be added: "It has to handle a million users." */
const TAKES_TERMS: QuestionKind[] = ['approach', 'explain', 'compare', 'opinion', 'other'];
const SETS_TERMS =
  /\d|\b(?:ha(?:s|ve|d) to|must|needs? to|should(?:n't)?|can(?:not|'t)|at (?:most|least)|no more than|less than|up to|only|without|within|never|always|(?:m|b)illions?|thousands?|hundreds?|budget|limit\w*|per (?:second|minute|hour|day|week|month|year|user|person|unit))\b/i;
/** These say nothing about what is being talked about: that is what came before them. */
const GOES_ON: QuestionKind[] = ['remark', 'follow-up', 'challenge', 'repeat'];
const CUT_OFF = /[^.?!\u2026"')\]\s]\s*$/;

/** What a turn without a question belongs to: the part being played, a problem, or nothing. */
function belongsTo(turn: string, { role, before = [], coding }: TurnContext): QuestionKind | null {
  const kinds = before.map((each) =>
    asksNothing(each) ? 'remark' : kindOf(each, { role, earlier: true }),
  );
  const subject = kinds.findLast((kind) => !GOES_ON.includes(kind));
  // "Sell me this pen." "I have three of them at home.": they are playing the customer.
  if (subject === 'role-play') return subject;
  if (subject && WORKED_ON.includes(subject)) return 'added';
  const last = before.at(-1);
  // The question broke off, and goes on here.
  if (last && CUT_OFF.test(last)) return 'added';
  const open = coding || (subject && TAKES_TERMS.includes(subject) && subject === kinds.at(-1));
  return open && SETS_TERMS.test(turn) ? 'added' : null;
}

/** The kind of a turn in its conversation. What asks for nothing by itself can still want an answer. */
export function turnKind(turn: string, context: TurnContext = {}): QuestionKind {
  const kind = kindOf(turn, context);
  const sure = (kind === 'remark' || kind === 'other' || kind === 'explain') && asksNothing(turn);
  if (!sure && kind !== 'remark') return kind;
  const belongs = belongsTo(turn, context);
  if (belongs) return belongs;
  // No word asks, but something may be wanted: "The month end does not reconcile."
  return !sure && mayAsk(plainly(turn)) ? 'other' : 'remark';
}

/** Whether they only told something, so that the answer on screen can stay where it is. */
export const onlyTells = (turn: string, context: TurnContext = {}): boolean =>
  asksNothing(turn) && turnKind(turn, context) === 'remark';
