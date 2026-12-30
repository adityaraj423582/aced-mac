import WebSocket from 'ws';
import { ENDPOINTING_MS, UTTERANCE_END_MS, type Hearing, type Language } from '@aced/core';
import { KeptSound } from './kept-sound';

export type SpeechEvent =
  | {
      type: 'transcript';
      text: string;
      final: boolean;
      speechFinal: boolean;
      sourceEndSeconds?: number;
    }
  | { type: 'end'; lastWordEnd?: number }
  | { type: 'activity' };

/** What Deepgram sends. Its seconds count from the beginning of the connection. */
export interface SpeechResult {
  type?: string;
  channel_index?: number[];
  channel?: { alternatives?: { transcript?: string; words?: { end?: number }[] }[] } | number[];
  is_final?: boolean;
  speech_final?: boolean;
  start?: number;
  duration?: number;
  last_word_end?: number;
}

/** Up to which second everything is final now, silence included. */
export function finalUntil(data: SpeechResult): number | undefined {
  if (data.type !== 'Results' || data.is_final !== true || Array.isArray(data.channel)) return;
  const { start, duration } = data;
  if (typeof start === 'number' && typeof duration === 'number') return start + duration;
  return data.channel?.alternatives?.[0]?.words?.at(-1)?.end;
}

export function decodeSpeech(data: SpeechResult): SpeechEvent | null {
  if (data.type === 'UtteranceEnd' || data.type === 'SpeechStarted') {
    if (Array.isArray(data.channel) && data.channel[0] !== 0) return null;
    return data.type === 'UtteranceEnd'
      ? { type: 'end', lastWordEnd: data.last_word_end }
      : { type: 'activity' };
  }
  if (data.type !== 'Results' || data.channel_index?.[0] !== 0 || Array.isArray(data.channel))
    return null;
  const text = data.channel?.alternatives?.[0]?.transcript?.trim();
  // Deepgram can put speech_final on an EMPTY final: the words went out in the previous one.
  // Dropping it loses the end of speech.
  if (!text) return data.is_final === true && data.speech_final === true ? { type: 'end' } : null;
  return {
    type: 'transcript',
    text: text.slice(0, 12000),
    final: data.is_final === true,
    speechFinal: data.is_final === true && data.speech_final === true,
    sourceEndSeconds: data.channel?.alternatives?.[0]?.words?.at(-1)?.end,
  };
}

/** The company's answer will not change by asking again. */
class Refused extends Error {}

function refusal(status: number, managed: boolean): Error {
  if (!managed && (status === 401 || status === 403))
    return new Refused('Deepgram did not accept the key. Check it in Keys (role: Member).');
  if (!managed && status === 402) return new Refused('Your Deepgram account has no credit left.');
  return new Error(`Transcription is not available right now (HTTP ${status}).`);
}

/** Waits before each further attempt to connect when a session starts. */
const START_RETRY_MS = [400, 1200];
/** Waits before each attempt after a drop: the first one is made at once. */
const RECONNECT_MS = [0, 500, 1000, 2000, 3000];
/** So long after a drop it is given up. */
const GIVE_UP_MS = 120_000;
/** A connection that lasted this long was a good one: the next drop starts counting afresh. */
const STABLE_MS = 10_000;

/**
 * Unsent sound, in bytes, after which the connection is replaced: ten seconds at 32,000 a second.
 * A pause in this process or the network arrives as a burst, which is normal and catches up.
 */
const MAX_UNSENT_BYTES = 320_000;
/** A connection that was not closed by the other side but got lost. */
const LOST = 1006;
/** Another pass may help: this one is not accepted, or its account has nothing left or is full. */
const TURNED_AWAY = [401, 402, 403, 429];
/** How often the connection is asked for a sign of life, and how often it may give none. */
const PING_MS = 2_000;
const UNANSWERED = 2;

