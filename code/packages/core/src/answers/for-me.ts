/**
 * "Is this for me to answer?" Not everything the other person says is a question for the user. They
 * check the sound, share their screen, ask for a moment, say thanks. Each of those used to get a
 * written answer, which pushed the answer the user was still reading off the screen.
 *
 * Only what is plainly call housekeeping or a bare acknowledgement is left unanswered, and only
 * when the WHOLE turn is that. Anything else is answered as before: missing a real question is the
 * expensive mistake, an answer too many is not. The Ask hotkey (Ctrl+Enter) and a typed question always answer.
 *
 * So every part of the turn (split at . ? ! , ; :) must be ONE whole housekeeping phrase or nothing
 * but acknowledgements. A phrase that only starts like housekeeping is a question: "hold on, does
 * this handle duplicates?" and "give me a second example" are answered.
 */

/** Said to run the call, not to ask the user anything. Each one is the whole part, start to end. */
const HOUSEKEEPING: RegExp[] = [
  /^(?:can|could) (?:you|everyone|everybody|you all|you guys|you both|we all) (?:all )?(?:hear|see) (?:me|us|my screen|the screen|my slides|that|this|it|everything)(?: (?:ok|okay|alright|all right|now|clearly|well|fine|properly))?$/,
  /^(?:am i|are we) (?:audible|visible|coming through|live|connected)(?: (?:ok|okay|now|for you))?$/,
  /^is (?:my|the) (?:screen|audio|video|mic|microphone|camera|sound|connection) (?:visible|working|showing|shared|coming through|ok|okay|clear|good)(?: (?:now|for you))?$/,
  /^is (?:this|that|it) (?:visible|showing|shared|coming through)(?: (?:now|for you))?$/,
  /^(?:let me|let us|let's|i'll|i will|i'm going to|i am going to|i'm gonna|i'm just going to|i am just going to|i'm|i am|we'll|we will) (?:just )?(?:quickly )?(?:share|pull up|bring up|open|stop sharing|start sharing|sharing|opening|pulling up|start the recording|start recording|stop the recording|stop recording|turn on|turn off|mute|unmute)(?: (?:my|the|this|a|our|that))?(?: (?:screen|window|tab|slide|slides|deck|presentation|document|doc|file|link|page|recording|notes|camera|video|mic|microphone|audio|chat))?(?: (?:with you|for you|here|now|real quick|quickly|again))?$/,
  /^(?:give|gimme) (?:me|us) (?:a|one|just a|just one|a quick|a few|two|a couple of|a couple) (?:sec|secs|second|seconds|moment|moments|minute|minutes|min|mins)(?: to (?:find|pull up|load|open|check|get|grab|sort|set up|fix) (?:it|that|this|them|things|everything|my \w+|the \w+))?$/,
  /^(?:one|a|just a|just one|a quick) (?:sec|second|moment|minute)$/,
  /^(?:hold on|hang on|bear with me|be right back|back in a (?:sec|second|moment|minute)|wait a (?:sec|second|moment|minute)|one moment)(?: (?:a|one) (?:sec|second|moment|minute))?$/,
  /^(?:you're|you are|i was|i'm|i am|we were|you were|we're|we are) (?:still )?(?:on mute|muted)$/,
  /^(?:sorry|apologies|sorry for|sorry about|apologies for)(?: (?:the|my|that|being|i'm|i am|we're|we are|i was|to keep you|for keeping you|about keeping you))?(?: (?:a bit|a little|a couple of minutes|a few minutes|so|slightly))? (?:late|delay|the delay|wait|the wait|waiting|keeping you waiting)$/,
  /^(?:this|the) (?:call|meeting|interview|session) (?:is being|will be|is|may be|might be) recorded$/,
  /^(?:we're|we are|i'm|i am) (?:just |still )?waiting (?:for|on) (?:\w+ ){0,2}?\w+(?: to (?:join|arrive|come in|connect|get here))?$/,
  // Without what comes next: "let's move on to SQL" is a request.
  /^(?:(?:let's|let us|we can|we'll|we will|we should|i'll|i will|shall we) )?(?:move|moving) on(?: to (?:the |our |my )?(?:next|last|other|final) (?:question|one|topic|part|section|thing|point))?$/,
  /^(?:let's|let us|we can|we'll|we will|shall we) (?:get started|start|begin|continue|proceed|get going|dive in|wrap up)$/,
];

/** Housekeeping never carries these: with one of them the part is asking the user something. */
const ASKS_USER =
  /\b(tell|walk|explain|describe|what|why|how|when|where|which|who|yourself|your)\b/;

const ACK_WORD =
  'ok|okay|alright|right|great|perfect|good|cool|nice|sure|yes|yeah|yep|yup|fine|lovely|excellent|wonderful|awesome|' +
  'brilliant|interesting|understood|exactly|absolutely|thanks|mm+|hm+|uh huh|got it|i see|makes sense|that makes sense|' +
  'sounds good|fair enough|no problem|no worries|of course|thank you|very good|good answer|great answer|' +
  "thanks for that|thank you for that|that's (great|good|fine|helpful|clear|interesting)|so much|very much";

/** A part made of nothing but acknowledgements: "okay, great, thank you". */
const ONLY_ACKS = new RegExp(`^(?:(?:${ACK_WORD})[\\s,]*)+$`);

/** Words said around a phrase without changing it. Longer ones first, so they win. */
const FILLER =
  'just so you know|all right|real quick|thank you|okay|ok|so|alright|right|um+|uh+|erm|er+|well|oh|ah|hi|hello|hey|' +
  'yeah|yes|great|perfect|cool|sorry|just|and|now|actually|quickly|please|then|first|guys|everyone|everybody|folks|thanks';
const ONLY_FILLER = new RegExp(`^(?:(?:${FILLER}) )+$`);
const LEADING_FILLER = new RegExp(`^(?:(?:${FILLER}) )+`);
const TRAILING_FILLER = new RegExp(`(?: (?:${FILLER}))+$`);

const HOUSEKEEPING_MAX_WORDS = 16;

/** The part as said, or without the filler round it ("okay, just a moment please" -> "a moment"). */
function isHousekeeping(part: string): boolean {
  if (part.split(' ').length > HOUSEKEEPING_MAX_WORDS || ASKS_USER.test(part)) return false;
  const bare = part.replace(LEADING_FILLER, '').replace(TRAILING_FILLER, '');
  return HOUSEKEEPING.some(
    (pattern) => pattern.test(part) || (bare.length > 0 && pattern.test(bare)),
  );
}

/**
 * Why this turn needs no written answer, or null when it should be answered. The reason is a few
 * words for the user, shown where the answer would have been announced.
 */
export function notForMe(utterance: string): string | null {
  const said = utterance.toLowerCase().replace(/[’‘`]/g, "'");
  // Only English phrases are known here. Words in another script are a question this cannot
  // judge, even when they end in "okay": they are answered.
  if (/[^\p{ASCII}]/u.test(said.replace(/[\p{P}\p{S}\p{Z}]/gu, ''))) return null;
  const parts = said
    .split(/[.?!,;:]+|\s[-–—]\s/)
    .map((part) =>
      part
        .replace(/[^a-z0-9' ]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
  if (parts.length === 0) return null;
  let housekeeping = false;
  for (const part of parts) {
    if (ONLY_ACKS.test(part) || ONLY_FILLER.test(`${part} `)) continue;
    if (!isHousekeeping(part)) return null;
    housekeeping = true;
  }
  return housekeeping ? 'they are running the call, not asking you' : 'they are only acknowledging';
}
