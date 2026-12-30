import type { AnswerKind } from '@aced/core';
import {
  blocksOf,
  changedLines,
  piecesOf,
  tokensOf,
  toneOf,
  type Block,
  type Mark,
} from './answer-text';
import { make } from '../shared/dom';

/** What the second look said, in front of its line. */
const MARKS: Record<Mark, string> = { fixed: 'Corrected', doubt: 'Not in your resume' };

/** One part of an answer on screen, and what it shows, so that only what changed is drawn. */
interface Part {
  look: string;
  node: HTMLElement;
  /** Its words, or its lines of code. */
  pieces: { text: string; node: HTMLElement }[];
}
/** A question with its answer. */
interface Turn {
  id: string;
  kind: AnswerKind;
  question: string;
  /** What the problem on the screen is called, once the answer has said it. */
  title: string;
  text: string;
  node: HTMLElement;
  parts: Part[];
  /** The lines of its code that a check has changed, counted through all of it. */
  changed?: Set<number>;
}
/** What a part looks like; when that changes it is made anew. */
const lookOf = (block: Block) =>
  block.type === 'label'
    ? `label ${block.label}`
    : block.type === 'code'
      ? 'code'
      : `${block.type} ${block.mark ?? ''}`;
const codeOf = ({ text, kind }: Turn) =>
  blocksOf(text, kind).flatMap((block) => (block.type === 'code' ? block.lines : []));
/** Whether there is something to read: the name of a problem alone is no answer yet. */
const says = ({ text, kind }: Turn) => blocksOf(text, kind).some(({ type }) => type !== 'title');
/** Earlier answers stay within reach, up to this many. */
const MOST_TURNS = 60;

/**
 * The answers of an interview, one at a time: the newest, or an earlier one the user went back to.
 * The line to say first stands apart, points follow, and code is set as code. Words come in as
 * they arrive and never move once they are there.
 */
