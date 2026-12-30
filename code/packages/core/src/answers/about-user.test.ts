import { describe, expect, test } from 'vitest';
import { profileSchema } from '../contracts';
import {
  closestLines,
  fromResume,
  levelNote,
  misheardIn,
  nearestLine,
  putRight,
  resumeLines,
} from './about-user';
import { planAnswer, type AnswerPlan } from './plan';
import { sessionMemoryText } from './session-memory';
import { kindOf } from './shapes';

// All three are made up.
const engineer = profileSchema.parse({
  resume:
    'Maya Lindqvist\nSenior software engineer, Stockholm. maya@example.com\n\nEXPERIENCE\n' +
    'Lumen Pay, Senior Engineer, 2021 to now\n' +
    '• Led the move of billing to an event-driven design used by 2 million users.\n' +
    '• Added idempotency keys to every charge: duplicates went from 40 a week to zero.\n' +
    '• Onboarded 6 engineers and kept releases weekly.\n' +
    'Northgate Labs, Software Engineer, 2018 to 2021\n' +
    '• Built the reporting API in TypeScript and PostgreSQL.\n' +
    '• Cut the slowest report from 40 seconds to 3.\n\n' +
    'SKILLS\nTypeScript, Go, PostgreSQL, Kafka, Kubernetes, AWS\n\n' +
    'EDUCATION\nKTH Royal Institute of Technology, MSc Computer Science, 2018',
  role: 'Staff Engineer, Payments',
  company: 'Contoso',
  advert:
    'Own the payments platform: reliability and duplicate charges. You will mentor engineers.',
});
const nurse = profileSchema.parse({
  // As a PDF gives it: one sentence over two lines, the job over three.
  resume:
    'Tomas Okafor\nRegistered Nurse\n\nWORK EXPERIENCE\nSt Brigid Hospital\nStaff Nurse, Emergency Department\n' +
    'March 2020 - present\n- Triage up to 45 patients a shift using the Manchester system.\n' +
    '- Started a sepsis checklist that cut time to antibiotics from 90 to\nless than 50 minutes.\n' +
    '- Mentor for 5 newly qualified nurses.\nRiverside Care Home\nCare Assistant\n2017 - 2020\n' +
    '- Looked after 12 residents, most of them with dementia.\n\nSKILLS\nTriage, wound care, IV therapy, Cerner',
  role: 'Charge Nurse',
  company: 'Eastfield General',
});

const plan = (profile: typeof engineer, question: string, before = '') =>
  planAnswer({
    profile,
    question,
    memory: before ? sessionMemoryText([], [{ question: before, answer: '• Yes.' }]) : '',
    transcript: '',
  });
const asked = (result: AnswerPlan) => {
  if (result.kind !== 'ask') throw new Error('expected a question for a model');
  return result;
};
const WHOLE = 'ABOUT THE USER (their own notes)';
const PROOF = "THE USER'S OWN PROOF";

describe('the resume, line by line', () => {
  test('a sentence broken over two lines is one again, under the job it belongs to', () => {
    const lines = resumeLines(nurse.resume);
    expect(lines).toContainEqual({
      text: 'Started a sepsis checklist that cut time to antibiotics from 90 to less than 50 minutes.',
      where: 'St Brigid Hospital, Staff Nurse, Emergency Department, March 2020 - present',
    });
    expect(lines.at(-1)).toEqual({
      text: 'Looked after 12 residents, most of them with dementia.',
      where: 'Riverside Care Home, Care Assistant, 2017 - 2020',
    });
  });
  test('names, addresses, headings and lists of skills are no statements', () => {
    const text = resumeLines(engineer.resume)
      .map((line) => line.text)
      .join('\n');
    expect(text).not.toMatch(/Maya|example\.com|SKILLS|Kafka, Kubernetes|KTH/);
    expect(resumeLines('')).toEqual([]);
  });
  test('the line that proves the point comes first, and an everyday word is no proof', () => {
    const best = (who: typeof engineer, turn: string) =>
      closestLines(who, turn, 'question').map((line) => line.text);
    expect(best(engineer, 'How would you prevent duplicate charges?')[0]).toMatch(/idempotency/);
    expect(best(engineer, 'How do you onboard new engineers?')[0]).toMatch(/Onboarded 6/);
    expect(best(nurse, 'How do you recognise sepsis?')[0]).toMatch(/sepsis checklist/);
    expect(best(nurse, 'A patient with dementia refuses medication. What do you do?')).toEqual([
      'Looked after 12 residents, most of them with dementia.',
    ]);
    for (const turn of [
      'What is a mutex?',
      'How would you design a rate limiter?',
      'How do you cook risotto?',
      'What is the capital of Peru?',
    ])
      expect(best(engineer, turn), turn).toEqual([]);
  });
});

