import { describe, expect, test } from 'vitest';
import {
  asksForCode,
  asksSimply,
  asksWatertight,
  commonNote,
  kindOf,
  type QuestionKind,
} from './shapes';

/** Questions from interviews for many different jobs, with the kind each one is. */
const HEARD: Array<[QuestionKind, string[]]> = [
  [
    'ask-them',
    [
      'Do you have any questions for us?',
      'So, any questions?',
      "That's all from my side. Do you have any questions for me?",
      "Is there anything you'd like to ask?",
      'What would you like to know about the team?',
      'What questions do you have for us?',
    ],
  ],
  [
    'repeat',
    [
      'Sorry, can you say that again?',
      "I didn't quite catch that.",
      'Could you please repeat the last part?',
      'Can you explain that once more?',
    ],
  ],
  [
    'challenge',
    [
      'Are you sure about that?',
      'Hmm, is that really correct?',
      "I don't think that's right.",
      "That doesn't sound right to me.",
      'I disagree with that.',
      'Do you want to double check your answer?',
    ],
  ],
  [
    'role-play',
    [
      'Sell me this pen.',
      'Imagine I am a customer who wants a cheaper phone plan.',
      "Let's do a role play. I'm an angry parent.",
      'Convince me to switch to your product.',
      'Pretend I am your client and present the offer.',
    ],
  ],
  [
    'write-code',
    [
      'Write a function that reverses a linked list.',
      'Can you give me the SQL for the top ten customers?',
      'Write a query to find duplicate emails.',
      'Show me the code for a debounce.',
      'Implement binary search.',
    ],
  ],
  [
    'introduction',
    [
      'Tell me about yourself.',
      'Can you introduce yourself?',
      'Walk me through your resume.',
      'Could you take us through your background?',
      'Tell us a little bit about yourself.',
    ],
  ],
  [
    'closing',
    [
      'Why should we hire you?',
      'What makes you the right person for this job?',
      'What sets you apart from other candidates?',
      'Is there anything you would like to add?',
      'What are your greatest strengths?',
      'What can you bring to the team?',
    ],
  ],
  [
    'playful',
    [
      'If you were an animal, which one would you be?',
      'What superpower would you like to have?',
      'If you could have dinner with anyone, who would it be?',
      'Tell me a fun fact about yourself.',
    ],
  ],
  [
    'calculate',
    [
      'What is 15% of 240?',
      'What is the probability of getting two heads in three coin flips?',
      'You roll two dice. What is the chance that the sum is 7?',
      'The doctor orders 250 mg and the tablets are 125 mg. How many tablets do you give?',
      'A train leaves at 60 km/h and another at 80 km/h, 280 km apart. When do they meet?',
      'If we sell 200 units at $30 and the cost is $18 each, what is our profit?',
      'What is the next number in 2, 6, 12, 20?',
      'You have 8 balls and one is heavier. What is the minimum number of weighings?',
      'What is the expected value of a fair die?',
      'How many ways can you arrange the letters of the word LEVEL?',
      'What is the square root of 144?',
      'I have 5 red socks and 5 blue socks. How many do I take to be sure of a pair?',
      'What is the break-even point if fixed costs are 10,000 and we earn 5 dollars per unit?',
      'What is the derivative of x squared?',
      'What is seven eighths of 56?',
      'What is twelve times 14?',
      'A dish costs 4.20 to make and sells for 14. What is the food cost percentage?',
    ],
  ],
  [
    'estimate',
    [
      'How many petrol stations are there in London?',
      'How many tennis balls would fit in this room?',
      'Estimate the number of smartphones sold in India every year.',
      'What is the market size for electric scooters?',
      'How much coffee is consumed in New York every day?',
    ],
  ],
  [
    'compare',
    [
      'What is the difference between TCP and UDP?',
      'What is the difference between a balance sheet and an income statement?',
      'Would you use Kafka or RabbitMQ here?',
      'Do you prefer working alone or in a team?',
      'What are the pros and cons of remote work?',
      'When would you use a mutex instead of a semaphore?',
      'Which is better for a small team, Scrum or Kanban?',
      'How does IFRS compare to US GAAP?',
    ],
  ],
  [
    'diagnose',
    [
      'Our website is suddenly very slow. What do you check first?',
      'A patient complains of chest pain. What would you do?',
      'The machine stopped working in the middle of a shift. How do you handle it?',
      'Two accounts do not reconcile at month end. How would you find the problem?',
      'How would you debug a memory leak in production?',
      'A child in your class has a seizure. What do you do?',
      'The delivery is delayed and the client is waiting. What would you do?',
      'There is smoke coming from the oven during service. What do you do?',
      'What are the possible causes of a failed deployment?',
      'A resident has a high fever. How do you respond?',
    ],
  ],
  [
    'case',
    [
      'Sales have dropped by 20% in the last quarter. Why could that be?',
      'Our profits are falling although revenue is up. What is happening?',
      'Should we enter the Brazilian market?',
      'How would you increase retention for our app?',
      'Our client is a supermarket chain that wants to launch its own coffee brand.',
      'How would you price a new subscription?',
      'How can we reduce churn?',
    ],
  ],
  [
    'approach',
    [
      'How would you design a rate limiter?',
      'How do you handle a class with very different levels?',
      'How do you prioritise when everything is urgent?',
      'What would you do in your first 90 days?',
      'What is your approach to stakeholder management?',
      'Design a URL shortener.',
      'How would you teach fractions to ten-year-olds?',
      'How do you make sure food is stored safely?',
      'What steps do you follow when closing the books?',
      'How do you deal with a difficult colleague?',
      'Walk me through how you plan a marketing campaign.',
      'How do you measure blood pressure correctly?',
      'What would you do if you disagreed with your manager?',
    ],
  ],
  [
    'explain',
    [
      'What is a mutex?',
      'What is photosynthesis?',
      'Explain double-entry bookkeeping.',
      'How does a vaccine work?',
      'Why is the sky blue?',
      'What does EBITDA mean?',
      'Who wrote Hamlet?',
      'What is a probability distribution?',
      'What are the four Ps of marketing?',
      'What is the capital of Australia?',
      'How many players are there in a football team?',
      'What is HACCP?',
      'What is informed consent?',
    ],
  ],
  [
    'personal',
    [
      'Why did you become a nurse?',
      'What was your quota last year?',
      'Why are you leaving your job?',
      'What is your biggest weakness?',
      'Tell me about a time you made a mistake.',
      'Have you ever dealt with a production outage?',
      'Tell me about a bug you are proud of fixing.',
      'How did you size the topics?',
      'What do you do for fun?',
      'Do you have a driving licence?',
      'Do you speak any other languages?',
      'Where do you see yourself in five years?',
      'What motivates you?',
      'How would you rate yourself in Excel from 1 to 10?',
      'How many years of experience do you have?',
      'What are you most proud of?',
      'How do you handle stress on the ward?',
      'How do you deal with failure?',
    ],
  ],
  [
    'opinion',
    [
      'What do you think about microservices?',
      'What makes a good lesson?',
      'How do you see AI changing this job?',
      'Is it ever okay to lie to a customer?',
      'Do you believe the customer is always right?',
    ],
  ],
  [
    'remark',
    [
      'We are a team of about ten people, mostly remote.',
      'The role is based in Berlin and reports to the head of operations.',
      'That was quite a journey.',
      'It has been a busy week here.',
      'Let me tell you about the role. You would own the platform and work with three teams.',
      'So we use React on the front end and Go on the back end.',
    ],
  ],
];

