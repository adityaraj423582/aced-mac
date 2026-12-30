import { byId, make } from '../shared/dom';

/** Bars in the line that listens, and the sound they reach back over from the middle one. */
const WAVE = 19;
const STEP_MS = 42;
/** The quietest and the loudest a voice in a call is, in decibels below full scale. */
const QUIET = -54;
const LOUD = -16;
/** Below this, nothing is being said. */
const SILENCE = 0.02;
/** Thirty times a second is as smooth as it looks, for half the work beside a call. */
const PACE_MS = 30;

/** How loud one piece of the call's sound is: 0 is silence, 1 is as loud as a voice gets. */
export function loudness(samples: Int16Array): number {
  let sum = 0;
  for (const value of samples) sum += value * value;
  const level = 10 * Math.log10(sum / (samples.length || 1) / 32768 ** 2 + 1e-12);
  return Math.min(1, Math.max(0, (level - QUIET) / (LOUD - QUIET)));
}

/**
 * ACED's ear: bars that move with the real sound of the call, from the middle outwards. In silence
 * they are a row of dots, and nothing is worked out.
 */
export function createEar() {
  const wave = byId('wave');
  wave.replaceChildren(...Array.from({ length: WAVE }, () => make('i')));
  const groups = [byId('ear'), wave].map((node, group) => {
    const bars = [...node.children] as HTMLElement[];
    /** A dot as high as it is wide (glass.css). */
    const dot = 2 / (group ? 18 : 12);
    const middle = (bars.length - 1) / 2;
    return bars.map((bar, at) => {
      const away = Math.abs(at - middle);
      // Lower towards both ends, and no two neighbours quite alike.
      const most = Math.cos((away / (middle + 1)) * 1.35) * (at % 2 ? 0.86 : 1);
      return { bar, away, dot, most: (1 - dot) * most };
    });
  });
  /** How loud it is now, and before that, one for every STEP_MS. */
  const past = new Array<number>(Math.ceil(WAVE / 2) + 3).fill(0);
  let target = 0;
  let level = 0;
  let part = 0;
  let last = 0;
  let frame = 0;

  function tick(now: number) {
    if (last && now - last < PACE_MS) {
      frame = requestAnimationFrame(tick);
      return;
    }
    const ms = last ? Math.min(now - last, 100) : PACE_MS;
    last = now;
    // Up at once, as a voice does; down more slowly, as it is heard.
    level += (target - level) * (1 - Math.exp(-ms / (target > level ? 26 : 120)));
    part += ms / STEP_MS;
    while (part >= 1) {
      part -= 1;
      past.pop();
      past.unshift(level);
    }
    past[0] = level;
    for (const group of groups)
      for (const { bar, away, dot, most } of group) {
        const at = away && away + 1 - part;
        const from = Math.floor(at);
        const a = past[from] ?? 0;
        const heard = a + ((past[from + 1] ?? 0) - a) * (at - from);
        bar.style.transform = `scaleY(${(dot + heard * most).toFixed(3)})`;
      }
    if (past.every((value) => value < SILENCE) && target < SILENCE) {
      frame = 0;
      last = 0;
      set(false);
    } else frame = requestAnimationFrame(tick);
  }
  function set(sounding: boolean) {
    for (const id of ['ear', 'wave']) byId(id).toggleAttribute('data-sounding', sounding);
    if (!sounding) for (const { bar } of groups.flat()) bar.style.transform = '';
  }
  return {
    /** The next piece of the call's sound was this loud. */
    hear(loud: number) {
      target = loud;
      if (frame || loud < SILENCE) return;
      set(true);
      frame = requestAnimationFrame(tick);
    },
  };
}
