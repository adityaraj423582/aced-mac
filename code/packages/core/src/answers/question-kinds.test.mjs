import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { closingHints } from './hints';
import { fixedReply, profileCovers } from './question-kinds';

describe("the user's own profile", () => {
  test('without a profile a story question is still answered as a frame of blanks', () => {
    const hints = closingHints('Tell me about a time you made a mistake.').join(' ');
    assert.match(hints, /which you do not know/);
  });

  test('with a profile a story or experience question is answered from the notes', () => {
    for (const turn of [
      'Tell me about a time you made a mistake.',
      'Have you used Kubernetes in production?',
    ]) {
      const hints = closingHints(turn, true).join(' ');
      assert.match(hints, /Answer from ABOUT THE USER/);
      assert.doesNotMatch(hints, /You know nothing about the user|which you do not know/);
    }
  });

  test('with a profile a question about the subject gets no instruction to recite it', () => {
    const hints = closingHints('What is the capital of France?', true).join(' ');
    assert.doesNotMatch(hints, /ABOUT THE USER/);
  });

  test('a disagreement or conflict story is a frame of blanks, however it is worded', () => {
    for (const turn of [
      'Tell me about the conflict with the colleagues.',
      'What was the hardest disagreement you had with your manager?',
    ]) {
      assert.match(closingHints(turn).join(' '), /which you do not know/);
    }
  });

  test("an example or a working-hours question is the user's to answer", () => {
    for (const turn of [
      'Can you work under pressure? Give an example.',
      'Give me an example of a goal you achieved.',
    ]) {
      assert.match(closingHints(turn).join(' '), /which you do not know/);
    }
    for (const turn of [
      'Are you comfortable working night shifts and weekends?',
      'Can you work weekends?',
    ]) {
      assert.match(fixedReply(turn), /say which hours work for you/);
    }
    assert.equal(fixedReply('How do night shifts affect productivity?'), '');
  });

  test('a question about the employer or a customer scenario gets its own instruction', () => {
    assert.match(
      closingHints('Why do you want to work for our company?').join(' '),
      /DO NOT KNOW THIS COMPANY/,
    );
    assert.match(
      closingHints(
        'A customer says their internet has been down and wants a refund. What do you say?',
      ).join(' '),
      /Do NOT grant or promise a refund/,
    );
    const plain = closingHints('What is a mutex?').join(' ');
    assert.doesNotMatch(plain, /DO NOT KNOW THIS COMPANY|SCENARIO/);
    assert.match(plain, /plain, everyday spoken English/);
  });

  test('technical questions are not taken for the job, a customer or a story', () => {
    for (const turn of [
      'Can you give me an example of polymorphism?',
      'Give an example of a deadlock.',
      'Can you explain closures? Give an example.',
      'What is a mutex? Give me an example.',
      'What is the role of the kernel?',
      'Explain the role of an index in a database.',
      'How would you hedge the position?',
      'Why would you want to close the position?',
      'What is the position size formula?',
      'What happens when the client is disconnected from the server?',
      'When a client asks for a page, what does DNS do?',
      'The client says the certificate expired during the TLS handshake, how do you debug it?',
      'What would you say is the best database for time series?',
      'How does the bank make money on a swap?',
      'How would you scale the business logic layer?',
      'How does the job scheduler work in Linux?',
      'How would you value this company?',
      'Would you invest in the company at this price?',
      'How do you split the work when the team uses microservices?',
      'How would you model a customer in this database?',
      'A customer is charged twice by two servers, how do you make it idempotent?',
      'Design a bank account class.',
    ]) {
      assert.doesNotMatch(
        closingHints(turn).join(' '),
        /which you do not know|DO NOT KNOW THIS COMPANY|THIS IS A SCENARIO/,
        turn,
      );
    }
  });

  test('and the real ones still are', () => {
    for (const turn of [
      'Can you work under pressure? Give an example.',
      'Give me an example of a goal you achieved.',
      'Give me an example of leadership.',
      'Can you share an example of a time you disagreed with a colleague?',
      'Are you good with people? Give me an example.',
      'Tell me about a mistake you made.',
    ]) {
      assert.match(closingHints(turn).join(' '), /which you do not know/, turn);
    }
    for (const turn of [
      'Why do you want to work for our company?',
      'Why this company?',
      'What attracts you to this role?',
      'Why did you apply for this position?',
      'What do you know about the company?',
      'Why are you interested in the job?',
      'What can you bring to the team?',
      'Why are you the right person for the role?',
      'Why do you want to work with us?',
      'Where do you see yourself in this company in five years?',
      'What do you think about the bank?',
    ]) {
      assert.match(closingHints(turn).join(' '), /DO NOT KNOW THIS COMPANY/, turn);
    }
    for (const turn of [
      'A customer says their order is late. What do you say?',
      'An angry customer is shouting at you. What do you do?',
      'A client calls you and wants a refund.',
      'The guest is upset about the room, how do you handle it?',
      'A passenger refuses to wear a seat belt, what would you tell them?',
      'A customer says the server on their website is down. What do you say?',
      'Your manager is wrong in front of a client. What would you say?',
    ]) {
      assert.match(closingHints(turn).join(' '), /THIS IS A SCENARIO/, turn);
    }
  });

  test('a profile only answers for what it mentions', () => {
    const notes = 'Senior data engineer at Northwind. Built a Kafka platform. Lead a team of 4.';
    assert.equal(profileCovers('Have you used Kubernetes in production?', notes), false);
    assert.equal(profileCovers('Do you have experience with Rust?', notes), false);
    assert.equal(profileCovers('Have you worked with Kafka?', notes), true);
    assert.equal(profileCovers('Have you managed teams before?', notes), true);
    assert.equal(profileCovers('What do you do at work?', notes), true);
    assert.equal(profileCovers('Walk me through your CV.', notes), true);
    assert.equal(profileCovers('Tell me about yourself.', notes), true);
    assert.equal(
      profileCovers('What was the hardest disagreement you had with your manager?', notes),
      false,
    );
    assert.equal(profileCovers('Tell me about the conflict with the colleagues.', notes), false);
    assert.equal(profileCovers('What is a mutex?', notes), false);
  });

  test('short names count too: AWS, SQL, Go, C++ and R are only covered if written there', () => {
    const notes =
      'Data engineer. Digital NoSQL platform in Python, R and C++; some GCP. Go-to person for Kafka.';
    for (const name of ['AWS', 'SQL', 'Git', 'dbt', 'C#', 'C', 'BI']) {
      assert.equal(profileCovers(`Have you used ${name}?`, notes), false, name);
    }
    for (const name of ['GCP', 'R', 'C++', 'Python'])
      assert.equal(profileCovers(`Have you used ${name}?`, notes), true, name);
    for (const turn of [
      'What do you do?',
      'Who are you?',
      'Go on, what do you do?',
      'How was your day?',
      "OK, what's your job?",
      'I see. What did you do?',
    ]) {
      assert.equal(profileCovers(turn, notes), true, turn);
    }
    assert.equal(profileCovers('Can you use aws?', notes), false);
    assert.equal(profileCovers('Can you use gcp?', notes), true);
    assert.equal(profileCovers('Have you written Go?', 'Wrote services in Go.'), true);
    assert.equal(profileCovers('Have you used AWS or Kafka?', notes), true);
  });

  test('a ready-made line with a blank gives way to the profile; a private one does not', () => {
    assert.notEqual(fixedReply('What is your notice period?'), '');
    assert.equal(fixedReply('What is your notice period?', true), '');
    assert.notEqual(fixedReply('What is your expected salary?', true), '');
    assert.notEqual(fixedReply('What salary do you expect?', true), '');
    assert.equal(fixedReply('What salary does a nurse start on?'), '');
  });

  test('a ready-made line is only for what is really asked about the user', () => {
    for (const turn of [
      'How many years do you have to keep payment records under PCI?',
      'Over how many years would you depreciate a delivery van?',
      'How long have you been living in Pune?',
      'What package did you use for that?',
      'How do you structure your package in Java?',
      'What rate would you offer a customer who orders 500 units?',
      'How do you handle a candidate with high salary expectations?',
      'How much do you expect this market to grow next year?',
      'How many requests per second did your team handle?',
      'What do you do if your patient asks about your religion?',
      'How do you protect your health in this job?',
      'What is a notice period?',
    ])
      assert.equal(fixedReply(turn), '', turn);
    for (const [turn, said] of [
      ['How long have you been at Lumen Pay?', /doing this for \[how long\]/],
      ['How many years of experience do you have?', /doing this for \[how long\]/],
      ['How many people have you managed?', /led \[number\] people/],
      ['How big was your team?', /led \[number\] people/],
      ['How much do you expect to earn?', /full package/],
      ['What is your current package?', /full package/],
      ['What is your religion?', /keep that private/],
    ])
      assert.match(fixedReply(turn), said, turn);
  });

  test('two requests in one breath: each has its line, or both get a real answer', () => {
    for (const turn of [
      'How was your day? Tell me about yourself.',
      'What is your notice period and how would you win back a lost account?',
      'Tell me about yourself, your current salary and your notice period.',
      "We'll talk about your salary later. First, tell me about a project you are proud of.",
    ])
      assert.equal(fixedReply(turn), '', turn);
    for (const turn of [
      'What is your notice period and what are your salary expectations?',
      'What is your notice period? And what is your current CTC?',
      'What are your current CTC, expected CTC and notice period?',
    ]) {
      const lines = fixedReply(turn).trim().split('\n');
      assert.equal(lines.length, 2, turn);
      assert.match(lines.join(), /notice period is/);
      assert.match(lines.join(), /full package/);
    }
    assert.match(fixedReply('Thanks for joining. How was your weekend?'), /how was yours/);
  });
});

describe('what is happening now', () => {
  const cannotSee = (turn) =>
    /YOU CANNOT SEE ANYTHING HAPPENING NOW/.test(closingHints(turn).join(' '));
  test('a question about it is answered without a made-up figure', () => {
    for (const turn of [
      'What is the weather like today?',
      "What is Apple's share price?",
      'What is the current price of gold?',
      'Who won the match last night?',
      'What happened in the market this week?',
      'Have you read the news about our company?',
    ])
      assert.ok(cannotSee(turn), turn);
  });
  test('the word "today" alone is no such question', () => {
    for (const turn of [
      'Thanks for joining us today, can you tell me about yourself?',
      'Thanks for coming today. What is a mutex?',
      'What are you working on at the moment?',
      'And what happened after the outage?',
      'Two trucks have broken down this morning, what do you do first?',
      'What is a share price?',
    ])
      assert.ok(!cannotSee(turn), turn);
  });
});
