import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { planAnswer } from './plan';
import { asksNothing, onlyTells, turnKind } from './remark';
import { sessionMemoryText } from './session-memory';

const lines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * All of these want an answer, though not one of them has its question mark: in a fast call it is
 * often lost. Requests, bare topics, doubts, puzzles and made-up cases from all kinds of jobs.
 */
const ASKED = lines(`
  Tell me about yourself.
  Walk me through your resume.
  So, a little bit about yourself.
  Your biggest weakness.
  Your greatest achievement so far.
  And your notice period.
  Biggest failure.
  A time when you had a conflict with a colleague.
  A time you had to deliver bad news.
  An example of leadership.
  Leadership example.
  One more example.
  Next question. Deadlocks.
  Okay, moving on to databases. Indexes.
  The difference between TCP and UDP.
  TCP versus UDP.
  Polymorphism in Java.
  Explain garbage collection.
  How garbage collection works.
  Why you left your last job.
  And why did you leave.
  What you did after that.
  What you are doing these days.
  Where you see yourself in five years.
  How you handle pressure.
  How you'd test for stationarity.
  So you worked at Infosys for two years.
  So you're from Kolkata originally.
  You have no experience with Kafka.
  And you're comfortable with night shifts.
  You know Python well.
  You left after six months.
  You mentioned a payment system.
  You said you like working in teams.
  You wrote that you led a team of five.
  I see you worked on a trading system.
  I see a gap in your resume in 2021.
  I noticed that you changed jobs often.
  I was reading your resume and saw a project on fraud detection.
  I'd like to hear about your last project.
  I'd love to know more about that project.
  I would like you to design a parking lot system.
  I want you to reverse a linked list.
  I want to understand how you think.
  I want to understand the architecture.
  I'm curious how that scaled.
  I'm curious about the team.
  I'm interested in the results.
  I'm wondering whether that is the best option.
  I was wondering about the salary.
  I wonder how that works at scale.
  I don't think that's correct.
  I'm not sure that would work.
  I'm not convinced.
  That's not what I asked.
  That's not quite right.
  That doesn't sound right.
  That won't scale to a million users.
  But that would lose data.
  But the list could be empty.
  But if the server crashes, the message is gone.
  It fails for an empty list.
  It doesn't compile.
  There's a bug on line five.
  There is an issue with the third line.
  There is a faster way to do it.
  There is a better solution.
  We could do it in one pass.
  That is quite slow.
  That seems expensive.
  That sounds a bit vague.
  That was a bit too long.
  I didn't quite get that.
  I did not follow the last part.
  I couldn't hear you.
  You were breaking up there.
  The line was bad for a moment, once more.
  Can be more specific.
  Be more specific.
  A bit more detail on that.
  More detail on the second point.
  In more detail.
  In simple words.
  In one sentence.
  Step by step.
  Go on.
  Go deeper into the caching part.
  Continue with the second approach.
  Elaborate on that.
  Let's talk about databases.
  Let's say you have two servers and one of them dies.
  Let's say a customer is angry because the order is late.
  Let's do a role play. I am an angry customer.
  I am an angry customer and my order is late.
  My order is two weeks late and nobody answers the phone.
  Imagine traffic doubles overnight.
  Suppose the disk is full.
  Assume the list is sorted.
  You can assume the input fits in memory.
  Now the list is not sorted.
  Now the numbers can be negative.
  Now it has to work for a billion rows.
  Now we have ten million users instead of ten thousand.
  Given an array of integers, find two numbers that add up to a target.
  Given a string, return the longest palindrome.
  You have two eggs and a hundred floors.
  There are a hundred prisoners and one light bulb.
  There are twelve balls and one of them is heavier.
  A bat and a ball cost 1.10 in total. The bat costs a dollar more than the ball.
  A train leaves at 60 km per hour and another at 80.
  The doctor orders 250 mg and the tablets are 125 mg.
  A patient comes in with chest pain and shortness of breath.
  A patient refuses to take the medicine.
  A child in the class starts crying and will not stop.
  A colleague takes credit for the work of the team.
  A customer says the food is cold and wants a refund.
  Your manager asks you to do something unethical.
  Two team members do not get along.
  Two of the servers are down.
  The website is down.
  The website is suddenly very slow.
  Production is down and customers cannot pay.
  The build is broken and the release is tomorrow.
  The machine stopped working in the middle of a shift.
  The month end does not reconcile.
  Sales have dropped by 20 percent.
  Our client is a supermarket chain that wants to launch its own coffee brand.
  Our competitor has cut its price by a third.
  We have a customer who refuses to pay.
  We have a table with orders and customers. Get the top five customers.
  We have a table with orders. Write a query for the top five.
  We have a queue that grows faster than it is read.
  The first one is about threads.
  The next one is about SQL.
  This one is about SQL joins.
  The question is about SQL joins.
  My next question is about SQL joins.
  My question would be about the second project.
  One last thing from my side.
  Last one. Recursion.
  Okay, another one. Closures.
  Here is a scenario.
  Here's a fun one.
  Alright, here's a tricky problem.
  Quick round of true or false. A mutex is a lock.
  True or false, an array has constant time access.
  Please go ahead.
  Please continue.
  Go ahead with the introduction.
  You can start with an introduction.
  You can start whenever you are ready.
  You may begin.
  You could begin with the second project.
  The floor is yours.
  Over to you.
  It's over to you now.
  Feel free to use any language.
  Any language is fine.
  Python is fine.
  Any questions for us.
  Any questions from your side.
  Anything you want to ask.
  Anything else.
  We have five minutes left for your questions.
  We have a few minutes left, so if there is anything you want to know.
  That's all from my side, so any questions.
  That is all from me. Now it's your turn.
  The position requires travel. Is that a problem.
  We would need you to start in January.
  We'd like to offer you the position.
  We can offer you twenty lakhs.
  We can do Thursday at three.
  Does Thursday work for you.
  Let us know when you are available.
  Send us two references.
  Expected salary.
  Current salary and expected salary.
  Notice period.
  Willing to relocate.
  Are you willing to relocate.
  Do you have any offers.
  Have you used Docker.
  Have you ever worked with Kubernetes.
  Is it thread safe.
  Is that right.
  And if it fails.
  What if it fails.
  What about security.
  How about caching.
  And the time complexity.
  The time complexity.
  Time complexity of quicksort.
  Space complexity.
  And in the worst case.
  Worst case.
  And with duplicates.
  With two threads.
  And if there are two threads.
  And the team.
  And the outcome.
  The result.
  Because.
  Why not.
  Such as.
  For example.
  Meaning.
  Which one.
  Which database.
  Which database did you use.
  What database it was.
  How many people.
  How long.
  How big the team was.
  Who decided that.
  Who else was involved.
  When was that.
  When you joined, the team was new.
  When you left, what happened to the project.
  Pros and cons of remote work.
  Remote work, good or bad.
  Scrum or Kanban.
  Microservices or a monolith.
  Thoughts on microservices.
  Your thoughts on AI in this job.
  Your opinion on remote work.
  Something about your hobbies.
  Something you are proud of.
  Something that went wrong.
  The hardest bug you fixed.
  The hardest part of that project.
  The thing you are most proud of.
  The last book you read.
  Three words to describe yourself.
  Three strengths and one weakness.
  One thing you would change.
  The most important metric for this team.
  The reason for leaving.
  The reason you want this job.
  The way you organise your day.
  The steps you would take.
  The way garbage collection works.
  The way that the garbage collector works.
  The steps in a sales call.
  The four Ps of marketing.
  The capital of Australia.
  Fifteen percent of 240.
  The square root of 144.
  Number of petrol stations in London.
  Sell me this pen.
  Convince me.
  Prove it.
  Show me.
  Try again.
  Try it with the number zero.
  Think about it again.
  Take your time.
  Take me through the process.
  Say that again.
  Once again.
  Come again.
  Sorry, I missed that.
  Sorry, say again.
  Reverse a string in Python.
  Sort this list without the sort function.
  Write it in Java.
  Draw it on the whiteboard.
  Optimize it.
  Make it faster.
  Add error handling.
  Handle the empty case.
  Use a hash map.
  Fix line three.
  Test it with an empty list.
  Change it so that it returns the index.
  Calculate the break-even point.
  The fixed costs are 10,000 and we earn 5 dollars per unit. Break-even point.
  Costs are 10,000 fixed and 5 per unit, and it sells for 15.
  Translate that into numbers.
  Name three design patterns.
  List the steps.
  Rate yourself in Excel from one to ten.
  Describe your ideal manager.
  Compare Kafka and RabbitMQ.
  Define idempotency.
  Teach me something.
  Tell me a joke.
  Tell me something that is not on your resume.
  Introduce yourself to the team.
  Meet the team. Everyone, this is Aditya.
  Aditya, the floor is yours.
  Aditya, your view.
  Aditya, can you take this one.
  Aditya, take this one.
  We were just talking about the budget. Aditya.
  Priya will ask the next questions.
  My colleague has a question for you.
  I have one question about the second job.
  I have a question.
  I have a couple of questions.
  Let me ask you something.
  Let me ask it differently.
  Let me rephrase that. How it behaves under load.
  Let me give you a scenario. The server is down and the manager is on holiday.
  Let me describe the problem. A shop sells bread and milk.
  Okay so the problem is as follows. A robot stands in a grid and can move right or down.
  The robot can only move right or down. Count the paths.
  The input is a list of words. The output is the longest one.
  The input is a sorted array and a target.
  The function takes a string and returns true if it is a palindrome.
  I want a function that takes a string and returns true if it is a palindrome.
  We need a function that merges two sorted lists.
  We want to build a chat app for ten million users.
  We want to design a chat system.
  We are building a payment service that must never charge twice.
  Our users complain that the app is slow.
  Our users say the app is slow.
  I would challenge that.
  I would disagree with that.
  I heard that Go has no exceptions.
  Some people say that testing is a waste of time.
  Many people think microservices are a mistake.
  It is said that the customer is always right.
  Interesting. Why.
  Interesting, tell me more.
  Good. And after that.
  Okay. And the downside.
  Right, and the space complexity.
  Okay, so the second approach.
  Hmm, but with a million rows.
  Got it, and how was the feedback.
  Great, so when can you join.
  Nice, and which tools.
  Cool. The team size.
  Okay great. So talk about your current role.
  Alright. So, um, your experience with React.
  Um, so, like, what is your, um, strongest skill.
  So basically what do you do day to day.
  Basically I need you to walk through the code.
  Actually, let's go back to the first question.
  Coming back to the first project.
  Going back to what you said about testing.
  Speaking of testing.
  As for testing.
  Regarding your last role.
  With regard to security.
  About the second project.
  In terms of security.
  On a scale from one to ten, your SQL.
  From one to ten.
`);

