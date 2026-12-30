export interface ManagedAccount {
  uid: string;
  email: string;
  tier: 'trial' | 'paid';
  remainingSeconds: number;
  activeSessionId?: string | null;
  trialSeconds?: number;
  paidSeconds?: number;
  paidSessions?: number;
  sessionPacks?: true;
  periodEnd?: number | null;
  plan?: string | null;
  /** The provider of the last purchase; accounts from before 2026-12 may name a former one. */
  provider?: string | null;
  checkoutProvider?: 'razorpay';
  checkoutAvailable?: boolean;
  /** Payment in dollars is open, for buyers abroad. */
  dollars?: boolean;
  renews?: true;
  renewal?: {
    plan: string;
    nextAt: number;
    amount: number;
    currency: 'INR' | 'USD';
    ending?: true;
    cancelling?: true;
  };
  flagged?: boolean;
  billingRevision?: number;
  /** The next interview is one of the free trial: spoken answers, and nothing else of ACED. */
  locked?: boolean;
  /** How full the usage bar of the plan is. What it counts is not said. */
  usage?: { percent: number } | null;
  /** Whether interviews with own keys are paid for. Free while nothing is on sale. */
  ownKeys?: 'paid' | 'due' | 'free';
}
export interface ManagedAdmission {
  sessionId: string;
  lease: string;
  maxEnd: number;
  leaseExpiry: number;
  reservedSeconds: number;
  serverTime: number;
  /** This interview is one of the free trial, whatever the account looked like before. */
  trial?: true;
}
/** What an admission is asked for, when it is not for an interview. */
export type AdmissionPurpose = 'summary';
export interface AuthCredentials {
  idToken: string;
  refreshToken: string;
  expiresAt: number;
  uid: string;
  email: string;
}
export type Mode = 'byok' | 'managed';
/** The most session memory a Managed request carries: it is paid for on every question. */
export const MANAGED_MEMORY_CHARS = 6000;
/** The newest code is sent whole for a question about it, so a request can run past that. */
export const MANAGED_MEMORY_LIMIT = 10000;
export const MANAGED_TRANSCRIPT_LIMIT = 3500;
/** Screenshots one Code request may carry, and their size together, as the service accepts them. */
export const MANAGED_MAX_IMAGES = 3;
export const MANAGED_IMAGES_CHARS = 1_950_000;
/** The most of a meeting one summary is written from. */
export const MANAGED_RECORD_LIMIT = 16_000;
export function requireModeSwitch(stopped: boolean) {
  if (!stopped) throw new Error('Stop the interview before switching mode.');
}
/** Said while the previous answer, cancelled a moment ago, is still being closed. */
export const IN_FLIGHT = 'Request already in flight';
/** The connection broke off. The service itself has refused nothing. */
export class InterruptedError extends Error {
  constructor() {
    super('The connection to ACED was interrupted. Ask again.');
  }
}
async function within<T>(reading: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return reading;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new InterruptedError()), ms);
  });
  try {
    return await Promise.race([reading, silence]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The header with which an app says that it can change what is on screen, and the service that it
 * does. Apps up to 0.2.3 do not send it: they only add text.
 */
export const ANSWERS_HEADER = 'x-aced-answers';
export const ANSWERS_VERSION = '2';
/** What the service sends besides text, under these names. */
export type ManagedEvent = 'text' | 'restart' | 'stage' | 'problem' | 'written' | 'fixed';

export async function readManagedStream(
  response: Response,
  receive: (data: Record<string, unknown>, event: ManagedEvent) => void,
  /** Silent for this long, the connection is taken to be gone. The service gives a sign of life. */
  silenceMs = 0,
) {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Managed service returned HTTP ${response.status}`);
  }
  if (!response.body) throw new Error('Managed service returned no stream.');
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let pending = '',
    event = '',
    done = false;
  try {
    while (!done) {
      const chunk = await within(reader.read(), silenceMs);
      pending += decoder.decode(chunk.value, { stream: !chunk.done });
      let end: number;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end).trimEnd();
        pending = pending.slice(end + 1);
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) {
          const data = JSON.parse(line.slice(5)) as Record<string, unknown>;
          if (event === 'error')
            throw new Error(typeof data.error === 'string' ? data.error : 'Managed stream failed');
          if (event === 'done') done = true;
          else receive(data, (event || 'text') as ManagedEvent);
        }
        if (!line) event = '';
      }
      if (pending.length > 131072) throw new Error('Managed stream frame too large');
      if (chunk.done) break;
    }
    if (!done) throw new InterruptedError();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
