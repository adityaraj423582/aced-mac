import { asksExperience, asksOwnStory } from './question-kinds';

/**
 * What kind of question it is, and the shape a good answer to it has.
 *
 * An answer to "why did sales fall?" is built differently from one to "what is a mutex?", "are you
 * sure?" or "do you have any questions for us?". The kind is worked out here, in code and at once,
 * and the model is given the one shape that fits as the last thing it reads. The instructions hold
 * the same shapes in short, for a question that is not recognised.
 *
 * Nothing here belongs to one job: the kinds are the same for a nurse, a trader and a teacher.
 */

export type QuestionKind =
  /** "Do you have any questions for us?" */
  | 'ask-them'
  /** "Can you say that again?" */
  | 'repeat'
  /** "Are you sure?" */
  | 'challenge'
  /** "Sell me this pen." */
  | 'role-play'
  /** They will type the answer. */
  | 'write-code'
  /** "Tell me about yourself." */
  | 'introduction'
  /** "Why should we hire you?" */
  | 'closing'
  /** "If you were an animal..." */
  | 'playful'
  /** A calculation, a probability, a puzzle: worked out, not remembered. */
  | 'calculate'
  /** "How many petrol stations are there in London?" */
  | 'estimate'
  | 'compare'
  /** Something has gone wrong. */
  | 'diagnose'
  /** Sales fall, a market to enter, a price to set. */
  | 'case'
  /** "Why?", "such as?": it names no subject of its own. */
  | 'follow-up'
  /** The user's own life, work or plans. */
  | 'personal'
  | 'opinion'
  /** How the user would do something. */
  | 'approach'
  /** What something is or how it works. */
  | 'explain'
  /** "It has to handle a million users.": it adds to the last question. */
  | 'added'
  /** It asks for nothing. */
  | 'remark'
  | 'other';