/** What the other side tells in between. */
const TOLD = lines(`
  We are a team of about ten people, mostly remote.
  The role is based in Berlin and reports to the head of operations.
  That was quite a journey.
  It has been a busy week here.
  Let me tell you about the role. You would own the platform and work with three teams.
  So we use React on the front end and Go on the back end.
  I'm a part of the people and culture team here.
  I work as a global talent acquisition partner.
  And I'm working out of our office here in Andheri East in Mumbai.
  We had a similar problem last year.
  We solved it with a queue in the end.
  That matches what we do here.
  We mostly work in two-week sprints.
  The team sits in three countries, so most of our meetings are online.
  I joined the company four years ago.
  My background is in finance.
  The company was founded in 2012 and we now have about 300 people.
  We are growing quite fast at the moment.
  Our main product is a booking platform for hotels.
  The first months are mostly training.
  We have a flat structure here.
  We are quite informal, to be honest.
  It's a big hospital, with about forty wards.
  The school has around 800 pupils.
  Most of our nurses work in shifts of eight hours.
  That is something we struggle with as well.
  I really like that approach.
  I like that answer.
  That is a good point.
  That's a very common problem.
  We see that a lot.
  I had the same experience at my last company.
  It's raining here today.
  The weather has been terrible all week.
  I just came out of another meeting.
  We will get back to you by the end of next week.
  The next step is a call with the hiring manager.
  The HR team will send an email with the details.
  We have had a lot of applications for this job.
  This is a new position, so there is a lot to build.
  We moved from a monolith to services two years ago, and it was painful.
  We are still migrating some parts.
  The data team owns the pipelines, and the product team owns the dashboards.
  My colleague Priya is also here, she leads the platform team.
  We have about 45 minutes.
  We use Postgres for almost everything.
  Right, we do the same thing in our team.
  Yeah, we had that as well, and it took us a week to fix it.
  It took us a long time to get there.
  I think it is the same everywhere.
  That's really interesting, we do it the other way round.
  Okay. We have three more people to meet this week.
  Everybody works from home on Fridays.
  The kitchen is quite small, but we serve two hundred covers a night.
  Our office is right next to the station.
  They moved the deadline twice already.
  Python is our main language here.
  Remote work has been great for us.
  There is a lot going on at the moment.
  In our team, everyone reviews the code of the others.
  When a release goes out, the whole team is online.
  If it goes well, we usually decide within a week.
  Our traffic is highest in the evening.
  We don't have a dedicated tester at the moment.
  He built most of the platform himself.
  She runs the ward and has been here for twenty years.
  The job is in Pune, five days in the office.
  This role needs weekend work sometimes.
`);