export type SpeechPass = (
  /** The one it has was refused. */
  refused: boolean,
) => Promise<{ key: string; scheme: 'Bearer'; websocket?: string }>;

export interface DeepgramOptions {
  key: string;
  language: Language;
  /** In place of the key, a pass for a short time. */
  credential?: SpeechPass;
  /** Names and terms to expect; word-list.ts keeps them inside what Deepgram accepts. */
  words?: string[];
  onSpeech: (event: SpeechEvent) => void;
  onStatus: (text: string, hearing?: Hearing) => void;
  /** Something was said that could not be heard yet (true), or all of it has been now. */
  onBehind: (behind: boolean) => void;
  /** Some of it is lost for good. Called once for each break. */
  onGap: () => void;
  onFatal: () => void;
}

export class Deepgram {
  private sound = new KeptSound();
  private socket: WebSocket | null = null;
  private keepAlive?: ReturnType<typeof setInterval>;
  private retry?: ReturnType<typeof setTimeout>;
  private attempts = 0;
  private brokenAt = 0;
  private refused = false;
  private behind = false;
  private lost = false;
  /** Of the call before the connection came back, too much was said to make up for it. */
  private missing = false;
  private stopped = false;
  constructor(private options: DeepgramOptions) {}

  /** When this second of the stream was played. */
  sourceEndAt(seconds?: number) {
    return seconds === undefined ? undefined : this.sound.playedAt(seconds * 1000);
  }

