import type { AiSlot, AnswerInput, AnswerStage, TurnCompleteResponse } from '../index';

/** Which AI answered, and why if it was not the first choice. */
export interface Served {
  slot: AiSlot;
  label: string;
  model: string;
  reason?: string;
}

/** What every streaming request needs from the session. */
export interface StreamHooks {
  signal: AbortSignal;
  onDelta: (text: string) => void;
  /** What was written so far is being replaced. */
  onRestart: () => void;
  onServed: (served: Served) => void;
  /** What is being done while there is nothing to read yet. */
  onStage?: (stage: AnswerStage) => void;
  /** Everything is written. What follows is only a check, which may be cancelled at any time. */
  onWritten?: () => void;
  /** The check changed something: the whole answer as it is now. */
  onFixed?: (text: string) => void;
}
export type AnswerRequest = AnswerInput & StreamHooks;
export type ScreenRequest = StreamHooks & {
  /** JPEG data URLs, in the order they were taken. */
  images: string[];
  memory: string;
  transcript: string;
  /** The problem in words, as it was read off the screen: later questions refer to it. */
  onProblem?: (problem: string) => void;
};

/** Where answers come from: the user's own keys, or the Managed service. */
export interface InterviewProvider {
  /** Whether an answer may be started before the speaker is known to have finished: always, or only
   * for what is a question beyond doubt, where hardly any is started for nothing. */
  readonly early: boolean | 'questions';
  preflight(signal: AbortSignal): Promise<void>;
  classify(text: string, signal: AbortSignal): Promise<TurnCompleteResponse>;
  /** The most characters of session memory worth sending, or undefined for all of it. */
  memoryChars(alsoSentChars: number): number | undefined;
  answer(request: AnswerRequest): Promise<void>;
  code(request: ScreenRequest): Promise<void>;
  explain(request: ScreenRequest): Promise<void>;
  pseudocode(request: StreamHooks & { memory: string }): Promise<void>;
  /** Reviews a meeting from what was said in it. */
  summary(request: SummaryRequest): Promise<void>;
}
export type SummaryRequest = StreamHooks & { record: string; role?: string; company?: string };