describe('what of the resume goes with a question', () => {
  const sent = (who: typeof engineer, turn: string, before?: string) => {
    const { user } = asked(plan(who, turn, before));
    return user.includes(WHOLE) ? 'all' : user.includes(PROOF) ? 'proof' : 'nothing';
  };
  test('all of it for the user as a whole, though the question names nothing in it', () => {
    for (const turn of [
      'Tell me about yourself.',
      'Why should we hire you?',
      'What are your strengths?',
      'What is your biggest achievement?',
      'What are you most proud of?',
      'Why do you want this job?',
      'Where do you see yourself in five years?',
      'Why are you leaving your current job?',
      'Which databases have you worked with?',
      'How many years of experience do you have?',
      'What did you study?',
    ])
      expect(`${turn} ${sent(engineer, turn)}`).toBe(`${turn} all`);
  });
  test('nothing for a story it does not tell: a model would make one up from what is there', () => {
    for (const turn of [
      'What is your biggest weakness?',
      'Tell me about a time you failed.',
      'Tell me about a disagreement with your manager.',
      'Tell me about a mistake you made.',
      'Tell me about a difficult colleague.',
    ])
      expect(`${turn} ${sent(engineer, turn)}`).toBe(`${turn} nothing`);
    const told = {
      ...engineer,
      resume: `${engineer.resume}\n• Settled a conflict between two teams.`,
    };
    expect(sent(told, 'Tell me about a conflict at work.')).toBe('all');
  });
  test('only the proof for a question about a subject, and nothing for one about neither', () => {
    expect(sent(engineer, 'How would you prevent duplicate charges?')).toBe('proof');
    expect(sent(engineer, 'What is idempotency?')).toBe('proof');
    for (const turn of [
      'What is the capital of Australia?',
      'What is 17 times 23?',
      'How do you cook risotto?',
      'Do you have any questions for us?',
      'We are a team of ten people.',
    ])
      expect(`${turn} ${sent(engineer, turn)}`).toBe(`${turn} nothing`);
  });
  test('a follow-up gets what the question before it got', () => {
    const story = 'Tell me about the billing migration.';
    expect(sent(engineer, 'What was the hardest part?', story)).toBe('all');
    expect(sent(engineer, 'Which database did you use?', story)).toBe('all');
    expect(sent(engineer, 'Why?', 'What is a mutex?')).toBe('nothing');
  });
  test('whatever rides along, the answer is checked against the resume', () => {
    expect(asked(plan(engineer, 'Tell me about yourself.')).knowsUser).toBe(true);
    expect(asked(plan(engineer, 'How would you prevent duplicate charges?')).knowsUser).toBe(true);
    expect(asked(plan(engineer, 'What is a mutex?')).knowsUser).toBe(false);
  });
  test('the best facts are named only when the job, not the question, has to choose', () => {
    const note = 'SEEM TO FIT THIS QUESTION AND THIS JOB BEST';
    expect(asked(plan(engineer, 'Why should we hire you?')).user).toContain(note);
    expect(asked(plan(engineer, 'Which databases have you worked with?')).user).not.toContain(note);
  });
  test('a role with no resume line behind it still works', () => {
    const bare = { ...engineer, resume: 'I have worked in kitchens for ten years, mostly pastry.' };
    expect(fromResume(bare, 'Tell me about yourself.', 'introduction').all).toBe(true);
    expect(closestLines(bare, 'How do you make puff pastry?', 'question')).toHaveLength(1);
  });
});

