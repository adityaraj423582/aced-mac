import assert from 'node:assert/strict';
import { describe, test as it } from 'vitest';
import { notForMe } from './for-me';

describe('is this for the user to answer?', () => {
  it('running the call is not', () => {
    for (const said of [
      'Can you hear me?',
      'Can everyone see my screen?',
      'Okay, let me just share my screen.',
      'Give me one second.',
      'Just a moment please.',
      'Sorry, I was on mute.',
      "Hold on, I'll pull up the document.",
      "Sorry I'm a couple of minutes late.",
      'Just so you know, this call is being recorded.',
      "We're just waiting for Priya to join.",
      'Is my screen visible? Great.',
      "Okay, great, let's move on.",
      "Okay, let's move on to the next question.",
      'Right, moving on.',
      "Okay, let's get started.",
    ]) {
      assert.equal(notForMe(said), 'they are running the call, not asking you', said);
    }
  });

  it('nor is a bare acknowledgement', () => {
    for (const said of [
      'Okay, great, thank you.',
      'Right. That makes sense.',
      'Perfect, thanks for that.',
      'Mm, I see. Good answer.',
    ]) {
      assert.equal(notForMe(said), 'they are only acknowledging', said);
    }
  });

  it('a real question is, however it starts', () => {
    for (const said of [
      'Tell me about yourself.',
      'Okay, great. So why do you want this job?',
      'Thanks for that. What is your notice period?',
      'Can you hear me? Good. Walk me through your CV.',
      "Okay, let's move on to SQL.",
      "Let's move on, what is a window function?",
      "Let's start with your last project.",
      'Let me share my screen and you tell me what this query does.',
      'Can you see the bug in this function?',
      'Can you hear the difference between a list and a tuple?',
      'Give me a second to find it, what was your last salary?',
      'Hold on, how would you scale that?',
      'Could you see yourself working nights?',
      'Is this approach working for large inputs?',
      'Great to meet you, thanks for joining us today.',
      'So you worked at a hotel before.',
      'We are waiting on your references, when can you send them?',
    ]) {
      assert.equal(notForMe(said), null, said);
    }
  });

  it('a part that only starts like running the call is still a question', () => {
    for (const said of [
      'Hold on, does this handle duplicates?',
      'Hang on, is that thread safe?',
      'Hold on, is that O(n) or O(n squared)?',
      'Hold on, that is not correct.',
      'Let me share my screen, please write a function to reverse a string.',
      'Let me open the file, can you find the bug?',
      'Can you give me a second example?',
      'Give me a second example.',
      'Is this working?',
      'Is it working?',
      'Are we working?',
      'Can you see this pattern?',
      "Let's start with the document database.",
      "Let's open a file and read it line by line in Python.",
      'Let me check the page size, is it 4 KB?',
      'We are waiting for two threads, is there a deadlock?',
      'Sorry for the delay, please continue.',
      'Can you see it? Solve it.',
      'Right, and the space complexity?',
    ]) {
      assert.equal(notForMe(said), null, said);
    }
  });

  it('words in another language are answered, even when they end in okay', () => {
    for (const said of [
      'अच्छा, आप अपने बारे में बताइए, okay?',
      '你能解释一下吗 ok?',
      'Okay, बताइए',
      '¿Me oyes? Okay.',
    ]) {
      assert.equal(notForMe(said), null, said);
    }
  });

  it('running the call is recognised with filler round it', () => {
    for (const said of [
      'Okay, so, can you hear me okay?',
      'Um, give me a few minutes to pull up the document.',
      "Right, I'm sharing my screen now.",
      'Sorry, you are on mute.',
      'Hello? Can you see my screen? Okay, great.',
      'Just one second.',
    ]) {
      assert.equal(notForMe(said), 'they are running the call, not asking you', said);
    }
  });

  it('nothing heard is not a reason to stay silent', () => {
    assert.equal(notForMe(''), null);
    assert.equal(notForMe('...'), null);
  });
});
