/**
 * What the user told Aced about the interview: the job, the employer and, if they pasted it, the
 * advert. It needs nothing from the rest of the app, so it can be tested on its own.
 */

/** What the user said, in setup, the interview is for. Any part may be missing. */
export interface Interview {
  job?: string;
  company?: string;
  /** The job advert, pasted by the user. */
  description?: string;
}

/**
 * The advert without the runs of spaces and empty lines that a web page leaves in it. It goes with
 * every question, so it is paid for every time.
 */
const squeezed = (advert: string): string =>
  advert
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();

/**
 * One instruction naming the job and the employer. Without it every answer is written for nobody
 * in particular, and the model fills the gap by assuming a technology job. With only a name, the
 * name is all that is known about the company, and the instruction says so. With the advert, what
 * the advert says is known and nothing more: it is the one place the model may take facts about
 * the role and the employer from.
 */
export function interviewNote(interview?: Interview): string {
  const job = interview?.job?.trim();
  const company = interview?.company?.trim();
  const description = squeezed(interview?.description ?? '');
  if (!job && !company && !description) return '';
  const what =
    job && company
      ? `the job of ${job} at ${company}`
      : job
        ? `the job of ${job}`
        : company
          ? `a job at ${company}`
          : 'the job in the advert below';
  const shape =
    `THE INTERVIEW (told by the user): this is for ${what}. A question about the work, the field or the user is ` +
    'answered for that job: its everyday tasks, its vocabulary, what its interviewers look for. A question about ' +
    'anything else (general knowledge, another field, a puzzle, small talk) is answered as what it is, without ' +
    'steering back to the job. ';
  if (description) {
    return (
      shape +
      "Below is the JOB ADVERT the user pasted. It REPLACES 'you know nothing about the company or the job' " +
      'for what it says, and only for that: the duties, the skills asked for, and what it says about the ' +
      'employer. Use its own words where they fit - when asked why this job or why this company, name ' +
      'things written in it; when asked about strengths or fit, tie them to what it asks for. Anything ' +
      'the advert does not say about the employer (its size, values, products, news) is still a [blank]. ' +
      'It says what the job needs, NOT what the user has done: never turn a requirement into a claim ' +
      "about the user's past. Do not recite it.\n" +
      `JOB ADVERT:\n${description}`
    );
  }
  return (
    shape +
    (company
      ? `You may say the company's name, ${company}, but you know nothing else about it: what it sells, its ` +
        'size, its values and its news stay a [blank].'
      : 'The employer is unknown.')
  );
}
