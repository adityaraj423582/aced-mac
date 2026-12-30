import type { PromptParts } from './plan';

/**
 * The summary after a call: what was asked, what to prepare and what to follow up. It is written
 * from the meeting notes, which already hold every line as it was heard.
 */

export const SUMMARY_PROMPT =
  'You are reviewing a job interview or a meeting for the person who took part in it. In the record, ' +
  "'Them' is the other side and 'You' is that person. Write the review to them directly ('you').\n" +
  'PLAIN TEXT ONLY, no markdown. Use exactly these headings in capitals, each on its own line, each ' +
  "followed by lines that start with '• ', one short plain sentence per line:\n" +
  'IN SHORT - two lines: what the conversation was about, and how it went if that can be told.\n' +
  'WHAT THEY ASKED - every question or request from Them, in order, each in a few words. At most 12; ' +
  'merge repeats and follow-ups.\n' +
  'WHAT WENT WELL - up to 3 points, each naming the answer it is about.\n' +
  'WHAT TO IMPROVE - up to 4 points, each naming the answer it is about and saying what to do ' +
  'differently: too long, no example, no number, did not answer the question, unclear.\n' +
  'PREPARE FOR NEXT TIME - 3 to 5 concrete things to get ready: the questions likely to come back, and ' +
  'the facts or examples that were missing.\n' +
  'FOLLOW UP - one line for each thing promised or asked for, by EITHER side: what you said you ' +
  'would do, and what they said they would do (a document, a date, when they will reply). If there ' +
  'is none, one line saying nothing was agreed.\n' +
  'RULES. Use only what is in the record. Never invent a question, an answer, a name, a date or a ' +
  "promise. Judge the user ONLY on 'You' lines. Speech-to-text makes mistakes: do not criticise " +
  "spelling or odd words. Plain everyday words, no jargon, no method names such as STAR. One '• ' per line, never two. Be honest and kind: say what was weak, and " +
  'say exactly how to fix it.';

/**
 * Added when the record has no "You" lines. Aced hears only the other side, so there is nothing to
 * judge the user on.
 */
export const SUMMARY_NO_YOU =
  "THE RECORD HAS NO 'You' LINES: Aced hears only the other side, never the user. Leave out WHAT WENT " +
  'WELL and WHAT TO IMPROVE completely, and in their place write the heading YOUR ANSWERS with the ' +
  "single line '• Aced does not hear you, so this review covers only what they asked.' Do not guess " +
  'how the user did.';

export interface MeetingRecord {
  /** The spoken lines, oldest first, as "Them: ..." and "You: ...". */
  text: string;
  /** How many lines each side said. */
  them: number;
  you: number;
  /** Lines were left out of the middle to fit. */
  cut: boolean;
}

/** Where each entry of the meeting notes starts: its time, as the notes write it. */
const ENTRY_START = /\n+(?=\[\d{4}-\d\d-\d\dT[^\]\n]*\] )/;
/** One entry: "[time] label", then what was said. */
const ENTRY = /^\[[^\]\n]*\] ([^\n]+)\n([\s\S]*)$/;
/** What the other side said, heard or typed in. Everything else is Aced's own. */
const SPOKEN = new Set(['Interviewer', 'Typed question']);

/**
 * What was said, taken out of the meeting notes. The answers Aced suggested are left out: they are
 * not what the user said, and a review that read them would praise the user for words they may
 * never have spoken. When the meeting is longer than `maxChars`, the start and the end are kept.
 */
export function meetingRecord(file: string, maxChars: number): MeetingRecord {
  const lines: string[] = [];
  for (const entry of file.replace(/\r/g, '').split(ENTRY_START)) {
    const match = ENTRY.exec(entry);
    const said = (match?.[2] ?? '').replace(/\s+/g, ' ').trim();
    if (SPOKEN.has((match?.[1] ?? '').trim()) && said) lines.push(`Them: ${said}`);
  }
  const them = lines.length;
  const whole = lines.join('\n');
  if (whole.length <= maxChars) return { text: whole, them, you: 0, cut: false };

  const gap = '[... the middle of the meeting is left out here ...]';
  const head: string[] = [];
  const tail: string[] = [];
  let used = gap.length + 2;
  // Take turns from both ends, so the opening and the close are both there.
  for (let from = 0, to = lines.length - 1; from <= to; ) {
    const fromStart = head.length <= tail.length;
    const line = lines[fromStart ? from : to] ?? '';
    if (used + line.length + 1 > maxChars) break;
    used += line.length + 1;
    if (fromStart) {
      head.push(line);
      from += 1;
    } else {
      tail.unshift(line);
      to -= 1;
    }
  }
  return { text: [...head, gap, ...tail].join('\n'), them, you: 0, cut: true };
}

/** The file a meeting's summary is saved in: beside the meeting, under the same number. */
export function summaryFileName(meetingFile: string): string {
  return meetingFile.replace(/\.txt$/i, '') + ' summary.txt';
}

/** What the summary is written from: what they said, and the job when it is known. */
export function summaryPrompt(
  record: string,
  about: { role?: string; company?: string } = {},
): PromptParts {
  const job = about.role?.trim();
  const company = about.company?.trim();
  const interview =
    job || company
      ? `This was an interview for ${job ? `the job of ${job}` : 'a job'}${company ? ` at ${company}` : ''}.`
      : '';
  return {
    system: SUMMARY_PROMPT,
    user: [interview, SUMMARY_NO_YOU, `THE RECORD:\n${record}`].filter(Boolean).join('\n\n'),
  };
}