describe('the kind of a question, whatever the job', () => {
  for (const [kind, turns] of HEARD)
    test(kind, () => {
      for (const turn of turns)
        expect(`${turn} -> ${kindOf(turn, { earlier: true })}`).toBe(`${turn} -> ${kind}`);
    });
  test('a short question refers back only when there is something to refer to', () => {
    for (const turn of [
      'Why?',
      'And why is that?',
      'Such as?',
      'Can you elaborate?',
      'What if it fails?',
      'Can you give me an example?',
      'Okay, what about the cost?',
      'Is there a faster way?',
      'What was the hardest part?',
      'What did you learn from that?',
      'What would you do differently?',
      'How did the team react?',
      'Which database did you use?',
      'And your team?',
    ]) {
      expect(`${turn} -> ${kindOf(turn, { earlier: true })}`).toBe(`${turn} -> follow-up`);
      expect(kindOf(turn), turn).not.toBe('follow-up');
    }
  });
  test('a full question is not mistaken for one', () => {
    for (const turn of [
      'What if a colleague takes credit for your work?',
      'What happens if two requests arrive at the same time?',
      'Give me an example of good service.',
      'What should we know about you?',
      'Are you sure you can work weekends?',
      "I'm not sure we have time for that today.",
    ])
      expect(`${turn} ${kindOf(turn, { earlier: true })}`).not.toMatch(
        /(follow-up|case|challenge)$/,
      );
  });
});

test('a few words without a sentence are a topic, not a remark', () => {
  for (const turn of ['Closures in JavaScript.', 'Polymorphism.', 'Double-entry bookkeeping.'])
    expect(kindOf(turn), turn).toBe('explain');
  for (const turn of ['Okay.', 'Right, moving on.', 'That was good.', 'We are nearly done.'])
    expect(kindOf(turn), turn).toBe('remark');
});

