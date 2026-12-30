import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { meetingRecord, summaryFileName, SUMMARY_NO_YOU, SUMMARY_PROMPT } from './summary';

const entry = (label, text) => `[2026-11-25T18:00:05.000Z] ${label}\n${text}\n\n`;
const NOTES =
  'Aced — meeting 3\nStarted 2026-11-25T18:00:00.000Z\n\n' +
  entry('Interviewer', 'Tell me about yourself.') +
  entry('Question 1f2', 'Tell me about yourself.') +
  entry(
    'Answer 1f2 (complete)',
    '• I am a [your role].\n\n[your company] Interviewer\n• Interviewer: part of an answer',
  ) +
  entry('Audio gap', 'Connection interrupted; incomplete turn discarded.') +
  entry('Typed question', 'What is your notice period?') +
  entry('Interviewer', 'Why do you want\nthis job?');

describe('the summary after a call', () => {
  test('is written from what they said, not from the answers Aced suggested', () => {
    const record = meetingRecord(NOTES, 10_000);
    assert.equal(
      record.text,
      'Them: Tell me about yourself.\nThem: What is your notice period?\nThem: Why do you want this job?',
    );
    assert.deepEqual([record.them, record.you, record.cut], [3, 0, false]);
  });
  test('a long meeting keeps its start and its end', () => {
    const long = Array.from({ length: 200 }, (_, i) =>
      entry('Interviewer', `Question number ${i}?`),
    ).join('');
    const record = meetingRecord(long, 1_000);
    assert.ok(record.text.length <= 1_000);
    assert.equal(record.cut, true);
    assert.match(record.text, /^Them: Question number 0\?/);
    assert.match(record.text, /Question number 199\?$/);
    assert.match(record.text, /the middle of the meeting is left out/);
    assert.equal(record.them, 200);
  });
  test('Windows line endings and an empty meeting', () => {
    assert.equal(meetingRecord(NOTES.replace(/\n/g, '\r\n'), 10_000).them, 3);
    assert.deepEqual(meetingRecord('Aced — meeting 1\nStarted now\n\n', 1_000), {
      text: '',
      them: 0,
      you: 0,
      cut: false,
    });
  });
  test('is saved beside the meeting under the same number', () => {
    assert.equal(summaryFileName('/notes/meeting 12.txt'), '/notes/meeting 12 summary.txt');
  });
  test('the user is never judged: Aced does not hear them', () => {
    assert.match(SUMMARY_PROMPT, /Never invent/);
    assert.match(SUMMARY_NO_YOU, /Do not guess how the user did/);
    assert.doesNotMatch(SUMMARY_NO_YOU, /Also hear me/);
  });
});
