import { z } from 'zod';
import type { Mode, ManagedAccount } from './plans/managed';
import type { Currency, PaymentProvider, OrderSummary } from './plans/billing';

export const profileSchema = z
  .object({
    resume: z.string().trim().min(30, 'Add at least 30 characters of resume text.').max(8000),
    role: z.string().trim().min(2).max(160),
    company: z.string().trim().min(2).max(160),
    /** The job advert, pasted by the user. It goes with every question, so it is kept short. */
    advert: z.string().trim().max(3000).optional(),
  })
  .strict();
export type Profile = z.infer<typeof profileSchema>;
/** The message a sign-in stopped from the app rejects with, so the app can stay quiet about it. */
export const SIGN_IN_CANCELLED = 'Sign-in cancelled';
/** What the start of an interview rejects with while something comes first: the word to a user of the
 * free trial that others see the window, or the payment for interviews with their own keys. */
export const TRIAL_IS_SEEN = 'In the free trial, others see ACED when you share your screen';
export const OWN_KEYS_DUE = 'Interviews with your own keys are paid for once, before the first one';
export const languageSchema = z.enum(['en', 'multi']);
export type Language = z.infer<typeof languageSchema>;
export const answerLengthSchema = z.enum(['short', 'normal', 'long']);
export type AnswerLength = z.infer<typeof answerLengthSchema>;
/** Corners and sides of the screen the interview window can be sent to. */
export const spotSchema = z.enum([
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]);
export type WindowSpot = z.infer<typeof spotSchema>;
const edge = z.number().int().min(-20_000).max(20_000);
const side = z.number().int().min(1).max(20_000);
/** One step while the glass is pulled by an edge: the window itself is moved and sized around it. */
export const stageSchema = z.object({
  /** How far the window's upper left corner goes. */
  dx: edge,
  dy: edge,
  width: side,
  height: side,
});
export type WindowStage = z.infer<typeof stageSchema>;
/** The glass has been let go: how far from the left end of its window it is, its size, and the most
 * height it may take if that was pulled too. */
export const releaseSchema = z.object({
  clear: z.number().int().min(0).max(20_000),
  width: side,
  height: side,
  room: side.nullable(),
});
export type WindowRelease = z.infer<typeof releaseSchema>;
export const parseAnswerLength = (value: unknown): AnswerLength =>
  answerLengthSchema.safeParse(value).data ?? 'normal';
/** Names and terms to hear and spell right, as the user typed them. */
export const wordsTextSchema = z.string().max(3000);
/** The names and terms as they are sent: at most 50, each of 2 to 50 characters. */
export const wordsSchema = z.array(z.string().min(2).max(50)).max(50);
export const questionSchema = z.string().trim().min(1).max(4000);
export type TurnCompleteResponse = {
  complete: boolean;
  source: 'ai' | 'timeout' | 'parse' | 'error';
};

/** The two places an AI key can go. */
export type AiSlot = 'main' | 'backup';
/** One box on the Keys page. */
export const keyFieldSchema = z.enum(['deepgram', 'main', 'backup']);
export type KeyField = z.infer<typeof keyFieldSchema>;

/** What was entered for one AI key. Absent fields are left as they are. */
export const aiSlotEntrySchema = z
  .object({
    key: z.string().max(1024).optional(),
    /** A company id, or "auto" to recognise it from the key. */
    vendor: z.string().max(40).optional(),
    /** Empty = choose automatically. */
    model: z.string().max(120).optional(),
    baseUrl: z.string().max(300).optional(),
  })
  .strict();
export type AiSlotEntry = z.infer<typeof aiSlotEntrySchema>;
export const keysSaveSchema = z
  .object({
    deepgram: z.string().max(1024).optional(),
    main: aiSlotEntrySchema.optional(),
    backup: aiSlotEntrySchema.optional(),
  })
  .strict();
export type KeysSaveRequest = z.infer<typeof keysSaveSchema>;