describe('what is code depends on the job', () => {
  test('a class, a program or a script is only code for people who program', () => {
    for (const turn of [
      'Write a class for a bank account.',
      'Can you write a script that renames files?',
      'Implement a queue with two stacks.',
      'Given an array of integers, find two numbers that add up to a target.',
    ])
      expect(asksForCode(turn, 'Software Engineer'), turn).toBe(true);
    for (const [turn, role] of [
      ['How would you give a class of thirty pupils feedback?', 'Primary School Teacher'],
      ['Can you give an example of a program you led?', 'Community Manager'],
      ['Write a call script for a new customer.', 'Call Centre Agent'],
      ['Show me your method for planning a menu.', 'Head Chef'],
      ['How would you write a training program for new staff?', 'HR Manager'],
      ['What does our code of conduct mean to you?', 'Software Engineer'],
      ['How do you give feedback in a code review?', 'Software Engineer'],
      ['How would you write a method statement for excavation?', 'Site Engineer'],
      ['How would you write a maintenance program for the pumps?', 'Mechanical Engineer'],
      ['What type of queries did you handle in your last job?', 'Customer Service Agent'],
      ['Can you show me which tax code applies here?', 'Accountant'],
    ] as const)
      expect(asksForCode(turn, role), turn).toBe(false);
    for (const [turn, role] of [
      ['Write a query to find duplicate emails.', 'Office Manager'],
      ['Write a class for a bank account.', 'Site Reliability Engineer'],
    ] as const)
      expect(asksForCode(turn, role), turn).toBe(true);
  });
});

describe('questions where nothing may go wrong', () => {
  const PAYMENT =
    "Your payment service runs in two regions. A customer's request times out while one region is failing over, so the client retries. How do you guarantee the card is charged exactly once, and how do you prove it afterwards?";
  test('are recognised in any job, and are about how it is done', () => {
    for (const turn of [
      PAYMENT,
      'How do you make sure that a patient never gets the wrong medication?',
      'How do you make sure no invoice is paid twice?',
      'How would you make sure nothing gets lost between the two sites?',
      'How do you avoid double booking a room?',
      'How would you migrate the database with zero downtime?',
    ]) {
      expect(kindOf(turn), turn).toBe('approach');
      expect(asksWatertight(turn, 'approach'), turn).toBe(true);
    }
  });
  test('and not every wish to do well is one', () => {
    for (const turn of [
      'How do you ensure quality?',
      'How do you make sure you hit your target?',
      'How do you never lose patience with a difficult patient?',
      'How do you never miss a deadline?',
      'Tell me about a time you had to prove yourself.',
    ])
      expect(asksWatertight(turn, kindOf(turn)), turn).toBe(false);
  });
  test('keeping trouble away is not the same as being in it', () => {
    expect(kindOf('How do you prevent outages?')).toBe('approach');
    expect(kindOf('The site is down. How do you find out why?')).toBe('diagnose');
    expect(kindOf('What do you do if a patient gets the wrong medication?')).toBe('diagnose');
  });
});

test('simple words are asked for in many ways', () => {
  for (const turn of [
    'Explain blockchain in simple terms.',
    'Explain recursion like I am five.',
    'How would you explain an API to a non-technical person?',
    'Explain inflation to a child.',
  ])
    expect(asksSimply(turn), turn).toBe(true);
  expect(asksSimply('Explain blockchain.')).toBe(false);
});

test('the usual personal questions each have advice of their own', () => {
  for (const [turn, said] of [
    ['What is your biggest weakness?', 'A WEAKNESS'],
    ['Why did you leave your last job?', 'WHY THEY ARE LEAVING'],
    ['Where do you see yourself in five years?', 'THE FUTURE'],
    ['I see a gap in your resume in 2021.', 'A GAP'],
    ['Are you interviewing anywhere else?', 'OTHER OFFERS'],
    ['How do you handle stress on the ward?', 'HOW THEY HANDLE IT'],
    ['How do you deal with negative feedback?', 'HOW THEY HANDLE IT'],
    ['What would your last manager say about you?', 'HOW OTHERS SEE THEM'],
    ['What motivates you?', 'WHAT DRIVES THEM'],
    ['Why did you become a teacher?', 'WHAT DRIVES THEM'],
  ] as const)
    expect(commonNote(turn), turn).toContain(said);
  for (const turn of [
    'What is a mutex?',
    'How do you handle returns?',
    'What is a goal keeper?',
    // The same words about something else.
    'Why did you choose Kafka over RabbitMQ?',
    'What are the weaknesses of this design?',
    'How do you find the weaknesses of a student?',
    'What is a material weakness?',
    'Have you automated any processes?',
    'How would you describe our brand in three words?',
  ])
    expect(commonNote(turn), turn).toBe('');
});

test('integrate and differentiate are sums only with something to work out', () => {
  for (const [turn, kind] of [
    ['How would you integrate a payment gateway?', 'approach'],
    ['How do you integrate new employees into a team?', 'approach'],
    ['Differentiate between a process and a thread.', 'compare'],
    ['Integrate the function two x plus three.', 'calculate'],
    ['Differentiate x squared times sine x.', 'calculate'],
  ] as const)
    expect(kindOf(turn), turn).toBe(kind);
  expect(kindOf('After how many years does a claim for debt expire?')).not.toBe('personal');
});
