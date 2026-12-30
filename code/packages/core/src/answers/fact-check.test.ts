import { describe, expect, test } from 'vitest';
import { profileSchema } from '../contracts';
import { correctLines, factCheckUser, needsFactCheck } from './fact-check';
import { planAnswer } from './plan';

const profile = profileSchema.parse({
  resume: 'Nurse at St Brigid Hospital for five years, mostly in the emergency department.',
  role: 'Charge Nurse',
  company: 'Eastfield General',
});
const plan = (question: string) => planAnswer({ profile, question, memory: '', transcript: '' });

const WRONG = '• 17 times 23 is 381.\n• 17 times 20 is 340.\n• 17 times 3 is 51, so 391.\n';

describe('what is worth a second look', () => {
  test('a result always, a fact when it has a figure in it', () => {
    expect(needsFactCheck(plan('What is 17 times 23?'), WRONG)).toBe(true);
    expect(needsFactCheck(plan('How many hotels are there in London?'), '• A lot.')).toBe(true);
    expect(needsFactCheck(plan('When did the war end?'), '• It ended in 1945.\n')).toBe(true);
    expect(needsFactCheck(plan('What is empathy?'), '• It is feeling with someone.\n')).toBe(false);
    expect(needsFactCheck(plan('How do you plan a shift?'), '• 1. I look at the list.\n')).toBe(
      false,
    );
  });
  test('a guarantee always, with or without a figure', () => {
    const turn = 'How do you make sure that a patient never gets the wrong medication?';
    expect(needsFactCheck(plan(turn), '• I scan the wristband every time.\n')).toBe(true);
  });
  test('never what the user says about themselves, small talk, or an empty answer', () => {
    for (const turn of ['Tell me about yourself.', 'Why should we hire you?', 'Sell me this pen.'])
      expect(needsFactCheck(plan(turn), '• I have 5 years behind me.\n'), turn).toBe(false);
    expect(needsFactCheck(plan('What is 17 times 23?'), ' ')).toBe(false);
    expect(needsFactCheck(plan('How are you?'), '• 100%.')).toBe(false);
  });
});

describe('what the check may change', () => {
  test('the line it names, in place and marked, and nothing else', () => {
    expect(correctLines(WRONG, '1: 17 times 23 is 391.')).toEqual({
      text: '• Corrected: 17 times 23 is 391.\n• 17 times 20 is 340.\n• 17 times 3 is 51, so 391.\n',
      changed: [0],
    });
    expect(correctLines(WRONG, 'Line 2: • 17 times 20 is 340, plus 51.')?.changed).toEqual([1]);
  });
  test('nothing when it agrees, is unsure, or talks about the answer', () => {
    for (const reply of [
      'OK',
      'ok.',
      '',
      'The answer is mostly right.',
      '1: OK',
      '1: The answer should be 391.',
      '1: This is correct.',
      '9: 17 times 23 is 391.',
      '1: 17 times 23 is 381',
      `1: ${'very '.repeat(100)}long.`,
    ])
      expect(correctLines(WRONG, reply), reply).toBeNull();
  });
  test('the sign between two figures can be all that was wrong', () => {
    for (const [said, right] of [
      ['It holds when n < 5.', 'It holds when n > 5.'],
      ['The error is ≤ 2 percent.', 'The error is ≥ 2 percent.'],
      ['It costs ₹500.', 'It costs €500.'],
      ['The change is 5 points.', 'The change is -5 points.'],
    ] as const)
      expect(correctLines(`• ${said}`, `1: ${right}`)?.text, said).toBe(`• Corrected: ${right}`);
  });
  test('another dash or space is no correction', () => {
    for (const [said, again] of [
      ['It takes 3–5 days.', 'It takes 3-5 days.'],
      ['A follow‑up takes 2 days.', 'A follow-up takes 2 days'],
      ['17 × 23 is 391.', '17x23 is 391.'],
      ['Yes – it takes 2 days.', 'Yes, it takes 2 days.'],
    ] as const)
      expect(correctLines(`• ${said}`, `1: ${again}`), said).toBeNull();
  });
  test('a blank stays with the user', () => {
    expect(correctLines('• I led [number] people.', '1: I led 12 people.')).toBeNull();
  });
  test('it is shown the question, what was said before, and numbered lines', () => {
    const user = factCheckUser('Are you sure?', 'Asked: 17 times 23\n• 391.', '• Yes.\n\n• 391.\n');
    expect(user).toBe(
      'SAID BEFORE:\nAsked: 17 times 23\n• 391.\n\nQUESTION:\nAre you sure?\n\nANSWER:\n1. Yes.\n3. 391.',
    );
    expect(factCheckUser('Why?', '', '• So.')).not.toContain('SAID BEFORE');
  });
});
