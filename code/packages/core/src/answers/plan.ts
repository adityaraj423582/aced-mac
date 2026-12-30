import type { AnswerLength, Profile } from '../contracts';
import {
  ABOUT_USER_PROMPT,
  ASSISTANT_PROMPT,
  CODE_PROMPT,
  EXPLAIN_PROMPT,
  PSEUDOCODE_PROMPT,
} from './prompts';
import {
  bestFactsNote,
  fromResume,
  levelNote,
  misheardIn,
  misheardNote,
  nearestLine,
  proofNote,
  putRight,
  unprovenExperience,
} from './about-user';
import { closingHints } from './hints';
import { interviewNote } from './interview';
import { expertNotes } from './playbook';
import { adviceOnly, EXPERIENCE_CUE, EXPERTISE_PROMPT, fixedReply } from './question-kinds';
import { turnKind } from './remark';
import { hasSolution, questionsBefore } from './session-memory';
import { needsThought, showsWork, type QuestionKind } from './shapes';
import { wordsNote } from './word-list';

/** What is sent to a model. The system part is never user-controlled. */
export interface PromptParts {
  system: string;
  user: string;
}

/** What an answer is written from. */
export interface AnswerInput {
  profile: Profile;
  question: string;
  /** The session so far, already cut to size (see session-memory.ts). */
  memory: string;
  /** The last few lines heard, for a question split over several of them. */
  transcript: string;
  length?: AnswerLength;
  /** Names and terms in use in this meeting. */
  words?: string[];
}

export type AnswerPlan =
  /** Nothing to work out: shown at once, no model asked. */
  | { kind: 'fixed'; text: string }
  | ({
      kind: 'ask';
      /** What sort of question it is. */
      sort: QuestionKind;
      /** The user's own past, which the resume does not cover: only general advice may be shown. */
      experience: boolean;
      /** Shown before anything a model writes: true whatever it says. */
      cue: string;
      /** Something of the resume rode along: what the answer says about the user is checked against it. */
      knowsUser: boolean;
      /** Worked out rather than remembered: worth a longer think, and the result is checked. */
      thinkHarder: boolean;
    } & PromptParts);

const ANSWER_RULES =
  'Answer their LATEST turn. Every point starts with "• " on its own line, <=25 words. Point 1 is ' +
  'THE LINE TO SAY FIRST: the direct answer as one complete sentence of at most 15 words that stands on ' +
  "its own - never a restatement of the question, no preamble, no 'great question', no 'let me think'. " +
  'Every point adds substance that ' +
  "answers THIS question: no trivia, no side facts, no filler such as 'you can verify', no comment on " +
  'the answer itself, and NEVER a question or an offer back to them. Quote a statistic, record or date ' +
  'only if it is certain. Write in ENGLISH whatever language they speak. If they talk first and ask at ' +
  'the end, answer what they ask, using what they said. If they ask SEVERAL distinct questions in one ' +
  'turn, answer EVERY part, in the order asked.\n' +
  "FOLLOW-UPS ('why that one?', 'what if...', 'and if it fails?') name no subject - read back, " +
  'find what they mean, and answer IN THAT CONTEXT: one level deeper, never a repeat.';

const session = (memory: string): string =>
  'SESSION SO FAR (earlier questions, the answers given, and any code). When they refer back ' +
  "('earlier you said', 'the first question', 'that code', 'why?'), find it here, stay " +
  'consistent with it, and never ask them to repeat or paste anything. It is what was already ' +
  'said and may contain mistakes:\n' +
  memory;