/** What the interface may know about an AI key: never the key itself. */
export interface AiSlotStatus {
  set: boolean;
  /** Its last four characters. */
  hint: string;
  /** The company it belongs to ("auto" when nothing is set). */
  vendor: string;
  label: string;
  /** The model the user picked; empty = chosen automatically. */
  model: string;
  /** The model that will answer. */
  using: string;
  /** Every model the key can reach. */
  models: string[];
  /** Whether a model that can read the screen was found for it. */
  canSee: boolean;
  /** Only for "custom". */
  baseUrl: string;
}
export interface KeysStatus {
  deepgram: { set: boolean; hint: string };
  main: AiSlotStatus;
  backup: AiSlotStatus;
  /** Companies offered in the Company menu. */
  vendors: { id: string; label: string; keyPage: string }[];
}
export interface KeyFieldResult {
  /** "valid"/"unverified" keys are saved; "invalid" ones are not. */
  verdict: 'valid' | 'invalid' | 'unverified';
  message: string;
}
export type KeysSaveResult = Partial<Record<KeyField, KeyFieldResult>>;

/** How faint the dimmed window is: 1 is hardest to see, 7 is clearest. */
export const DIM_LEVELS = 7;

/** What this computer allows, without having asked for anything. */
export interface AccessStatus {
  sound: 'granted' | 'needed';
  /** Why the meeting cannot be heard on this computer at all, when that is the case. */
  problem?: string;
}

export interface PublicState {
  /** The guided setup has been finished once. */
  setupDone: boolean;
  access: AccessStatus;
  mode: Mode;
  account: ManagedAccount | null;
  /** What is left on the account has been read since ACED was opened. */
  accountRead: boolean;
  /** The free trial: others see the window in a shared screen, and what comes with a plan is locked. */
  trial: boolean;
  /** Whether interviews with own keys are paid for: unknown until the service could be asked. */
  ownKeys: 'paid' | 'due' | 'free' | 'unknown';
  managedConfigured: boolean;
  profile: Profile | null;
  /** The file its resume came from, kept with it. */
  resumeFile: Pick<ImportedResume, 'id' | 'name'> | null;
  keys: KeysStatus;
  encryptionAvailable: boolean;
  platform: string;
  /** What others have of the window when the whole screen is shared: nothing, a black box, or it.
   * An interview of the free trial does without that: there, others always have the window. */
  inShares: 'nothing' | 'box' | 'window';
  language: Language;
  answerLength: AnswerLength;
  /** Names and terms as the user typed them, as they will be used, and what else is listened for
   * because it stands in the resume or the job advert. */
  words: { text: string; list: string[]; learned: string[] };
  dimLevel: number;
  version: string;
  displays: { id: string; label: string }[];
  /** A meeting was kept on this computer: there is something to summarize. */
  hasNotes: boolean;
  /** Something was heard in the interview that ended last, so its notes are among them. */
  hasLastNotes: boolean;
}

export type AnswerKind = 'answer' | 'code' | 'explain' | 'pseudocode' | 'summary';
/** What is being done with an answer besides writing it. */
export type AnswerStage = 'thinking' | 'reading' | 'solving' | 'checking' | 'checked';
export type HotkeyAction =
  | 'ask'
  | 'add-screen'
  | 'add-area'
  | 'code'
  | 'explain'
  | 'pseudocode'
  | 'lock'
  | 'dim'
  | 'fainter'
  | 'clearer';
export type UpdateState = 'downloading' | 'ready' | 'error';

/** The way from the call's sound to its words. */
export type Hearing = 'connecting' | 'listening' | 'reconnecting';

