/**
 * The sound of the call that has no final words yet, in memory only. When the connection to Deepgram
 * breaks, all of it goes out again on the next one, together with what was said in the meantime: a
 * question that was asked just then comes late, but it is not lost.
 *
 * Deepgram takes sound at up to 1.25 times its own speed, so ten seconds behind would take forty to
 * make up for. But most of a call is silence, above all while the user is speaking. So while it
 * catches up a silence is cut short, and that is usually all it takes.
 */

/** 16,000 samples of two bytes in a second, one channel. */
const BYTES_PER_MS = 32;
/** What is kept at most, which is also what Deepgram advises. */
const KEEP_MS = 60_000;
/** Of speech no more than this: with more to make up for, the next answers would all come late. */
const KEEP_SPEECH_MS = 20_000;
/** The fastest that Deepgram takes sound. */
const CATCH_UP = 1.25;
/** Goes out at once on a new connection. */
const HEAD_START_MS = 400;
/** Less than this is not worth catching up on: it goes out as it is. */
const SOON_THERE_MS = 300;
/** What is left of a silence: Deepgram needs a second of it to tell that they have finished. */
const SILENCE_MS = 1_200;
/** The end of a silence is sent too, because words begin softly. */
const RUN_UP_MS = 200;
/**
 * No louder than this is silence, or than a small part of the loudest in a call that is turned down:
 * the root mean square of the samples, of which speech has hundreds or thousands.
 */
const SILENT = 30;
const SILENT_PART = 0.05;
/** The loudest is forgotten this slowly, frame by frame: by half in about ten minutes. */
const FORGET = 0.99998;
/** So much sound that is no silence means that something was said. */
const SPOKEN_MS = 200;

interface Frame {
  bytes: ArrayBuffer;
  ms: number;
  /** When it was played. */
  at: number;
  level: number;
  /** Where it ends in the stream of the present connection, once that has got it. */
  end?: number;
}

function loudness(bytes: ArrayBuffer): number {
  const samples = new Int16Array(bytes);
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

export class KeptSound {
  private frames: Frame[] = [];
  /** How many of them the present connection has got, and how long its stream is. */
  private sent = 0;
  private streamMs = 0;
  private openedAt = 0;
  /** How long it has been silent at the end of that stream. */
  private silence = 0;
  private loudest = 0;
  private behind = false;

  /** False when speech that nobody has heard had to be let go: it is too long ago. */
  add(bytes: ArrayBuffer, at: number): boolean {
    const level = loudness(bytes);
    this.loudest = Math.max(level, this.loudest * FORGET);
    this.frames.push({ bytes, ms: bytes.byteLength / BYTES_PER_MS, at, level });
    const old = this.frames.findIndex((frame) => at - frame.at <= KEEP_MS);
    return this.letGo(old);
  }

  /** There is a new connection, which has got nothing yet. False like above: it is too much. */
  restart(now: number): boolean {
    for (const frame of this.frames) frame.end = undefined;
    this.sent = 0;
    this.streamMs = 0;
    this.silence = 0;
    this.openedAt = now;
    let speech = 0;
    const last = this.frames.findLastIndex(
      (frame) => !this.isSilent(frame) && (speech += frame.ms) > KEEP_SPEECH_MS,
    );
    const whole = this.letGo(last + 1);
    this.behind = this.frames.reduce((sum, { ms }) => sum + ms, 0) > SOON_THERE_MS;
    return whole;
  }

  /** What can go out now. */
  take(now: number): ArrayBuffer[] {
    const ready: ArrayBuffer[] = [];
    const most = (now - this.openedAt) * CATCH_UP + HEAD_START_MS;
    for (; this.sent < this.frames.length; this.sent += 1) {
      const frame = this.frames[this.sent]!;
      const silent = this.isSilent(frame);
      if (this.behind) {
        if (silent && this.silence >= SILENCE_MS && this.staysSilent()) {
          frame.end = this.streamMs;
          continue;
        }
        if (this.streamMs + frame.ms > most) return ready;
      }
      this.streamMs += frame.ms;
      this.silence = silent ? this.silence + frame.ms : 0;
      frame.end = this.streamMs;
      ready.push(frame.bytes);
    }
    this.behind = false;
    return ready;
  }

  /** Up to here (in ms of the present stream) all words are final. */
  heard(until: number) {
    const next = this.frames.findIndex(({ end }) => end === undefined || end > until + 1);
    this.letGo(next < 0 ? this.frames.length : next);
  }

  /** When this point of the present stream was played. */
  playedAt(ms: number): number | undefined {
    return this.frames.find(({ end }) => end !== undefined && end >= ms - 1)?.at;
  }

  /** It is sending what was said before, not yet what is being said. */
  get isBehind(): boolean {
    return this.behind;
  }
  /** Something was said that has no final words yet. */
  get hasUnheard(): boolean {
    let spoken = 0;
    return this.frames.some((frame) => !this.isSilent(frame) && (spoken += frame.ms) >= SPOKEN_MS);
  }

  /** Forgets the oldest. False when there was speech in it that this connection has not got. */
  private letGo(count: number): boolean {
    if (count <= 0) return true;
    const gone = this.frames.splice(0, count);
    this.sent = Math.max(0, this.sent - count);
    return !gone.some((frame) => frame.end === undefined && !this.isSilent(frame));
  }
  private isSilent({ level }: Frame): boolean {
    return level <= Math.min(SILENT, this.loudest * SILENT_PART);
  }
  private staysSilent(): boolean {
    let ahead = 0;
    for (let index = this.sent + 1; ahead < RUN_UP_MS; index += 1) {
      const frame = this.frames[index];
      if (!frame || !this.isSilent(frame)) return false;
      ahead += frame.ms;
    }
    return true;
  }
}