export class AnswerBox {
  private turns: Turn[] = [];
  private at = -1;
  /** The answer that is coming, until its first words are here. What is on screen stays till then. */
  private coming: Turn | null = null;
  private id = '';
  private locked = false;
  private frame = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private box: HTMLElement,
    private on: {
      /** The first words of an answer are on screen. */
      painted?: (id: string) => void;
      /** Another question or answer shows, or none. */
      turned?: () => void;
      /** The problem of the answer that shows has a name now. */
      titled?: () => void;
    } = {},
  ) {}

  setLocked(locked: boolean) {
    this.locked = locked;
    this.box.dataset.locked = String(locked);
  }
  isCurrent(id: string) {
    return id === this.id;
  }
  get empty() {
    return this.at < 0;
  }
  get count() {
    return this.turns.length;
  }
  /** Which one shows, from 1. */
  get place() {
    return this.at + 1;
  }
  /** The id of the answer that shows. */
  get shown() {
    return this.turns[this.at]?.id ?? '';
  }
  get question() {
    const turn = this.turns[this.at];
    return turn?.title || (turn?.question ?? '');
  }
  get kind(): AnswerKind | undefined {
    return this.turns[this.at]?.kind;
  }

  /** The answer that is coming. */
  expect(id: string, kind: AnswerKind, question = '') {
    if (this.locked) return;
    this.id = id;
    const node = make('div', 'turn');
    this.coming = { id, kind, question, title: '', text: '', node, parts: [] };
  }
  /** True when these were the first words of the answer. */
  push(id: string, text: string): boolean {
    if (id !== this.id) return false;
    if (this.locked) {
      // Frozen halfway: what follows would leave a hole, so the rest of this answer is let go.
      this.id = '';
      this.coming = null;
      return false;
    }
    const turn = this.coming ?? this.turns.at(-1);
    if (!turn || turn.id !== id) return false;
    turn.text += text;
    const first = this.coming !== null && says(turn);
    if (first) {
      this.coming = null;
      this.turns.push(turn);
      if (this.turns.length > MOST_TURNS) this.turns.shift();
      this.show(this.turns.length - 1);
      this.draw(turn);
      requestAnimationFrame(() => setTimeout(() => this.on.painted?.(id), 0));
    } else if (!this.coming) this.soon(turn);
    return first;
  }
  /** It is being written again from the top. */
  restart(id: string) {
    if (id !== this.id || this.locked) return;
    const turn = this.coming ?? this.turns.at(-1);
    if (!turn || turn.id !== id) return;
    turn.text = '';
    // Nothing of it is on screen yet: what shows is the answer before, and it stays.
    if (!this.coming) this.draw(turn);
  }
  /** Nothing more is coming: the last words are drawn now, not with the next frame. */
  end(id: string) {
    const turn = this.turns.at(-1);
    if (turn?.id === id) this.draw(turn);
  }
  /**
   * A check has put this answer right, which can also be an earlier one, or one that is held: only
   * what changed is drawn again. True when it is the one that shows.
   */
  fix(id: string, text: string): boolean {
    const turn = this.turns.find((each) => each.id === id);
    if (!turn) return false;
    const before = codeOf(turn);
    turn.text = text;
    turn.changed = before.length ? changedLines(before, codeOf(turn)) : undefined;
    this.draw(turn);
    return id === this.shown;
  }
  clear() {
    this.cancel();
    this.id = '';
    this.coming = null;
    this.turns = [];
    this.at = -1;
    this.box.replaceChildren();
    this.on.turned?.();
  }
  /** One answer back (-1) or on (1). */
  step(direction: number) {
    const next = Math.min(this.turns.length - 1, Math.max(0, this.at + direction));
    if (this.turns.length && next !== this.at) this.show(next);
  }

  private show(at: number) {
    const turn = this.turns[at];
    if (!turn) return;
    this.at = at;
    this.draw(turn);
    this.box.replaceChildren(turn.node);
    this.on.turned?.();
  }
  /** At most once a frame, however fast the words arrive; also while the window is hidden. */
  private soon(turn: Turn) {
    if (this.frame) return;
    const draw = () => {
      this.cancel();
      this.draw(turn);
    };
    this.frame = requestAnimationFrame(draw);
    this.timer = setTimeout(draw, 150);
  }
  private cancel() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.frame = 0;
  }

  private draw(turn: Turn) {
    this.cancel();
    const blocks = blocksOf(turn.text, turn.kind);
    const title = blocks[0]?.type === 'title' ? blocks.shift() : undefined;
    for (const part of turn.parts.splice(blocks.length)) part.node.remove();
    let line = 0;
    blocks.forEach((block, index) => {
      let part = turn.parts[index];
      // What a part is can still change while its first characters arrive.
      if (part?.look !== lookOf(block)) {
        const fresh = this.part(block);
        if (part) part.node.replaceWith(fresh.node);
        else turn.node.append(fresh.node);
        turn.parts[index] = part = fresh;
      }
      if (block.type !== 'code') return this.drawWords(part, block.text);
      this.drawCode(part, block.lines);
      for (const { node } of part.pieces)
        node.classList.toggle('is-new', turn.changed?.has(line++) ?? false);
    });
    if (title?.type !== 'title' || title.text === turn.title) return;
    turn.title = title.text;
    if (turn.id === this.shown) this.on.titled?.();
  }
  private part(block: Block): Part {
    const names = {
      title: 'ln hd',
      first: 'ln say-first',
      point: 'ln pt',
      text: 'ln',
      head: 'ln hd',
      label: 'ln lb',
      code: 'code',
    };
    const node = make('div', names[block.type]);
    if (block.type === 'label') node.append(make('b', '', block.label), ' ');
    else if (block.type !== 'code' && block.mark)
      node.append(make('b', `mk is-${block.mark}`, MARKS[block.mark]), ' ');
    return { look: lookOf(block), node, pieces: [] };
  }
  private drawWords(part: Part, text: string) {
    this.sync(part, piecesOf(text), (word) => {
      const blank = word.startsWith('[') && word.endsWith(']');
      const key = /^([^*]*)\*\*(.+?)\*\*(.*)$/.exec(word);
      const node = make('span', word.trim() ? 'w' : '', blank ? word.slice(1, -1) : word);
      if (blank) node.classList.add('blank');
      else if (key) node.replaceChildren(key[1]!, make('span', 'key', key[2]), key[3]!);
      else if (toneOf(word)) {
        // The figure stands out, the full stop after it does not.
        const [end] = /[.,;:!?)\]"'”’]*$/.exec(word)!;
        node.replaceChildren(make('span', 'figure', word.slice(0, word.length - end.length)), end);
      }
      return node;
    });
  }
  private drawCode(part: Part, lines: string[]) {
    this.sync(part, lines, (line) => {
      const node = make('div', 'cl');
      // A long line goes on under itself, one step in.
      node.style.setProperty('--in', String(/^ */.exec(line.replace(/\t/g, '    '))![0].length));
      node.append(
        ...tokensOf(line.trimStart() || '\u200b').map(([kind, piece]) =>
          kind ? make('span', kind, piece) : document.createTextNode(piece),
        ),
      );
      return node;
    });
  }
  /** Draws the pieces that are new or changed; those before them are left alone. */
  private sync(part: Part, texts: readonly string[], draw: (text: string) => HTMLElement) {
    let from = 0;
    while (from < part.pieces.length && part.pieces[from]!.text === texts[from]) from += 1;
    const changed = part.pieces.splice(from);
    texts.slice(from).forEach((text, index) => {
      const node = draw(text);
      // The rest of a word that was half there: it is on screen already and does not come in again.
      if (index < changed.length) node.classList.add('is-here');
      part.node.append(node);
      part.pieces.push({ text, node });
    });
    for (const { node } of changed) node.remove();
  }
}