export type AppEvent =
  | { type: 'capture-ended' }
  /** How the call is being heard, and a line for the user when there is something to say. */
  | { type: 'status'; hearing?: Hearing; value: string }
  | { type: 'error'; message: string }
  | { type: 'transcript'; text: string; final: boolean }
  | { type: 'answer-start'; id: string; question: string; kind: AnswerKind }
  | { type: 'answer-delta'; id: string; text: string }
  /** The reply broke off, or was corrected: drop what it wrote, it starts again. */
  | { type: 'answer-restart'; id: string }
  /** What is being done while nothing new is being written. */
  | { type: 'answer-stage'; id: string; stage: AnswerStage }
  | { type: 'answer-end'; id: string; status: 'complete' | 'partial' | 'cancelled' }
  /** A check after the end changed something: the whole answer as it is now. */
  | { type: 'answer-fixed'; id: string; text: string }
  /** They asked for nothing: a line the user could say, beside the answer that is on screen. */
  | { type: 'beside'; id: string; question: string; text: string }
  /** Which AI answered, and why if it was not the first choice. */
  | { type: 'served'; id: string; slot: AiSlot; label: string; model: string; reason?: string }
  | { type: 'latency'; id: string; ms: number }
  | { type: 'auto'; paused: boolean }
  /** Screenshots waiting for Code. */
  | { type: 'shots'; count: number }
  /** The user has the interview window by an edge, and is pulling it to another size. */
  | { type: 'pulled' }
  /** It has another size now: the most height it may take. */
  | { type: 'room'; room: number }
  | { type: 'stopped' }
  /** What is left on the account is known now. */
  | { type: 'account' }
  | { type: 'update'; state: UpdateState; version?: string }
  | { type: 'hotkey'; action: HotkeyAction };

/** A resume read from a file the user chose: the file's name, to show, and its text. */
export interface ImportedResume {
  /** Each file chosen has its own, the same file chosen again too. */
  id: string;
  name: string;
  text: string;
  /** It is longer than what ACED reads before an answer: this is how it begins. */
  cut: boolean;
}
/** A page of a resume just as its file shows it: a picture, and how large the picture is. */
export interface ResumePage {
  width: number;
  height: number;
  image: Uint8Array;
}
/** How a resume's file looks: its first page, and how many it has. Plain text has no page, nor has a
 * file that could not be drawn. */
export interface ResumeLook {
  page: ResumePage | null;
  pages: number;
  /** How many of them are pictures, without any text that could be read. */
  pictures: number;
}
export type ResumeFile = ImportedResume & ResumeLook;

/** The ways to sign in that the app knows. Which of them show is in scripts/brand/marks.mjs. */
export const SIGN_IN_METHODS = ['google', 'microsoft', 'github', 'email'] as const;
export type SignInMethod = (typeof SIGN_IN_METHODS)[number];
export const signInMethodSchema = z.enum(SIGN_IN_METHODS);
/** The address typed on the first screen: the browser page starts with it. */
export const signInEmailSchema = z.email().max(254);
/** Website pages the app opens: the renderer names one, never a URL. */
export type SiteLink = 'terms' | 'privacy';

/** What a height is for: a spoken answer, something longer such as code, or all of the screen for
 * what is no answer at all, such as a menu. */