export const dateNote = (now: Date): string =>
  `TODAY IS ${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;

/**
 * Decides how a question is answered. Pure, so the app and the Managed service reach the same
 * decision from the same input: the service writes the prompt, the app filters what comes back.
 */
export function planAnswer(input: AnswerInput, now = new Date()): AnswerPlan {
  const { profile, question, memory, transcript } = input;
  // A question that was pasted in can have curly ones: “you’ve” is read as "you've".
  const turn = question.trim().replace(/[‘’]/g, "'");
  const misheard = misheardIn(turn, profile, input.words);
  // What it is about is decided from the words that were meant; the model is shown what was heard.
  const meant = putRight(turn, misheard);
  const before = questionsBefore(memory);
  const sort = turnKind(meant, {
    role: profile.role,
    earlier: Boolean(memory.trim()),
    before,
    coding: hasSolution(memory),
  });
  const resume = fromResume(profile, meant, sort, before.at(-1));
  const ready = fixedReply(meant, resume.all);
  if (ready) return { kind: 'fixed', text: ready };

  const notes = expertNotes(meant, profile.role);
  if (unprovenExperience(meant, resume, memory)) {
    return {
      kind: 'ask',
      sort,
      experience: true,
      cue: nearestLine(meant, profile.resume) || EXPERIENCE_CUE,
      knowsUser: false,
      thinkHarder: false,
      system: EXPERTISE_PROMPT,
      user: [
        `QUESTION (write about its subject only): ${turn}`,
        misheardNote(misheard),
        `It was asked in an interview for the job of ${profile.role}.`,
        notes,
      ]
        .filter(Boolean)
        .join('\n\n'),
    };
  }
  const proof = resume.all ? '' : proofNote(resume.lines);
  const aboutUser = sort === 'personal' || sort === 'introduction' || sort === 'closing';
  const parts = [
    resume.all && `ABOUT THE USER (their own notes):\n${profile.resume}`,
    memory.trim() && session(memory.trim()),
    transcript.trim() && `Live transcript so far:\n\n${transcript.trim()}`,
    `THEIR LATEST TURN, in full (answer this):\n${turn}`,
    misheardNote(misheard),
    ANSWER_RULES,
    notes,
    resume.all && aboutUser && bestFactsNote(profile, meant),
    proof,
    interviewNote({ job: profile.role, company: profile.company, description: profile.advert }),
    (aboutUser || showsWork(sort) || sort === 'opinion') && levelNote(profile.role),
    wordsNote(input.words ?? []),
    dateNote(now),
    // Last, so they are the final word the model reads.
    ...closingHints(meant, resume.all, input.length, Boolean(profile.advert?.trim()), {
      kind: sort,
      proof: Boolean(proof),
    }),
  ];
  return {
    kind: 'ask',
    sort,
    experience: false,
    cue: '',
    knowsUser: resume.all || Boolean(proof),
    thinkHarder: needsThought(meant, sort),
    system: ASSISTANT_PROMPT + (resume.all ? ABOUT_USER_PROMPT : ''),
    user: parts.filter(Boolean).join('\n\n'),
  };
}

/** Puts a planned answer on screen, dropping whatever an experience answer must not say. */
export function answerWriter(plan: AnswerPlan, onText: (text: string) => void) {
  const experience = plan.kind === 'ask' && plan.experience;
  const advice = adviceOnly(onText);
  const begin = (): void => {
    if (plan.kind === 'ask' && plan.cue) onText(plan.cue);
  };
  return {
    begin,
    push: experience ? advice.push : onText,
    /** Another model is starting again from the top; the screen has been cleared. */
    restart: () => {
      advice.reset();
      begin();
    },
    end: () => {
      if (experience) advice.end();
    },
  };
}

interface ScreenInput {
  memory: string;
  transcript: string;
  /** The text read off the screen; absent when the pictures themselves are attached. */
  screen?: string;
  /** How many pictures are attached, when they are. */
  pictures?: number;
}

const heard = (transcript: string, what: string): string =>
  `RECENT TRANSCRIPT (${what}):\n${transcript.trim().slice(0, 2_000)}`;

export function codePrompt({ memory, transcript, screen, pictures = 1 }: ScreenInput): PromptParts {
  const parts: string[] = [];
  if (memory.trim()) {
    parts.push(
      'SESSION SO FAR (earlier questions, the code you gave, prior answers). The current request ' +
        'may be a follow-up or MODIFICATION of this — keep the still-valid parts and change only ' +
        `what's needed, continuing rather than rewriting:\n${memory.trim()}`,
    );
  }
  if (transcript.trim()) {
    parts.push(
      heard(
        transcript,
        'what the interviewer just said — may contain a verbal tweak to the question',
      ),
    );
  }
  parts.push(
    screen
      ? `THE PROBLEM ON THE SCREEN NOW (solve this one):\n${screen}`
      : pictures > 1
        ? `THE PROBLEM ON THE SCREEN NOW is in the ${pictures} attached screenshots, one problem photographed in parts from top to bottom; parts may repeat lines where they overlap. Read them exactly, then solve it.`
        : 'THE PROBLEM ON THE SCREEN NOW is in the attached screenshot. Read it exactly, then solve it.',
  );
  return { system: CODE_PROMPT, user: parts.join('\n\n') };
}

/** A second pair of eyes on a solution that is already on screen. */
export function reviewPrompt(request: PromptParts, draft: string): PromptParts {
  return {
    system: request.system,
    user:
      `${request.user}\n\nDRAFT ANSWER (written by someone else, may contain a bug):\n${draft}\n\n` +
      'Review the draft strictly. Trace it on the given example, then on inputs designed to break it: ' +
      'empty, one element, all-negative results, ties, duplicates, deletions, zero denominators, wrong ' +
      'initial values (a maximum started at 0), off-by-one, the largest allowed size. Check every ' +
      'sentence of the problem is honoured. The user is already reading the draft, so do not reword ' +
      'or restyle it: if it is right as it stands, reply with the single word CORRECT and nothing ' +
      'else. Only if it gives a wrong result, breaks on an input or misses a requirement, output the ' +
      'complete final answer in the same format, corrected. Do not mention the draft or the review.',
  };
}

export function explainPrompt({ memory, transcript, screen }: ScreenInput): PromptParts {
  const parts: string[] = [];
  if (memory.trim()) parts.push(`SESSION SO FAR:\n${memory.trim()}`);
  if (transcript.trim()) parts.push(heard(transcript, 'what was just asked'));
  parts.push(
    'Explain the code on the screen, as cue bullets I can say out loud' +
      (screen ? `:\n\n${screen}` : '. The screen is the attached screenshot.'),
  );
  return { system: EXPLAIN_PROMPT, user: parts.join('\n\n') };
}

export function pseudocodePrompt(memory: string): PromptParts {
  return {
    system: PSEUDOCODE_PROMPT,
    user:
      'From the session below, take the MOST RECENT coding solution and convert it into ' +
      `pseudo code:\n\n${memory.slice(0, 7_500)}`,
  };
}