describe('experience the resume does not show', () => {
  test('a close relative that it does show opens the answer, and the rest is left to the user', () => {
    expect(nearestLine('Have you worked with RabbitMQ?', engineer.resume)).toBe(
      '• I have worked with Kafka, which does a similar job; with RabbitMQ itself, [say how far you have used it].\n',
    );
    expect(nearestLine('Have you used Epic?', nurse.resume)).toContain('Cerner');
    expect(nearestLine('Have you used Terraform?', engineer.resume)).toBe('');
    expect(nearestLine('What is a mutex?', engineer.resume)).toBe('');
    // "Go" the language, not the verb, and "R" only as a name.
    expect(nearestLine('Are you ready to go?', 'Python')).toBe('');
  });
  test('a relative counts only where the resume says that they work with it', () => {
    for (const [turn, resume] of [
      ['Have you used Jira?', 'Fitted linear models to three years of sales.'],
      ['Have you used GraphQL?', 'Cleaned the rest of the data by hand.'],
      ['Have you worked with Scrum?', 'Handled chemicals in a safe way.'],
      ['Have you used Airflow?', 'School Prefect, 2014'],
      ['Have you used Kubernetes?', 'Currently learning Docker.'],
      ['Have you used Kubernetes?', 'I have never used Docker.'],
    ] as const)
      expect(nearestLine(turn, resume), turn).toBe('');
    expect(nearestLine('Have you used Jira?', 'Tools: Linear, Notion')).toContain('Linear');
    expect(nearestLine('Have you used GraphQL?', 'Built services in REST for a bank.')).toContain(
      'REST',
    );
  });
  test('it stands before the advice of the model, also after a restart', () => {
    const result = asked(plan(engineer, 'Have you worked with RabbitMQ?'));
    expect(result.experience).toBe(true);
    expect(result.cue).toContain('Kafka');
    expect(result.user).not.toContain('Lumen Pay');
  });
});

describe('the level of the job', () => {
  test('is read from its title', () => {
    for (const role of ['Junior Developer', 'Graduate Trainee', 'Marketing Intern'])
      expect(levelNote(role), role).toContain('starting job');
    for (const role of ['Head of Sales', 'Charge Nurse', 'Engineering Manager', 'Head Chef', 'CTO'])
      expect(levelNote(role), role).toContain('leads people');
    for (const role of ['Senior Accountant', 'Lead Designer', 'Staff Engineer, Payments'])
      expect(levelNote(role), role).toContain('senior job');
    for (const role of [
      'Primary School Teacher',
      'Product Manager',
      'Data Engineer',
      'Electrician',
    ])
      expect(levelNote(role), role).toBe('');
  });
  test('and is told only where it changes the answer', () => {
    expect(asked(plan(engineer, 'How would you split a monolith?')).user).toContain('LEVEL:');
    expect(asked(plan(engineer, 'What is the capital of Peru?')).user).not.toContain('LEVEL:');
  });
});

describe('names the speech recognition gets wrong', () => {
  test('are matched by sound with what the user gave', () => {
    const means = (turn: string, words: string[] = []) =>
      misheardIn(turn, engineer, words).map(({ heard, means: name }) => `${heard}=${name}`);
    expect(means('Do you have experience with coober netties?')).toEqual([
      'coober netties=Kubernetes',
    ]);
    expect(means('How did you use post gres q l there?')).toEqual(['post gres q l=PostgreSQL']);
    expect(means('Tell me about lemon pie.', ['Lumen Pay'])).toEqual(['lemon pie=Lumen Pay']);
    expect(means('Have you used Kubernetes and Kafka?')).toEqual([]);
    expect(means('How do you keep a team calm under pressure?')).toEqual([]);
  });
  test('the right name decides what the question is about, the model sees both', () => {
    const { user } = asked(plan(engineer, 'Do you have experience with coober netties?'));
    expect(user).toContain(WHOLE);
    expect(user).toContain('answer this):\nDo you have experience with coober netties?');
    expect(user).toContain('PROBABLY MISHEARD: "coober netties" may be Kubernetes.');
    expect(putRight('Is it air flow?', [{ heard: 'air flow', means: 'Airflow' }])).toBe(
      'Is it Airflow?',
    );
  });
});

test("today's date is told, so that years can be counted", () => {
  const { user } = asked(
    planAnswer(
      {
        profile: engineer,
        question: 'How long have you been at Lumen Pay?',
        memory: '',
        transcript: '',
      },
      new Date(2026, 11, 27),
    ),
  );
  expect(user).toContain('TODAY IS Sunday, 27 December 2026.');
  expect(user).toContain(WHOLE);
  expect(kindOf('What day is it today?')).toBe('explain');
});