describe('whether they asked for anything', () => {
  test('nothing that wants an answer is taken for a remark', () => {
    expect(ASKED.length).toBeGreaterThan(300);
    expect(ASKED.filter(asksNothing)).toEqual([]);
  });

  test('not one of the questions of the other tests either, with its mark or without', () => {
    const found = [
      'shapes.test.ts',
      'about-user.test.ts',
      'plan.test.ts',
      'fact-check.test.ts',
    ].flatMap((file) =>
      [
        ...readFileSync(new URL(file, import.meta.url), 'utf8').matchAll(
          /(['"])([A-Z](?:(?!\1)[^\\\n]|\\.)*\?(?:(?!\1)[^\\\n]|\\.)*)\1/g,
        ),
      ].map(([, , text]) => text!.replaceAll("\\'", "'")),
    );
    expect(found.length).toBeGreaterThan(150);
    expect(found.filter(asksNothing)).toEqual([]);
    expect(found.filter((turn) => asksNothing(turn.replaceAll('?', '.')))).toEqual([]);
  });

  test('what they only tell is recognised', () => {
    expect(TOLD.filter((turn) => !asksNothing(turn))).toEqual([]);
    expect(TOLD.filter((turn) => !onlyTells(turn, { earlier: true }))).toEqual([]);
  });

  test('a habit of speech is no question when they went on by themselves', () => {
    expect(asksNothing('Right? And we moved all of it to the new building.')).toBe(true);
    expect(asksNothing('We moved all of it to the new building, right?')).toBe(false);
  });

  test('what cannot be judged is answered', () => {
    for (const turn of [
      'We work.',
      'And then we had this problem with the',
      'हम यहाँ दस लोग हैं और सब घर से काम करते हैं।',
      '我们是一个十人的团队，大家都在家工作。',
      'Twenty four seven, twenty four seven to eight as well, yeah.',
      '',
    ])
      expect(asksNothing(turn), turn).toBe(false);
  });
});

describe('what a statement belongs to', () => {
  const kind = (turn: string, ...before: string[]) => turnKind(turn, { before, earlier: true });

  test('in a role-play they are playing their part', () => {
    expect(kind('I already have a drawer full of them.', 'Sell me this pen.')).toBe('role-play');
    expect(
      kind(
        'They all write in blue.',
        'Sell me this pen.',
        'I already have a drawer full of them.',
        'Why?',
      ),
    ).toBe('role-play');
    expect(kind('They all write in blue.', 'Sell me this pen.', 'Tell me about yourself.')).toBe(
      'remark',
    );
  });

  test('while a problem is worked on, what they add to it is answered', () => {
    for (const problem of [
      'Write a function that finds a price in a list.',
      'How many petrol stations are there in London?',
      'What do you do if a patient gets the wrong medication?',
    ])
      expect(kind('They are all in the same place.', problem), problem).toBe('added');
    expect(kind('It has to handle a million users.', 'How would you design a rate limiter?')).toBe(
      'added',
    );
    expect(kind('We run one at the moment.', 'How would you design a rate limiter?')).toBe(
      'remark',
    );
    expect(
      turnKind('It has to work with negative numbers as well.', { earlier: true, coding: true }),
    ).toBe('added');
  });

  test('after a question about the user nothing is added to it', () => {
    expect(
      kind(
        'The company was founded in 2012 and we now have about 300 people.',
        'Tell me about yourself.',
      ),
    ).toBe('remark');
  });

  test('a question that broke off goes on in the next turn', () => {
    expect(
      kind('We had a difficult week at the shop.', 'So can you tell me about a time when'),
    ).toBe('added');
  });

  test('something that may be wanted gets a whole answer, not one line', () => {
    expect(turnKind('Interest rates have been going up and nobody can explain it.')).not.toBe(
      'remark',
    );
  });
});

describe('the same decision from what is sent with a question', () => {
  const profile = {
    name: 'Asha',
    role: 'Shop manager',
    company: '',
    jobDescription: '',
    resume: 'I ran a shop with eight people.',
  };
  const sortOf = (question: string, memory: string) => {
    const plan = planAnswer({ profile, question, memory, transcript: '' });
    return plan.kind === 'ask' ? plan.sort : plan.kind;
  };
  const asked = (question: string) => ({ question, answer: '• Yes.' });

  test('an earlier question is found, also one that is only in the list by now', () => {
    const turns = [
      asked('Sell me this pen.'),
      ...[1, 2, 3, 4].map(() => asked('I already have a drawer full of them.')),
    ];
    expect(sortOf('They all write in blue.', sessionMemoryText([], turns))).toBe('role-play');
    expect(sortOf('They all write in blue.', '')).toBe('remark');
  });

  test('what they only told is sent along, and is not taken for the last question', () => {
    const memory = sessionMemoryText(
      [],
      [
        asked('How would you design a rate limiter?'),
        { question: 'We run one at the moment.', answer: '• That helps.', told: true },
      ],
    );
    expect(memory).toContain('- We run one at the moment. -> I could say: That helps.');
    expect(memory).toMatch(/MOST RECENT QUESTIONS AND ANSWERS:\n--- Asked: How would you design/);
    expect(memory).not.toContain('Asked: We run');
    expect(sortOf('It has to handle a million users.', memory)).toBe('added');
  });
});