  async start(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const abort = () => this.stop();
    signal.addEventListener('abort', abort, { once: true });
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await this.open();
          return;
        } catch (error) {
          const delay = START_RETRY_MS[attempt];
          if (error instanceof Refused || this.stopped || delay === undefined) throw error;
          this.options.onStatus('Still connecting. Check your internet connection.', 'connecting');
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    } catch (error) {
      this.stop();
      signal.removeEventListener('abort', abort);
      throw error;
    }
  }

  private async open(): Promise<void> {
    const { key, language, words = [], onSpeech, onStatus } = this.options;
    if (this.stopped) throw new Error('Cancelled');
    const credential = (await this.options.credential?.(this.refused)) ?? null;
    if (this.stopped) throw new Error('Cancelled');
    const url = new URL(credential?.websocket ?? 'wss://api.deepgram.com/v1/listen');
    const params = {
      model: 'nova-3',
      language,
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      interim_results: 'true',
      punctuate: 'true',
      smart_format: 'true',
      endpointing: String(ENDPOINTING_MS),
      utterance_end_ms: String(UTTERANCE_END_MS),
      vad_events: 'true',
    };
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    for (const word of words) url.searchParams.append('keyterm', word);
    const socket = new WebSocket(url, {
      headers: { Authorization: `${credential?.scheme ?? 'Token'} ${credential?.key ?? key}` },
      handshakeTimeout: 8000,
      maxPayload: 262144,
    });
    this.socket = socket;
    return new Promise((resolve, reject) => {
      let opened = false;
      let openedAt = 0;
      /** How often it was asked for a sign of life since the last one, if it gives any at all. */
      let asked = 0;
      let answers = false;
      const timer = setTimeout(() => {
        socket.terminate();
        reject(new Error('Deepgram connection timed out.'));
      }, 8500);
      socket.on('open', () => {
        clearTimeout(timer);
        if (this.stopped || this.socket !== socket) {
          socket.terminate();
          reject(new Error('Cancelled'));
          return;
        }
        opened = true;
        openedAt = performance.now();
        this.refused = false;
        if (!this.sound.restart(openedAt)) this.gap();
        this.missing = this.lost;
        this.lost = false;
        onStatus(
          this.missing
            ? 'Part of the call is missing: the connection was gone too long.'
            : this.sound.isBehind
              ? 'Catching up on what was said.'
              : '',
          'listening',
        );
        clearInterval(this.keepAlive);
        this.keepAlive = setInterval(() => {
          if (socket.readyState !== WebSocket.OPEN) return;
          // A network can go without a word, and it takes long until that is an error.
          if (answers && asked >= UNANSWERED) return socket.terminate();
          asked += 1;
          socket.ping();
          socket.send(JSON.stringify({ type: 'KeepAlive' }));
        }, PING_MS);
        this.pass(openedAt);
        resolve();
      });
      socket.on('pong', () => {
        answers = true;
        asked = 0;
      });
      socket.on('message', (raw) => {
        if (this.stopped || this.socket !== socket) return;
        asked = 0;
        try {
          const data = JSON.parse(raw.toString()) as SpeechResult;
          const event = decodeSpeech(data);
          if (event) onSpeech(event);
          const until = finalUntil(data);
          if (until !== undefined) this.sound.heard(until * 1000);
        } catch {
          onStatus('A few words could not be read.');
        }
      });
      socket.on('unexpected-response', (request, response) => {
        clearTimeout(timer);
        request.destroy();
        const status = response.statusCode ?? 0;
        this.refused = TURNED_AWAY.includes(status);
        reject(refusal(status, credential !== null));
      });
      socket.on('error', () => {
        if (!opened) {
          clearTimeout(timer);
          reject(new Error('Deepgram could not connect. Check your internet connection.'));
        }
      });
      socket.on('close', (code) => {
        clearTimeout(timer);
        if (!opened) {
          reject(new Error('Deepgram closed the connection before it was ready.'));
          return;
        }
        if (this.stopped || this.socket !== socket) return;
        this.socket = null;
        clearInterval(this.keepAlive);
        const now = performance.now();
        // Let in and shown out again.
        this.refused = code !== LOST && now - openedAt < STABLE_MS;
        if (now - openedAt > STABLE_MS || !this.brokenAt) {
          this.attempts = 0;
          this.brokenAt = now;
        }
        this.waitForRest();
        this.reconnect();
      });
    });
  }

  private reconnect() {
    if (this.stopped) return;
    const { onStatus, onFatal } = this.options;
    if (performance.now() - this.brokenAt > GIVE_UP_MS) {
      onStatus('The connection was lost. Start the interview again.');
      onFatal();
      return;
    }
    onStatus('The connection dropped. ACED catches up as soon as it is back.', 'reconnecting');
    this.retry = setTimeout(
      () => {
        void this.open().catch((error) => {
          if (!(error instanceof Refused)) return this.reconnect();
          onStatus(error.message);
          onFatal();
        });
      },
      RECONNECT_MS[Math.min(this.attempts, RECONNECT_MS.length - 1)],
    );
    this.attempts += 1;
  }

  send(bytes: ArrayBuffer) {
    if (this.stopped) return;
    const now = performance.now();
    if (!this.sound.add(bytes, now)) this.gap();
    this.pass(now);
  }
  /** Asks for the last words now instead of after the next pause. */
  finish() {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify({ type: 'Finalize' }));
  }
  private gap() {
    if (this.lost) return;
    this.lost = true;
    this.options.onGap();
  }
  /** Passes on what can go out now. */
  private pass(now: number) {
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) return this.waitForRest();
    if (socket.bufferedAmount > MAX_UNSENT_BYTES) return socket.terminate();
    const late = this.sound.isBehind;
    for (const bytes of this.sound.take(now)) socket.send(Buffer.from(bytes));
    if (this.sound.isBehind) return;
    if (late && !this.missing) this.options.onStatus('');
    if (this.behind) this.options.onBehind((this.behind = false));
  }
  /** Nobody may take for finished what was not all heard. */
  private waitForRest() {
    if (this.behind || !this.sound.hasUnheard) return;
    this.options.onBehind((this.behind = true));
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.keepAlive);
    const socket = this.socket;
    this.socket = null;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'CloseStream' }));
      socket.close();
      const timer = setTimeout(() => socket.terminate(), 1000);
      timer.unref();
    } else socket?.terminate();
    this.options = { ...this.options, key: '' };
  }
}
