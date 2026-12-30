import { byId } from '../shared/dom';

/** One moment: which line of the list it belongs to, where the pointer is, and what it has done. */
type Beat = {
  ms: number;
  line: 0 | 1 | 2;
  at: 'away' | 'headphones' | 'device' | 'calls';
  menu?: boolean;
  /** Chosen so far: for sound, and for calls. */
  chosen: 0 | 1 | 2;
};
const BEATS: readonly Beat[] = [
  { ms: 2300, line: 0, at: 'away', chosen: 0 },
  { ms: 1000, line: 1, at: 'headphones', chosen: 0 },
  { ms: 1400, line: 1, at: 'headphones', menu: true, chosen: 0 },
  { ms: 1200, line: 2, at: 'device', menu: true, chosen: 0 },
  { ms: 1300, line: 2, at: 'device', chosen: 1 },
  { ms: 800, line: 2, at: 'headphones', chosen: 1 },
  { ms: 900, line: 2, at: 'headphones', menu: true, chosen: 1 },
  { ms: 1300, line: 2, at: 'calls', menu: true, chosen: 1 },
  { ms: 3800, line: 2, at: 'calls', chosen: 2 },
];
/** Where the pointer's tip is then, in the drawn window. */
const SPOTS: Record<Beat['at'], [number, number]> = {
  away: [318, 330],
  headphones: [132, 212],
  device: [232, 281],
  calls: [248, 304],
};
/** What Windows writes under each of the two after every choice. */
const STANDS = {
  speakers: ['Default Device', 'Default Communications Device', 'Ready'],
  headphones: ['Ready', 'Default Device', 'Default Device'],
} as const;

/**
 * The step about Windows sound, done once in front of the user: the window opens, somebody
 * right-clicks their headphones and chooses both entries. The list beside it is lit in time with it.
 */
export function createSoundDemo() {
  const sound = document.querySelector<HTMLElement>('.w-sound')!;
  const lines = [...byId('sound-win').children];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let timer = 0;

  function show({ line, at, menu, chosen }: Beat) {
    const [x, y] = SPOTS[at];
    sound.style.setProperty('--x', `${x}px`);
    sound.style.setProperty('--y', `${y}px`);
    sound.dataset.at = at;
    sound.toggleAttribute('data-menu', !!menu);
    for (const name of ['speakers', 'headphones'] as const) {
      const device = sound.querySelector<HTMLElement>(`[data-dev="${name}"]`)!;
      const stands = STANDS[name][chosen]!;
      device.dataset.is = stands;
      device.querySelector('em')!.textContent = stands;
    }
    lines.forEach((item, index) => item.toggleAttribute('data-next', index === line));
  }
  function from(index: number) {
    const beat = BEATS[index]!;
    show(beat);
    timer = window.setTimeout(() => from((index + 1) % BEATS.length), beat.ms);
  }

  return {
    play() {
      if (timer) return;
      // Without movement: the menu with the first of the two, and the list at its start.
      if (still.matches) return show({ ...BEATS[3]!, line: 0 });
      from(0);
    },
    stop() {
      window.clearTimeout(timer);
      timer = 0;
    },
  };
}
