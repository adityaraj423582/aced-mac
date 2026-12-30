import assert from 'node:assert/strict';
import { describe, test as it } from 'vitest';
import { markUnsupported, needsClaimCheck, numbered, UNSUPPORTED_LINE } from './claim-check';
import { profileCovers } from './question-kinds';

const ANSWER = [
  '• I have limited hands‑on experience with LightGBM, mainly using it for quick prototyping of models.',
  '• Most of my production work relied on C++ cores and Python research.',
  '• At Oxford Algorithms and Norvik I built systematic strategies using custom gradient‑boosting implementations and Bayesian methods.',
  '• I would evaluate it against our existing pipelines first.',
].join('\n');

describe('checking an answer about the user against their profile', () => {
  it('only an answer that claims something about the user is checked', () => {
    assert.equal(needsClaimCheck(ANSWER), true);
    assert.equal(
      needsClaimCheck('• I would use gradient boosting.\n• The key is to avoid look-ahead bias.'),
      false,
    );
    assert.equal(needsClaimCheck('• I have [number] years of experience with [tool].'), false);
    assert.equal(
      needsClaimCheck('• A debit increases an asset account.\n• Credits go on the right.'),
      false,
    );
  });

  it('the checker sees the answer as numbered lines', () => {
    assert.match(numbered(ANSWER), /^1\. I have limited[\s\S]*\n4\. I would evaluate/);
  });

  it('what the profile does not say is marked, in place when it is a few words', () => {
    // What the small model really replied for this answer.
    const reply =
      '1: I have limited hands‑on experience with LightGBM, mainly using it for quick prototyping of models.  \n3: custom gradient-boosting implementations';
    const marked = markUnsupported(ANSWER, reply).split('\n');
    assert.equal(
      marked[0],
      `• ${UNSUPPORTED_LINE}I have limited hands‑on experience with LightGBM, mainly using it for quick prototyping of models.`,
    );
    assert.equal(
      marked[1],
      '• Most of my production work relied on C++ cores and Python research.',
    );
    assert.equal(
      marked[2],
      '• At Oxford Algorithms and Norvik I built systematic strategies using [not in your resume: custom gradient‑boosting implementations] and Bayesian methods.',
    );
    assert.equal(marked[3], '• I would evaluate it against our existing pipelines first.');
  });

  it('an answer the profile supports stands', () => {
    assert.equal(markUnsupported(ANSWER, 'OK'), null);
    assert.equal(markUnsupported(ANSWER, 'ok.'), null);
    assert.equal(markUnsupported(ANSWER, ''), null);
  });

  it('the checker cannot mark advice, a blank, a line that is not there, or by talking about the answer', () => {
    const answer =
      '• I would use gradient boosting.\n• The key is to avoid look-ahead bias.\n• I have [number] years with [tool].';
    assert.equal(
      markUnsupported(
        answer,
        '1: I would use gradient boosting.\n2: The key is to avoid look-ahead bias.\n3: I have [number] years with [tool].',
      ),
      null,
    );
    assert.equal(markUnsupported(ANSWER, '9: something'), null);
    assert.equal(
      markUnsupported(ANSWER, 'The answer looks mostly fine but line three may be a stretch.'),
      null,
    );
  });

  it("a line that builds on an invented one can be marked though it never says 'I'", () => {
    const answer =
      '• I used LightGBM briefly at Norvik.\n• It improved validation AUC by a few points.';
    const marked = markUnsupported(
      answer,
      '1: I used LightGBM briefly at Norvik.\n2: It improved validation AUC by a few points.',
    );
    assert.equal(
      marked.split('\n').filter((line) => line.includes('Not in your resume')).length,
      2,
    );
  });

  it('words the checker changed while copying put the whole line in doubt', () => {
    const marked = markUnsupported(ANSWER, '3: bespoke boosting code');
    assert.match(
      marked.split('\n')[2],
      /^• \[Not in your resume - say it only if it is true:\] At Oxford Algorithms/,
    );
  });
});

describe('where the resume was not sent along', () => {
  it('how something is done is no claim, and what was done is one', () => {
    for (const line of [
      '• I use one key for each charge.',
      '• I run the small version first, then measure it.',
      '• We work through the list from the top.',
      '• I would have asked the team first.',
      '• My team hears it from me first.',
    ])
      assert.equal(needsClaimCheck(line, false), false, line);
    for (const line of [
      '• I led a team of twelve.',
      '• At Lumen Pay, I keep releases weekly.',
      '• In my last job this took a week.',
      '• We built the whole thing in Go.',
      '• I’ve done this for ten years.',
    ])
      assert.equal(needsClaimCheck(line, false), true, line);
  });
});

describe('two findings in one line', () => {
  it('both are marked, in whichever order they come', () => {
    const answer = '• At Acme I led a team of 12 and cut costs by 30% with a new Kafka pipeline.';
    const marked =
      '• At Acme I [not in your resume: led a team of 12] and [not in your resume: cut costs by 30%] with a new Kafka pipeline.';
    assert.equal(markUnsupported(answer, '1: led a team of 12\n1: cut costs by 30%'), marked);
    assert.equal(markUnsupported(answer, '1: cut costs by 30%\n1: led a team of 12'), marked);
  });
  it('the same one twice is marked once, and one that is nowhere marks the whole line', () => {
    const answer = '• I led sales for the north region last year.';
    assert.equal(
      markUnsupported(answer, '1: led sales\n1: led sales'),
      '• I [not in your resume: led sales] for the north region last year.',
    );
    assert.match(
      markUnsupported(answer, '1: led sales\n1: ran marketing'),
      /^• \[Not in your resume/,
    );
  });
});

describe('which questions the profile covers', () => {
  const notes =
    'Quant lead at Norvik. Highlights: C++ core, Python research, time series, statistical learning.';

  it("'your experience with X' is about X, not the whole career", () => {
    assert.equal(profileCovers('Can you explain me your experience with light GBM', notes), false);
    assert.equal(profileCovers('What is your experience with Kubernetes?', notes), false);
    assert.equal(profileCovers('What is your experience with Python?', notes), true);
    assert.equal(profileCovers('Tell me about your experience.', notes), true);
  });

  it('a word is found from its start, not inside another word', () => {
    assert.equal(profileCovers('Have you done any lighting design?', notes), false);
    assert.equal(profileCovers('Have you done statistics?', notes), true);
  });
});