export type WindowReach = 'answer' | 'long' | 'screen';
/** The height the interview window got, and the most it may have for what it shows. */
export interface WindowFit {
  height: number;
  room: number;
  /** How far from the left end of the window the glass begins. What is before it is clear. */
  clear: number;
}
/** How far each side of the glass can be pulled, and the least size it may have. */
export interface WindowGrab {
  left: number;
  top: number;
  right: number;
  bottom: number;
  leastWidth: number;
  leastHeight: number;
  /** How far from the left end of the window the glass begins, and how far it usually does. */
  clear: number;
  usual: number;
  /** All screens together, from the upper left corner of the glass: what is drawn beyond them is not
   * seen. */
  screens: { x: number; y: number; width: number; height: number };
  /** Whether the window may reach far out sideways, and up and down: a screen of other sharpness
   * there would change its scale. */
  sideways: boolean;
  upright: boolean;
}
export interface AcedApi {
  setMode(mode: Mode): Promise<void>;
  signIn(method?: SignInMethod, email?: string): Promise<void>;
  /** Stops waiting for the browser sign-in; signIn() then rejects with SIGN_IN_CANCELLED. */
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
  refreshAccount(): Promise<void>;
  createCheckout(
    planId: string,
    provider: PaymentProvider,
    requestId: string,
    currency: Currency,
    renew?: true,
  ): Promise<string>;
  cancelRenewal(plan: string, nextAt: number): Promise<{ cancelled: boolean }>;
  orders(): Promise<OrderSummary[]>;
  deleteAccount(): Promise<void>;
  pcmTiming(ms: number): void;
  state(): Promise<PublicState>;
  /** With the interview goes the id of the file its resume is shown from, to be kept beside it. */
  saveProfile(profile: Profile, file: string | null): Promise<void>;
  importResume(): Promise<ImportedResume | null>;
  /** The file chosen last or the one kept, with its page, once it is drawn. */
  resumeFile(id: string): Promise<ResumeFile | null>;
  /** Checks each key with the company it belongs to and saves the ones that work. */
  saveKeys(request: KeysSaveRequest): Promise<KeysSaveResult>;
  /** The same, reading the key from the clipboard so that it never enters the window. With it goes
   * what the user chose for it: its company and model, or the address of an own server. */
  storeCopiedKey(field: KeyField, choice: AiSlotEntry): Promise<KeysSaveResult>;
  removeKey(field: KeyField): Promise<void>;
  setLanguage(language: Language): Promise<void>;
  setAnswerLength(length: AnswerLength): Promise<void>;
  setWords(text: string): Promise<void>;
  /** Adds the display, or a box drawn on it, to what the next Code reads. Empty id: the mouse's. */
  addScreen(displayId: string): Promise<void>;
  addArea(displayId: string): Promise<void>;
  clearShots(): Promise<void>;
  /** Reviews the latest meeting and saves the review beside its notes. Resolves to that file's name. */
  summary(): Promise<string>;
  /** `told`: the user knows that others see the window in the free trial, and starts anyway. */
  begin(told?: boolean): Promise<string>;
  stop(): Promise<void>;
  pcm(sessionId: string, bytes: ArrayBuffer): Promise<void>;
  captureFailed(sessionId: string): Promise<void>;
  ask(question?: string): Promise<void>;
  /** An empty id means the display the mouse pointer is on. */
  code(displayId: string): Promise<void>;
  explain(displayId: string): Promise<void>;
  pseudocode(): Promise<void>;
  setAutoPaused(paused: boolean): Promise<void>;
  setLocked(locked: boolean): Promise<void>;
  /** The window with the answer alone, or all of it again. */
  setDimmed(dimmed: boolean): Promise<void>;
  /** Makes the interview window this tall, or as tall as it may be for what it shows. */
  fitWindow(height: number, reach: WindowReach): Promise<WindowFit>;
  /** One step more room for answers (1) or less (-1), as Ctrl+Shift+= and Ctrl+Shift+- do. */
  nudgeHeight(direction: 1 | -1): Promise<void>;
  placeWindow(spot: WindowSpot): Promise<void>;
  /** The user has the glass, this tall, by an edge (Windows): the page pulls it, step by step. */
  grabWindow(height: number): Promise<WindowGrab>;
  stageWindow(step: WindowStage): Promise<void>;
  releaseWindow(size: WindowRelease): Promise<WindowFit>;
  /** Whether the mouse is away from the glass: nobody has it by the bar, or is about to. */
  windowAtRest(): Promise<boolean>;
  /** Hides the window; Ctrl+Shift+H brings it back. */
  hide(): Promise<void>;
  /** The wide window of the sign-in, setup and the app's own pages, or the interview window. */
  setWide(open: boolean): Promise<void>;
  setDimLevel(level: number): Promise<void>;
  clearContext(): Promise<void>;
  exportNotes(): Promise<boolean>;
  deleteNotes(): Promise<void>;
  exportDiagnostics(): Promise<boolean>;
  installUpdate(): Promise<void>;
  /** Asks the system to allow hearing the meeting, where it has to be asked. */
  requestAccess(): Promise<void>;
  /** Quits Aced and opens it again. */
  restart(): Promise<void>;
  finishSetup(): Promise<void>;
  /** Opens a page of the website in the system browser. */
  openLink(link: SiteLink): Promise<void>;
  /** Windows: opens the Sound window on Playback, where the meeting's device is chosen. */
  openSoundSettings(): Promise<void>;
  /** Answers one question without listening to anything, to show what an answer looks like. */
  practice(question: string): Promise<void>;
  painted(id: string): void;
  quit(): void;
  onEvent(handler: (event: AppEvent) => void): () => void;
}