const ASK_THEM =
  /\b(do|did|have) you (guys )?(have |got )?(any |some )?(other |more |further |final )?questions?\b(?! (paper|bank))|\b(any|what|your) (other |more |further |final )?questions? (do you have |have you got )?(for|of) (me|us|the team)\b|\bwhat (would|do) you (like|want) to (ask|know)( (me|us)| about (us|the (team|role|company|job)))|\banything (else )?(that )?you('d| would)? (like|want|wish) to (ask|know)\b|^\W*((so|ok|okay|alright|right|and|well)[\s,]+)*any (other |more |further )?questions\W*$/i;

const REPEAT =
  /\b(say|repeat|explain|go over) (that|it|this)( \w+){0,2} (again|once more|one more time|more slowly)\b|\b(can|could|would|will) you (please |just )?(repeat|rephrase|reword|restate|say that again)\b|\bcome again\b|\bI (didn't|did not|couldn't|could not) (quite |really )?(catch|get|hear|follow|understand) (that|it|you|what you)\b|\bwhat did you (just )?say\b|\b(sorry|pardon)[\s,]*(what( was that)?|me)?\W*$/i;

/** Asked of an answer that has just been given. */
const CHALLENGE =
  /\bare you (really |quite |absolutely |completely |100% )?(sure|certain)\b(?! (you|we|I)\b)|\bis (that|this) (really |actually |even )?(right|correct|true|accurate)\b|\b(that|this|it) (does not|doesn't|isn't|is not) (sound |look |seem )?(quite |really )?(right|correct|true|accurate)\b|\bthat('s| is) (wrong|incorrect|not (quite |really )?(right|correct|true))\b|\bI('m| am) not (so |quite |really |entirely )?(sure|convinced)( (that's|that is|it's|it is|about (that|this|it)|by (that|this))\b|\W*$)|\b(I|we) (disagree|don't agree|do not agree)\b|\bI (don't|do not) think (that's|that is|so)\b|\b(double.?check|check (that|your (answer|maths?|numbers|work))|think again|think about (that|it) again|rethink (that|it)|reconsider)\b|\bwant to change your (answer|mind)\b/i;

const ROLE_PLAY =
  /\bsell (me|us|this|that|it)\b|\brole.?play\b|\b(pretend|imagine|let's say|suppose) (that )?(I'm|I am|we're|we are) (a|an|the|your|one of your) (\w+[ -]){0,3}(customer|client|buyer|guest|patient|student|pupil|parent|investor|prospect|user|passenger|tenant|employee)\b|\b(pitch|convince|persuade) (me|us)\b|\bpitch (your|this|it)\b/i;

/** The job has to do with programming, so "class" and "program" may mean code. */
const TECHNICAL =
  /\b(software|developer|programmer|data|devops|sre|platform|cloud|back.?end|front.?end|full.?stack|web|mobile|ios|android|machine learning|ml|ai|quant\w*|cyber\w*|security engineer|sysadmin|systems?|database|dba|qa|sdet|test(er| engineer)|computer|technical|tech|it (support|specialist|manager)|(?<!\b(civil|site|structural|mechanical|electrical|chemical|hse|safety|mining|marine|hvac|construction|production|maintenance|geotechnical|highway|planning|process|industrial|sales) )engineer)\b/i;
/** Only code can be meant. */
const CODE_THING =
  '(sql|(javascript|python|java|c\\+\\+|typescript|bash|shell|excel) (code|function|script|query|formula)|quer(y|ies)|regex|regular expression|code|pseudo.?code|snippet|unit tests?|for loop|while loop)';
const WRITES_CODE = new RegExp(
  `\\b(write|code|implement|show|give|type)\\b.{0,60}\\b${CODE_THING}\\b|\\b(sql|query|regex) (for|to|that)\\b|\\b(write|code|implement)\\b.{0,40}\\b(function|algorithm|recursion|linked list|binary (search|tree)|hash ?map|sort)\\b`,
  'i',
);
/** Code in a programming job; a lesson, a course or a call script in any other. */
const WRITES_CODE_THERE =
  /\b(write|code|implement)\b.{0,40}\b(script|class|program|method|component|loop|api|endpoint|solution|parser|cache|queue|stack)\b/i;
/** A coding problem read out: "Given an array of integers, find two numbers that...". */
const SPOKEN_PROBLEM =
  /\bgiven (a|an|two|the|n|some)\b.{0,60}\b(array|list|string|integers?|numbers|linked list|tree|graph|matrix|grid|intervals?|sequence|stream|table)s?\b.{0,200}\b(find|return|determine|check|count|compute|print|reverse|sort|merge|remove|write|how)\b/i;
/** "Code" in talk about code, a rule book or a dress code. */
const NOT_CODE =
  /\bcode (of (conduct|ethics|practice)|review)s?\b|\bdress code\b|\bbuilding codes?\b|\bmethod statements?\b/i;
/** In most jobs a "query" is a customer's and a "code" a tax code, unless it is to be written. */
const MAY_BE_CODE = /\b(show|give|type)\b.{0,60}\b(quer(y|ies)|code)\b/i;
const IS_CODE =
  /\b(write|implement|code (for|that|in)|sql|databases?|tables?|javascript|python|java|c\+\+|typescript|bash|shell|regex|snippet|pseudo.?code|unit tests?)\b/i;

const INTRODUCTION =
  /\b(tell (me|us) (a (little|bit|little bit|little more) )?(more )?about (yourself|you)\b(?! \w+)|introduce yourself|(walk|take|talk|run|guide) (me|us) through your (resume|r[eé]sum[eé]|cv|background|career|experience|journey|profile|story|history)|who (are|is) you\b|(about|describe) your (career|professional|work)? ?(background|journey|history|story)\b)/i;

const CLOSING =
  /\bwhy should (we|i|they) (hire|choose|pick|take|select|consider) you\b|\bwhat (makes|sets) you (apart|(the |a )?(right|best|good|great|strong|ideal|perfect|different|unique|special|suitable|stand out))\b|\bwhy (are )?you (are )?(the )?(right|best) (person|candidate|fit|choice)\b|\bwhat (can|would|will|do) you bring\b|\b(is there )?anything (else )?(you('d| would)? (like|want) to )?(add|tell (me|us)|mention|share)\b|\bwhat (are|is) your (greatest |biggest |main |key |top )?strengths?\b/i;

const PLAYFUL =
  /\bif you (were|could be|had to be|could have) (a|an|any|one)\b.{0,40}\b(animal|superhero|super.?power|colou?r|tree|fruit|car|tool|brand|song|book|movie|film|character|vegetable|drink|food|day)\b|\bsuper.?power\b|\bdinner with (any\w*|three|one|someone)\b|\bdesert(ed)? island\b|\b(win|won) the lottery\b|\btime machine\b|\b(tell|know|give) (me|us|any) (a |some )?(joke|fun fact|something (funny|interesting))|\bfun fact\b|\bsurprise (me|us)\b/i;

const NUMBER =
  /\b\d[\d,.]*(?:st|nd|rd|th|%|k|m|mg|ml|kg|km|cm|x)?\b|\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|million|dozen|half|twice|double|triple)\b/gi;
/** Worked out whatever the numbers are, unless it is the meaning that is asked for. */
const MATHS =
  /\b(probability|odds (of|that|are)|(what('s| is| are)( the)?|calculate the) chances?|expected (value|number|payoff|profit|winnings|time)|how many (different |distinct |possible |unique )*(ways|combinations|permutations|arrangements|handshakes|outcomes|squares|triangles)|square root|cube root|derivative of|integral of|(integrate|differentiate) (the (function|expression|following)|(sin|cos|tan|log|ln|e|x|y)\b|\d)|factorial|solve for|solve (the|this) (equation|puzzle|riddle)|monty hall)\b/i;
/** The things puzzles are made of count only with a number: a card is also what one pays with. */
const PUZZLE =
  /\b(puzzle|riddle|brain.?teaser|next (number|term|letter) in|comes next|missing (number|term|letter)|logic (question|puzzle|problem)|(fewest|minimum|least) (number of )?(weighings|moves|steps|crossings|trips|cuts|drops))\b|\b(\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|(a )?hundred|(deck|pack|bag|box|drawer|pair|jar|set) of)[ -](\w+[ -]){0,2}(weighings?|light ?bulbs?|switch(es)?|prisoners?|pirates?|ropes?|jugs?|hourglass(es)?|coins?|dice|marbles?|cards?|socks?|eggs?|balls?)\b.{0,250}\b(how|what|which|probability|chance|minimum|fewest)\b/i;
/** Asks for a quantity. */
const QUANTITY =
  /\bhow (much|many|long|far|fast|old|often|big|tall|heavy)\b|\b(calculate|compute|work out|figure out how)\b|\bwhat('s| is| are| was| would| will)( be)?( the| your| my| our| their| its)?( \w+){0,4} (total|average|mean|median|price|cost|profit|margin|rate|speed|distance|ratio|percentage|percent|result|value|answer|number|sum|age|break.?even( point)?|yield|return|interest|balance|dose|dosage|probability|area|volume|weight|angle|perimeter|change|growth|discount|difference)\b|\bwhat('s| is) \d|\bwhen (do|will|would) they (meet|cross|finish)\b/i;
const MEANING =
  /^\W*((so|and|ok|okay|now|well|right)[\s,]+)*((can|could|would) you )?(please )?(what (is|are|does|do)|what's|define|explain|describe|tell me what)\b/i;

const ESTIMATE =
  /\b(estimate|guesstimate|ballpark|take a guess)\b|\bhow (many|much)\b.{0,120}\b((are|is) (there|sold|used|made|consumed|eaten|produced|thrown away)|(would|can|could|will) (you )?fit|fits? (in|into|inside)|in (the (world|us|usa|uk|country|city|state|united (states|kingdom)|whole)|india|china|europe|america|new york|london|mumbai|delhi|paris|tokyo|chicago|your (city|country)|a (city|stadium|school bus|bus|plane|airplane|swimming pool|typical \w+)))\b|\bmarket siz(e|ing)\b|\bsize (of )?(the|this) market\b|\bhow (big|large) is the market\b/i;
/** Counted by someone long ago: a fact, not an estimate. */
const COUNTED =
  /\bhow many (hours|minutes|seconds|days|weeks|months|bytes|bits|grams|cents|inches|feet|metres|meters|players|states|countries|continents|planets|bones|chromosomes|elements|rings|teeth|legs|stars|oceans|types|kinds|layers|people work)\b/i;

const COMPARE =
  /\b(differences?|differentiate|distinguish)( \w+)? between\b|\bdiffers? from\b|\bdifferent from\b|\bcompare\b|\bversus\b|\bvs\b|\b(which|what|who)\b.{0,60}\b(better|best|faster|cheaper|safer|stronger|prefer|choose|recommend|pick)\b.{0,80}\bor\b|\b(is|are) .{2,60} (better|faster|cheaper|safer|worse) than\b|\b(do|would) you (rather|prefer)\b|\bwould you (choose|pick|use|recommend)\b.{0,80}\b(or|over)\b|\bwhen (would|should|do|to) (you |we |I )?(use|choose|pick|prefer)\b.{0,80}\b(over|instead of|rather than|or|versus)\b|\bpros and cons\b|\badvantages?,? (and|or|&) (the )?disadvantages?\b|\btrade.?offs? between\b/i;

const TROUBLE =
  /\b(bugs?|errors?|crash(es|ed|ing)?|outages?|(is|are|goes|went|was|been|gone) down|fail(s|ed|ing|ure|ures)?(?![ -]?over)|broken|breaks? down|(very|too|suddenly|running|getting|become|so|really|is|are) slow(ly|er)?|leak(s|ed|ing)?|(not|isn't|aren't|won't|doesn't|don't|stopped|stops|never) (work|start|respond|load|turn(ing)? on|open|print|connect|arriv|receiv|deliver)\w*|time.?outs?|timing out|spik(e|es|ed|ing)|alarms?|smoke|on fire|a fire|overheat\w*|chest pain|bleeding|unconscious|collaps\w*|seizure|short(ness)? of breath|(can't|cannot|trouble|difficulty) breath\w*|high fever|allerg\w+|choking|injur\w+|accident|spill\w*|contaminat\w+|power cut|hacked|breach(ed)?|stolen|wrong (order|item|amount|medication|dose|result|numbers?|address)|(doesn't|does not|don't|do not) (balance|match|reconcile|add up)|delayed|behind schedule|over budget|out of stock|understaffed|short.?staffed|goes wrong|went wrong|going wrong|symptoms?|presents? with|root cause|emergency|keeps? \w+ing|faults?|faulty|jammed|stuck)\b/i;
/** Nothing has gone wrong yet: they ask how it is kept from happening. */
const PREVENTS =
  /\bhow (would|do|should|will|could|can) (you|we|one|I) (\w+ ){0,2}(prevent|avoid|stop .{2,60} from|(make|be) (\w+ )?(sure|certain)|ensure|guarantee|protect|guard against|minimi[sz]e|(reduce|lower|limit|cut) the (risk|chance|number))\b/i;
/** ...and how the user would deal with it is what they want to hear. */
const DEAL_WITH =
  /\bwhat (would|do|should|will|could|can) (you|we|I)\b|\bhow (would|do|should|will|could|can) (you|we|I)\b|\bwhat('s| is| are| could be| might be| would be) (wrong|causing|happening|going on|the (\w+ )?(cause|problem|reason|first (thing|step)))|\bwhy (is|are|might|could|would)\b|\bwhat (are|were) the (possible |likely |most likely )?(causes|reasons)\b|\bwalk (me|us) through\b|\b(debug|troubleshoot|diagnose)\b/i;

const CASE =
  /\b(profits?|profitability|sales|revenues?|market share|conversions?|conversion rate|churn|retention|sign.?ups?|engagement|traffic|orders|turnover|margins?|costs?|bookings|occupancy|attendance|enrol\w*|donations|downloads|usage|footfall|satisfaction( score)?s?|complaints)\b.{0,60}\b(fall(s|en|ing)?|fell|drop(s|ped|ping)?|declin\w+|decreas\w+|(is|are|has|have|went|gone|going) (been )?(down|up|flat)|ris(e|es|ing)|rose|increas(ed|ing)|doubl(ed|ing)|stagnat\w+|los(t|ing))\b|\b(our|your|the|my) client\b.{0,100}\b(wants?|is (considering|thinking|losing|looking)|should|asks?)\b.{0,100}\b(market|launch|enter|buy|acquire|expand|profit|price|invest|grow|cost|revenue)\w*|(^|[.,;!?]\s+|\b(think|whether|if|so|and|now)\s+)(should (we|they|it|the (company|client|firm|business|bank|hospital|school|store|airline|restaurant)|a (company|startup|bank|client|restaurant))|(we|they) should)\b|\bhow (would|can|could|should|do) (you|we|they) (grow|boost|turn around|monetize|monetise|launch|price|market|promote|attract more|get more|win more|increase (our |the )?(sales|revenue|profits?|conversion|retention|sign.?ups|engagement|market share|footfall|donations)|reduce (our |the )?(churn|costs?|turnover|waste))\b|\bcase (study|interview|question)\b/i;

const FOLLOW_UP =
  /^\W*((and|so|but|ok|okay|right|hmm+|well|interesting|sorry|now|then|also|great|good|sure)[\s,.]+)*((can|could|would) you (please )?)?(?:why\W*$|(?:why not|why (is|was|would) (that|it|this)|why (that|this|those|these)|how so|how come|what else|anything else|such as|for example|for instance|like what|meaning|in what (way|sense)|what about|how about|what then|then what|what next|what happens (then|next)|go on|go deeper|elaborate|expand|be (a (bit|little) )?more (specific|precise|concrete)|tell me more|say more|give (me |us )?(an|another|one more|a concrete) example(?=\W*$)|what do you mean|how (does|would|do|did|can|could) (that|this|it|you do (that|this|it))|which (one|ones|of (them|those|these)|part)|any (other|downsides?|drawbacks?|risks?|examples?|exceptions?)|is there (another|a better|a faster|any other) way|can (it|that|this) be|does (it|that|this)|is (it|that|this)(?! ever\b)|would (it|that|this)|I('d| would) (like|love) to (hear|know) more|(optimi[sz]e|improve|simplify|speed up|shorten|change|modify|extend|refactor|fix|rewrite) (it|this|that|your|the))\b)/i;
/** Asked about a story that was just told: "what was the hardest part?", "what did you learn?". */
const ABOUT_STORY =
  /\bwhat (was|were) (the|your) (\w+ )?(hardest|most \w+|biggest|main|trickiest|toughest|result|results|outcome|impact|role|part|contribution|goal|size|reason|reaction|next step)\b|\bwhat did you (learn|take away|do (then|next|exactly|differently))\b|\b(would|could) you (do|have done) (it |that |anything )?differently\b|\bwhat would you do differently\b|\bhow (long|much time) did (it|that|this) take\b|\bhow (did|was) (it|that|the team|they|he|she|your (boss|manager|team)) (go|end|turn out|work out|react|respond|take it|received)\b|\bwho (else )?(was|were) involved\b|\bhow big was\b|\bwhat happened (then|next|after|in the end)\b|\bwhy did you (do|choose|decide|pick|go with) (that|it|this)\b|\b(which|what)( \w+){1,2} did you (use|choose|pick|take)\b|\bhow did you (do|manage|solve|measure|know|find|fix|handle|approach) (that|it|this)\b/i;
/** "What if it fails?" refers back; "what if a colleague takes credit for your work?" does not. */
const WHAT_IF = /^\W*((and|so|but|ok|okay)[\s,]+)*(what (happens )?if|and if)\b/i;
const REFERS = /\b(it|that|this|they|them|those|these|one)\b/i;
const refersBack = (turn: string, words: number): boolean =>
  WHAT_IF.test(turn)
    ? words <= 5 || REFERS.test(turn)
    : FOLLOW_UP.test(turn) || ABOUT_STORY.test(turn);
/** Longer than this it brings a subject of its own. */
const FOLLOW_UP_WORDS = 10;

const APPROACH =
  /\bhow (would|do|should|will|could|can) (you|we|one|I)\b|\bwhat (would|will|should|could) (you|we|I) \w+|\bwhat do (you|we|I) (do|say|check|try|look (at|for)|need|start|focus|advise|recommend|suggest)\b|\b(what|which)( \w+){1,4} (would|should|do|will) (you|we|I) (ask|check|use|choose|do|look|say|need|take|give|offer|recommend|start|track|measure|wear|put)\b|^\W*((and|so|but|ok|okay|now)[\s,]+)*what if\b|\bwhat('s| is| would be| are)( the| your)?( \w+)? (approach|process|strategy|plan|method|methodology|first step|next step|style|steps|procedure|stages|protocol|best (way|practices?)|right way)\b|\bwhat steps\b|\bwalk (me|us) through (how|what|(the|your|a) (\w+ ){0,3}(steps|process|stages|approach|method|routine|cycle|day|week|workflow))\b|^\W*((can|could|would|please|now|so|ok|okay|let's|you|I|want|to|try)[\s,]+){0,5}(design|architect|plan|outline|propose|draft|sketch|structure|organi[sz]e)\b|\bhow to\b/i;

/** About the person: what they did, have, want or plan. */
const PERSONAL =
  /\bwhy (did you|are you|were you|have you|do you (want|like|love|enjoy|think you))\b|\b(was|were|is|are|'s) your (?!(approach|process|strategy|plan|method\w*|first step|next step|style|steps|procedure|view|opinion|thoughts?|take|position|stance)\b)|\b(what|how|where|when|who|which)( \w+){0,3} (did|have|had|were) you\b|^\W*((and|so|ok|okay|now|well)[\s,]+)*what do you do\W*$|\bwhat do you do (for (fun|a living|work)|at work|(at|on) (the )?weekends?|in your (free|spare) time|outside (of )?work|every day|now|currently|at the moment)\b|\bwhat would your (\w+ )?(manager|boss|colleagues?|team|friends?|references?) (say|tell)\b|^\W*((and|so|ok|okay|now|well)[\s,]+)*(do|did|have|are|were|can|could|will) you (ever |currently |already |still |also )?(speak|have|own|hold|live|travel|drive|relocate|start|join|interviewing|applying|applied|comfortable|willing|available|free|able|a (morning|team|night|people)|married|read|watch|play|enjoy|like|open to|based|happy|looking)\b|\btell (me|us) (more |a (bit|little)( more)? )?about (your|(a|an|the|some|any|one)\b.{0,60}\b(you|your|you've|you're))\b|\bproud(est)?\b|\bhow many years (of (\w+ ){0,2}experience|(have|did) you|do you have(?! to))\b|\bhow long have you\b|\byears of experience\b|\brate yourself\b|\bsee yourself\b|\bwhat (motivates|drives|inspires|excites) you\b/i;

const OPINION =
  /\bwhat (do|did|would) you (think|make) (of|about)\b|\bwhat do you think\b|\bwhat('s| is| are) your( \w+)? (opinion|view|views|thoughts?|take|position|stance)\b|\b(do|would) you (agree|believe|think|say (that|it))\b|\bhow do you (see|feel about|view)\b|\bis it (ever |really )?(ok|okay|right|wrong|fair|ethical|acceptable|worth|possible)\b|\bwhat makes (a|an|for|someone|good|great)\b|\bwho (will|is going to) win\b/i;

const EXPLAIN =
  /\b(what (is|are|was|were|does|do|causes?|happens?)|what's|define|definition of|explain|describe|meaning of|mean by|how (does|do|is|are|did|was|were|many|much|long|far|old|big|tall)|why (does|do|is|are|did|was|were|can't|can)|who (is|was|were|invented|wrote|discovered)|when (did|was|were|is)|where (is|was|did|does)|which|what( \w+){1,3} (should|must|can|could|would|does|do|is|are|was|were))\b/i;

/** Any of these and something is wanted, whether or not it ends in a question mark. */
const ASKS =
  /\?|\b(what|why|how|when|where|which|who|whose|whom|can you|could you|would you|will you|do you|did you|have you|are you|were you|is there|are there|is it|does (it|the|a)|tell|explain|describe|walk|give|talk|share|write|solve|implement|design|calculate|compute|define|compare|imagine|suppose|pretend|assume|name (a|an|one|two|three|some|the|any)|list|discuss|show|prove|find|estimate|introduce|take (me|us)|sell|convince|pitch|try|thoughts|your|yourself|let's (say|talk|discuss|go|move|start|do)|go ahead|please|I('d| would) (like|love) (you|to (hear|know|see|understand)))\b/i;

/** They announce what they are about to say themselves. */
export const SAYING =
  /\b(let me|let us|I('ll| will| can| want to| wanted to)|we('ll| will)) (just |quickly |first )?(tell|explain|describe|walk|give|show|share|talk)( you)?\b|\bYou (would|will|'d|'ll) (own|work|report|lead|join|be|have|manage|start)\b/gi;

/** Without any of these, a few words are a topic to talk about: "Closures in JavaScript." */
const SENTENCE =
  /\b(I|we|you|it|this|that|they|he|she|there|is|are|was|were|has|have|had|will|be|been|okay|ok|right|great|good|nice|perfect|thanks|thank|moving|next|now|let's|so|yes|no|sure|fine|well|bye|hello|hi)\b/i;

/** In simple words, for someone who does not know the field. */
const SIMPLY =
  /\b(in (very )?(simple|simpler|plain|layman'?s?|everyday|non.?technical) (terms|words|english|language)|like I('m| am) (five|5|a (child|beginner))|to (a|an|your|my|someone|somebody) (\w+[ -]){0,2}(child|kid|five.?year.?old|grandmother|grandma|grandparents?|layman|beginner|non.?technical( \w+)?|who (knows nothing|has never|is not technical))|keep it simple|simplify)\b/i;

export const asksSimply = (turn: string): boolean => SIMPLY.test(turn);

const numbersIn = (turn: string): number => (turn.match(NUMBER) ?? []).length;

function isCalculation(turn: string): boolean {
  const numbers = numbersIn(turn);
  // "What is a probability distribution?" wants its meaning.
  if (PUZZLE.test(turn) && (numbers > 0 || !MEANING.test(turn))) return true;
  if (MATHS.test(turn) && (numbers > 0 || !MEANING.test(turn) || /\b(of|that)\b/.test(turn)))
    return !/\bwhat (is|are) (a |an |the )?(probability|expected value|derivative|integral)\W*$/i.test(
      turn,
    );
  return (
    (numbers > 1 && QUANTITY.test(turn)) ||
    (numbers > 0 &&
      /\bwhat('s| is) .{0,30}\b(halves|thirds?|quarters?|\w+ths?|percent|times|plus|minus|divided by|multiplied by) .{0,12}\d/i.test(
        turn,
      )) ||
    /\bwhat('s| is) \d[\d.,]*%? ?(%|percent|of|x|\*|times|plus|minus|divided|\+|-|\/)/i.test(turn)
  );
}

/** Whether they will type what is asked for: "write a function", but not "write a lesson plan". */
export function asksForCode(turn: string, role = ''): boolean {
  if (NOT_CODE.test(turn)) return false;
  if (!TECHNICAL.test(role) && MAY_BE_CODE.test(turn) && !IS_CODE.test(turn)) return false;
  if (WRITES_CODE.test(turn)) return true;
  return TECHNICAL.test(role) && (WRITES_CODE_THERE.test(turn) || SPOKEN_PROBLEM.test(turn));
}

export interface KindContext {
  /** The job, which decides what a "class" or a "script" is. */
  role?: string;
  /** Something has been answered before, so a short question may refer back to it. */
  earlier?: boolean;
}

/** The kind of a turn. The first that fits wins, so the most particular ones come first. */
export function kindOf(turn: string, { role, earlier = false }: KindContext = {}): QuestionKind {
  const words = turn.trim().split(/\s+/).length;
  if (ASK_THEM.test(turn)) return 'ask-them';
  if (REPEAT.test(turn) && words <= 14) return 'repeat';
  if (earlier && CHALLENGE.test(turn) && words <= 24) return 'challenge';
  if (asksForCode(turn, role)) return 'write-code';
  if (ROLE_PLAY.test(turn)) return 'role-play';
  if (INTRODUCTION.test(turn)) return 'introduction';
  if (CLOSING.test(turn)) return 'closing';
  if (PLAYFUL.test(turn)) return 'playful';
  if (ESTIMATE.test(turn) && !COUNTED.test(turn) && numbersIn(turn) < 2) return 'estimate';
  if (isCalculation(turn)) return 'calculate';
  if (earlier && words <= FOLLOW_UP_WORDS && refersBack(turn, words)) return 'follow-up';
  // The usual personal questions, before words such as "failure" or "stress" say something else.
  if (commonNote(turn)) return 'personal';
  if (COMPARE.test(turn)) return 'compare';
  if (TROUBLE.test(turn) && DEAL_WITH.test(turn) && !PREVENTS.test(turn)) return 'diagnose';
  if (CASE.test(turn)) return 'case';
  if (asksOwnStory(turn) || asksExperience(turn) || PERSONAL.test(turn)) return 'personal';
  if (OPINION.test(turn)) return 'opinion';
  if (APPROACH.test(turn)) return 'approach';
  if (EXPLAIN.test(turn)) return 'explain';
  if (!ASKS.test(turn.replace(SAYING, '')))
    return words <= 6 && !SENTENCE.test(turn) ? 'explain' : 'remark';
  // "And your team?" is too short to have a subject of its own.
  return earlier && words <= 4 ? 'follow-up' : 'other';
}

/**
 * They will look for the hole in the answer: a guarantee, a proof, something that must not happen
 * even once. True of a double charge, a wrong dose and a lost parcel alike.
 */
const WATERTIGHT =
  /\b(guarantee[ds]?|prove(?! (yourself|yourselves|your (worth|value)))|proof (that|of)|exactly.once|(at most|at least|only) once|under (no|any) circumstances|race conditions?|deadlocks?|idempoten\w*|zero (downtime|(data )?loss|defects|errors|mistakes)|(without|no|never|not|nothing|nobody|no one) (\w+ ){0,3}(los(e|es|ing|t)(?! (my |your |their |our )?(patience|temper|touch|focus|motivation|hope|interest|sight|sleep|heart|confidence|track))|miss(es|ing|ed)?(?! (\w+ ){0,2}(deadlines?|targets?|meetings?))|duplicat\w*|mix(es|ing|ed) up|twice|harmed)|(charged?|paid|pay|sent|send|given?|booked?|sold|sell|counted|processed|run) (\w+ ){0,3}twice|double.?(charg|book|spend|pay|count|dos)\w*|(ensure|(make|be) (absolutely |completely |really )?(sure|certain))( that)? (no|nothing|nobody|none|(\w+ ){1,5}(never|cannot|can't|can not))|fool.?proof|bullet.?proof|water.?tight|fail.?safe)\b/i;
const MAY_BE_WATERTIGHT: QuestionKind[] = [
  'approach',
  'explain',
  'diagnose',
  'compare',
  'opinion',
  'follow-up',
  'other',
];
export const asksWatertight = (turn: string, kind: QuestionKind): boolean =>
  MAY_BE_WATERTIGHT.includes(kind) && WATERTIGHT.test(turn);

/** Worked out rather than remembered: the model gets longer to think, and the result is checked. */
export const needsThought = (turn: string, kind: QuestionKind): boolean =>
  ['calculate', 'estimate', 'challenge', 'added'].includes(kind) || asksWatertight(turn, kind);

/** How the user works, which their own experience proves better than any theory. */
export const showsWork = (kind: QuestionKind): boolean =>
  ['introduction', 'closing', 'approach', 'diagnose', 'case', 'role-play'].includes(kind);

const SHAPES: Partial<Record<QuestionKind, string>> = {
  'ask-them':
    'THEY ASK WHETHER THE USER HAS QUESTIONS. This replaces every rule above against asking back. Write ' +
    "questions the user can ask them, the best one first, each one sentence; point 1 starts with 'Yes, '. One is " +
    'about the work itself in the first months, one about how the team works or how success is measured, and one ' +
    'picks up something they said earlier or something in the job advert, if there is any. Nothing about pay or ' +
    'holidays, and nothing that has already been answered.',
  repeat:
    'THEY DID NOT CATCH THE LAST ANSWER. Say the same thing again in simpler, shorter words: the same facts and the ' +
    'same figures, nothing new, no apology.',
  challenge:
    'THEY DOUBT OR TEST THE LAST ANSWER. Work it out again from the beginning before you write. If it was right, ' +
    'point 1 says so calmly with the one reason that settles it; do not give in to be polite. If it was wrong, ' +
    "point 1 gives the corrected answer plainly ('You are right, it is ...'), then why.",
  'role-play':
    'THIS IS A ROLE-PLAY. Speak the part itself, straight to them, not about it. When selling or persuading: open ' +
    'with one short question about what they need (a question is right here), tie the thing to that need, name one ' +
    'benefit that matters to them, and end by proposing the next step. Promise nothing that is not known.',
  introduction:
    'THE OPENING PITCH, under a minute. Point 1 says in one line what the user is now and does best. ' +
    'Then the one or two things in their past that matter most for THIS job, with the real result. Then what they do ' +
    'well that this job needs. Last, why this job is the right next step. No childhood, no list of every job, no ' +
    'praise without proof.',
  closing:
    'THIS IS THE CASE FOR HIRING THE USER. Name the two or three things this job needs most and give the proof for ' +
    'each one, the strongest first. Point 1 is the strongest reason, not a summary.',
  playful:
    'A PLAYFUL QUESTION. Pick one good answer for the user and give the reason lightly, so that it shows ' +
    'something likeable. A favourite only the user can know stays a [blank].',
  calculate:
    'THIS IS WORKED OUT, NOT REMEMBERED. Before writing: settle exactly what is asked, compute it step by step, then ' +
    'check the result a second way (the opposite case, a small example, the units). Point 1 is the result with its ' +
    "unit, exact and as a round figure ('The chance is 11/36, about 31%.'). Then the working in the order to say it " +
    'aloud, with the numbers. If something needed is not given, name the assumption.',
  estimate:
    "THIS IS AN ESTIMATE, and the method counts as much as the figure. Point 1 is one round figure with 'about'. " +
    'Then split it into 3 or 4 factors with a sensible round number for each, and make sure that they really ' +
    "multiply out to point 1. Last, the assumption that moves it most. Say 'I would assume'; claim no statistic.",
  compare:
    'THIS IS A COMPARISON. Point 1 is the one difference that decides it, or the pick. Then what each is better at, ' +
    'compared on the same things, and last a simple rule for when to use which.',
  diagnose:
    'SOMETHING HAS GONE WRONG AND THEY WANT TO SEE HOW YOU DEAL WITH IT. Point 1 is the first thing you do: people ' +
    'safe, harm stopped. Then the likely causes, the most likely first, with the check that tells them apart. Then ' +
    'the fix, who has to be told, and what stops it from happening again. Stay within what this job may decide.',
  case:
    'THIS IS A BUSINESS CASE. Point 1 is the position, or the one question that decides it. Then the two or three parts ' +
    'you split it into, the number you would ask for in each and what it would tell you. End with the ' +
    'recommendation, its main risk and how you would test it cheaply. State assumptions and make up no market figures.',
  'follow-up':
    'THIS FOLLOWS UP ON WHAT WAS JUST SAID. Find what it refers to in the session and the transcript, and go one ' +
    'level deeper on exactly that. Do not start a new subject and do not repeat the last answer.',
  opinion:
    'THEY WANT A VIEW. Point 1 takes a clear position in one sentence. Then the strongest reason, the best point ' +
    'against it, and when the user would decide otherwise. Balanced and calm, never offensive; on party politics and ' +
    'religion stay friendly and general.',
  approach:
    "THEY WANT TO SEE HOW YOU WORK. Point 1 is the decision or the first step, never 'it depends'. Then the steps in " +
    'the order you would take them, concrete enough to act on. Then the main trade-off, and how you know it worked.',
  explain:
    'Point 1 is a plain definition, fact or cause in one sentence. Then how it works or why it matters, and one ' +
    'concrete example that makes it clear.',
  added:
    'THIS ADDS TO THE LAST QUESTION: a condition, a limit, something that has changed. Work the answer out again with ' +
    'it. Point 1 says what is different now, or that the answer holds and why. Then the answer as it is now, whole ' +
    'enough to be said without the earlier one. If it has nothing to do with that question and asks for nothing, write ' +
    'only ONE natural line that reacts to it.',
  remark:
    'THIS SOUNDS LIKE A REMARK, NOT A QUESTION. If it asks for nothing, write ONE natural line that reacts to what was ' +
    'said and shows that the user listened: no list, no advice, no lecture. If it does ask for something, answer that.',
};

/** The shape of the answer for this kind, or "" when the general one will do. */
export const shapeOf = (kind: QuestionKind): string => SHAPES[kind] ?? '';

export const WATERTIGHT_NOTE =
  'THEY WILL LOOK FOR THE HOLE IN THIS ANSWER, so find it before they do. Before writing, go to the worst moment: ' +
  'half done, done but not confirmed, asked for twice, two people or systems at once, someone outside who knows ' +
  'nothing about it. Point 1 names the one mechanism that makes it hold. Then what happens at that worst moment, in ' +
  'order, and what everybody outside has to do for it (a bank, a supplier, another team or system). If they ask how ' +
  'it is proved or checked: compare two records that were kept independently of each other, and say what happens to ' +
  'one that does not match. Promise nothing that is only made unlikely: say what can still go wrong and how it is ' +
  'caught.';

export const SIMPLY_NOTE =
  'IN SIMPLE WORDS: explain it with one everyday comparison that a child could follow, and use no technical term ' +
  'without its plain meaning.';

/** The questions nearly every interview has, and what a good answer to each one does. */
const COMMON: Array<[RegExp, string]> = [
  [
    /\bweakness(es)?\b(?! (of|in|with) (?!yours?\b))|(\byour|^\W*(any|and|the)?) ?\bareas? (of|for|to) (improve\w*|develop\w*)\b(?! (in|of) (?!yours?\b))|\b(improve|change) about yourself\b/i,
    'A WEAKNESS: one real one that this job does not stand or fall by. Only the user knows it, so it is a blank ' +
      "with a likely example in it: '[your weakness, for example saying yes to too much at once]'. Then what they do " +
      'about it, then a sign that it works. Never a strength in disguise.',
  ],
  [
    /\bwhy (are|did|do|would) you (want to |looking to |thinking (of|about) )?(leav\w*|left|quit\w*|chang\w*|mov\w*|look\w*)\b|\breasons? for leaving\b/i,
    'WHY THEY ARE LEAVING: look forward, in two sentences: what the user wants to do more of and why this job offers ' +
      'it. Never criticise an employer, a manager or a team.',
  ],
  [
    /\bsee yourself\b|\b(long.?term|career|future|professional) (goals?|plans?|aspirations?|ambitions?)\b|\bin (two|three|five|ten|2|3|5|10) years\b/i,
    'THE FUTURE: a direction that grows out of this job (getting very good at it, then being trusted with more), not ' +
      'a title, another company or a plan nobody mentioned.',
  ],
  [
    /\b(gap|break)s? (in|on|between)\b.{0,30}\b(resume|cv|career|employment|jobs?)\b|\bcareer (gap|break)\b/i,
    'A GAP: say it plainly in one sentence, then what the user did to stay ready, then that they are ready now. No ' +
      'apology and no long story.',
  ],
  [
    /\b(any|other) (other )?(offers?|interviews)\b|\byour other applications\b|\binterviewing (anywhere|elsewhere|with|at)\b|\bapplying (anywhere|elsewhere|to)\b/i,
    'OTHER OFFERS: honest and short: [yes or no], and why this job matters most to the user. No bluff and no name of ' +
      'another company.',
  ],
  [
    /\b(handle|cope with|deal with|work under|manage|react to|respond to|take) (the )?(stress\w*|pressure|criticism|(negative |critical )?feedback|conflicts?|setbacks?|failure|(tight |short )?deadlines?|change|uncertainty|ambiguity)\b/i,
    'HOW THEY HANDLE IT: point 1 is what the user does first when it happens, as a habit. Then one thing that keeps ' +
      'it small, then one real case. Actions, not character traits.',
  ],
  [
    /\b(manager|boss|colleagues?|co.?workers?|team ?mates?|friends?|references?) (would |might )?(say|describe|tell)\b|\b(describe|sum up) (yourself|you)\b|\b(you|yourself)\b.{0,20}\b(three|3|five|5) words\b/i,
    'HOW OTHERS SEE THEM: one or two qualities that this job needs, each with what the user does to earn it. What ' +
      'someone really said is a [blank].',
  ],
  [
    /\bwhat (motivates|drives|inspires|excites|interests) you\b|\bwhat do you (enjoy|like|love) (most|best|about (this|your|the) (work|job|field|profession))\b|\bpassionate about\b|\bwhy (did you|do you want to) (become|study|get into|go into|work (in|as)|choose (an? career|this (career|field|profession|job|line of work)|(\w+ )?(nursing|teaching|law|medicine|sales|accounting|accountancy|engineering|hospitality|programming)))\b/i,
    'WHAT DRIVES THEM: one part of this very work and why it matters to the user, then a sign that they act on it. ' +
      "Never money, a title or 'a new challenge'.",
  ],
];

/** Said to the user, or a bare topic ("Strengths and weaknesses."). A design has weaknesses too. */
const ABOUT_THEM = /\byou(r|rs|rself|'ve|'re|'d)?\b/i;
const isBareTopic = (turn: string): boolean =>
  turn.trim().split(/\s+/).length <= 6 && !MEANING.test(turn);

/** What a good answer to one of the usual personal questions does, or "". */
export const commonNote = (turn: string): string =>
  ABOUT_THEM.test(turn) || isBareTopic(turn)
    ? (COMMON.find(([pattern]) => pattern.test(turn))?.[1] ?? '')
    : '';
