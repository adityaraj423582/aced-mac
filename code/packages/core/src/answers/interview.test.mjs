import assert from 'node:assert/strict';
import { describe, test as it } from 'vitest';
import { closingHints } from './hints';
import { interviewNote } from './interview';

describe('the job advert', () => {
  const advert =
    'Customer Support Agent\n\n\nYou will answer   customer calls and emails.\r\nWe need: patience, clear English.';

  it('is squeezed: every question carries it', () => {
    assert.ok(
      interviewNote({ description: advert }).endsWith(
        'JOB ADVERT:\nCustomer Support Agent\nYou will answer customer calls and emails.\nWe need: patience, clear English.',
      ),
    );
  });

  it("goes with the question, and stops the 'you know nothing about the job' rule for what it says", () => {
    const note = interviewNote({
      job: 'Support agent',
      company: 'Glo',
      description: advert,
    });
    assert.match(note, /the job of Support agent at Glo/);
    assert.match(note, /JOB ADVERT:\nCustomer Support Agent/);
    assert.match(note, /REPLACES 'you know nothing about the company or the job'/);
    assert.match(note, /never turn a requirement into a claim/);
    assert.match(interviewNote({ description: 'Sell phones.' }), /the job in the advert below/);
  });

  it('without one, everything is as it was', () => {
    assert.match(
      interviewNote({ job: 'Support agent', company: 'Glo' }),
      /you know nothing else about it/,
    );
    assert.doesNotMatch(interviewNote({ job: 'Support agent' }), /JOB ADVERT/);
    assert.equal(interviewNote({}), '');
  });

  it('a question about the company is answered from the advert when there is one', () => {
    const question = 'Why do you want to work for our company?';
    assert.ok(
      closingHints(question, false, 'normal', true).some((hint) =>
        /Take the reasons from the JOB ADVERT/.test(hint),
      ),
    );
    assert.ok(
      closingHints(question, false, 'normal', true).every(
        (hint) => !/YOU DO NOT KNOW THIS COMPANY/.test(hint),
      ),
    );
    assert.ok(closingHints(question).some((hint) => /YOU DO NOT KNOW THIS COMPANY/.test(hint)));
  });
});
