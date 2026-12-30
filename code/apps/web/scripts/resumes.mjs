/** The sample interviews on the website: four resumes, and what ACED makes of one line of each. The
 * people, firms and schools are made up; the pages are set the way people in that work set them.
 * Everything an answer says about the person stands on that resume, as the app's own rules ask.
 * [Brackets] go around what gets marked on the page, {braces} around the words that the line and
 * the answer share. */
const resumes = [
  {
    field: 'Engineer',
    look: 'latex',
    name: 'Arjun Mehta',
    file: 'Arjun-Mehta-resume.pdf',
    contact: ['Bengaluru, India', '_arjun.mehta@example.com_', '_LinkedIn_', '_GitHub_'],
    parts: [
      [
        'Summary',
        'Backend engineer with seven years on payment and logistics systems. Mostly Go, Java and PostgreSQL. I like slow queries, clear tests and quiet on-call weeks.',
      ],
      [
        'Experience',
        {
          rows: [
            ['Senior Backend Engineer', 'Jul 2022 – Present'],
            ['Kestrel Pay', 'Bengaluru, India'],
          ],
          did: [
            '[Found {a race in the order cache} that was losing about 30 orders a day; fixed it with a Redis lock and a test that runs two checkouts at once]',
            '[Moved 40 million payments a month to a new PostgreSQL ledger with no downtime by running {old and new side by side} for six weeks and comparing every row]',
            'Cut checkout p99 from 900 ms to 210 ms by batching database reads and queueing fraud checks',
            'On call for 14 services; wrote the incident guide that three other teams now follow',
            'Mentor two graduate engineers, both promoted within 18 months',
          ],
        },
        {
          rows: [
            ['Backend Engineer', 'Jun 2019 – Jun 2022'],
            ['Harbour Logistics', 'Pune, India'],
          ],
          did: [
            'Built the shipment tracking API (Java, Spring Boot, Kafka) that 300 partners use, about 1,200 requests a second at peak',
            'Halved night-time alerts by rewriting the rules behind them and deleting 60 that nobody acted on',
            'Replaced a nightly CSV import with change data capture, so stock counts are minutes old, not a day',
          ],
        },
        {
          rows: [
            ['Engineering Intern', 'Jan 2019 – May 2019'],
            ['Harbour Logistics', 'Pune, India'],
          ],
          did: [
            'Wrote a Python tool that matches carrier invoices to shipments and flags double billing',
          ],
        },
      ],
      [
        'Projects',
        {
          rows: [['rowdiff | _Go, PostgreSQL_', '2023']],
          did: [
            'Compares two live tables without locking them. Written for the ledger move, now open source',
          ],
        },
      ],
      [
        'Technical Skills',
        'Languages: Go, Java, Python, SQL, Bash',
        'Data: PostgreSQL, Redis, Kafka, ClickHouse, Elasticsearch',
        'Infrastructure: Docker, Kubernetes, Terraform, AWS, Grafana, OpenTelemetry',
      ],
      [
        'Education',
        {
          rows: [
            ['Sahyadri Institute of Technology', 'Pune, India'],
            ['B.Tech in Computer Science, CGPA 8.7/10', 'Aug 2015 – May 2019'],
          ],
        },
      ],
    ],
    by: ['Engineering manager', 'engineering'],
    asked: [
      {
        ask: 'Tell me about a hard bug you fixed.',
        say: 'We kept losing orders. I traced it to {a race in the order cache}.',
        add: 'A Redis lock fixed it, and a test keeps it fixed.',
      },
      {
        ask: 'How would you replace a system that can’t go down?',
        say: 'I’d run {old and new side by side} until every row matches.',
        add: 'It moved 40 million payments a month with no downtime.',
      },
    ],
  },
  {
    field: 'Quant',
    look: 'times',
    name: 'Sofia Lindqvist',
    file: 'Lindqvist_CV_2026.pdf',
    contact: ['London, UK', '+44 20 7946 0142', '_sofia.lindqvist@example.com_'],
    parts: [
      [
        'Education',
        {
          rows: [
            ['Ashcombe University', 'London, UK'],
            ['MSc in Statistics, Distinction', 'Sep 2020 – Sep 2021'],
          ],
          did: ['Dissertation: covariance shrinkage for short return histories (78/100)'],
        },
        {
          rows: [
            ['Norrvik University', 'Norrvik, Sweden'],
            ['BSc in Mathematics, average grade 4.8 of 5', 'Aug 2017 – Jun 2020'],
          ],
          did: [
            'Courses: measure theory, stochastic processes, numerical analysis, econometrics, optimisation',
          ],
        },
      ],
      [
        'Experience',
        {
          rows: [
            ['Tidewell Capital', 'London, UK'],
            ['Quantitative Researcher, Equities', 'Oct 2021 – Present'],
          ],
          did: [
            '[Built an intraday mean-reversion signal on 1,800 European stocks; it kept a Sharpe ratio of 1.4 over {two years of unseen data}]',
            '[{Retired a carry strategy} once trading costs passed its edge, and wrote the review the team still uses]',
            'Cut the time to test a new idea from two days to three hours by moving the backtest to Polars and C++',
            'Present new signals, and the ones that failed, to the investment committee every month',
          ],
        },
        {
          rows: [
            ['Marsh Street Trading', 'London, UK'],
            ['Research Intern, Futures', 'Jun 2020 – Aug 2020'],
          ],
          did: [
            'Cleaned ten years of futures prices (rolls, bad ticks, holidays) and wrote the checks that keep them clean',
            'Estimated slippage for 22 contracts from 14 months of fills',
          ],
        },
        {
          rows: [
            ['Ashcombe University', 'London, UK'],
            ['Teaching Assistant, Probability Theory', 'Jan 2021 – Jun 2021'],
          ],
          did: [
            'Taught two weekly classes of 25 students and wrote the problem sheets on martingales',
            'Rated 4.7 of 5 by students, the highest in the department that term',
          ],
        },
      ],
      ['Papers', 'S. Lindqvist, “Covariance shrinkage when history is short”, working paper, 2022'],
      [
        'Skills & Interests',
        'Programming: Python (NumPy, Polars, statsmodels), C++20, SQL, kdb+/q, Git',
        'Languages: Swedish (native), English (fluent), German (basic)',
        'Interests: Half marathons (best 1:38), correspondence chess, sea kayaking',
      ],
    ],
    by: ['Head of research', 'research'],
    asked: [
      {
        ask: 'How do you know a signal isn’t just overfit?',
        say: 'My last one had to survive {two years of unseen data} first.',
        add: 'It kept a Sharpe of 1.4 all the way through.',
      },
      {
        ask: 'Tell me about a strategy that stopped working.',
        say: 'I {retired a carry strategy} once trading costs passed its edge.',
        add: 'I wrote up why, and the team still uses that review.',
      },
    ],
  },
  {
    field: 'Designer',
    look: 'swiss',
    name: 'Lena Okafor',
    file: 'Lena Okafor Resume.pdf',
    title: 'Senior Product Designer',
    contact: ['Berlin', '_lena@example.com_', '_Portfolio_', '_LinkedIn_'],
    parts: [
      [
        'Profile',
        'Nine years of product design for web and mobile, in travel, health and finance. I start with interviews and stay until the code ships.',
      ],
      [
        'Experience',
        {
          rows: [
            ['Senior Product Designer', 'Mar 2020 – Present'],
            ['Northlight, Berlin', ''],
          ],
          did: [
            '[Cut the sign-up form from eleven fields to four after {watching people use it} in 14 sessions; completion rose from 52% to 71%]',
            '[{Dropped a redesign} of the home page after three weeks, when tests showed that people could not find search]',
            'Built the design system six product teams share: 94 components, Figma and React',
            'Lead three designers; run the weekly critique and the hiring exercise',
          ],
        },
        {
          rows: [
            ['Product Designer', 'Sep 2017 – Feb 2020'],
            ['Studio Marl, Hamburg', ''],
          ],
          did: [
            'Designed booking apps for two hotel groups, iOS and Android',
            'Ran the weekly user sessions, with engineers in the room',
            'Moved the studio from Sketch to Figma and trained 11 people',
          ],
        },
        {
          rows: [
            ['Working Student, UX', 'Oct 2015 – Aug 2017'],
            ['Hafenlinie, Hamburg', ''],
          ],
          did: [
            'Drew wireframes and ran usability tests for a ferry booking site',
            'Rewrote the error messages; support calls about payment fell by a third',
          ],
        },
      ],
      [
        'Education',
        {
          rows: [
            ['BA in Interaction Design', '2014 – 2017'],
            ['Holm School of Design, Hamburg', ''],
          ],
        },
      ],
      [
        'Tools',
        'Figma, Framer, ProtoPie, After Effects, HTML and CSS, enough React for a pull request',
      ],
      ['Talks', '“Fewer fields”, Berlin product design meetup, 2023'],
      ['Languages', 'English (native), German (C1)'],
    ],
    by: ['Design lead', 'design'],
    asked: [
      {
        ask: 'Sign-ups dropped after a redesign. What would you do?',
        say: 'I’d start by {watching people use it}, before I change a thing.',
        add: 'Last time, that took sign-up from 52% to 71%.',
      },
      {
        ask: 'Tell me about a time you were wrong.',
        say: 'I {dropped a redesign} after three weeks. Tests proved me wrong.',
        add: 'Losing three weeks was cheaper than shipping it.',
      },
    ],
  },
  {
    field: 'Lawyer',
    look: 'formal',
    name: 'Rohan Kapoor',
    file: 'Rohan Kapoor CV.pdf',
    contact: ['Mumbai, India', '_rohan.kapoor@example.com_', 'Advocate, enrolled 2018'],
    parts: [
      [
        'Profile',
        'Commercial lawyer with eight years in technology and retail contracts. Drafts, reviews and negotiates supply, software and services agreements for clients in India and the UK.',
      ],
      [
        'Professional Experience',
        {
          rows: [
            ['Vale & Orrin LLP, Mumbai', 'April 2021 – Present'],
            ['Senior Associate, Commercial Contracts', ''],
          ],
          did: [
            '[Found {an uncapped indemnity} in a supply agreement the day before signing and had it capped at twelve months of fees]',
            '[Wrote the {two-page guide} to contract risk that a client’s sales team uses on every deal]',
            'Review about 120 supplier contracts a year; cut the average turnaround from nine days to four',
            'Led three software licence renewals worth Rs 42 crore in total',
          ],
        },
        {
          rows: [
            ['Vale & Orrin LLP, Mumbai', 'July 2018 – March 2021'],
            ['Associate', ''],
          ],
          did: [
            'Drafted supply, distribution and services agreements for the commercial team',
            'Assisted in two arbitrations over late delivery, both settled before the hearing',
            'Ran the due diligence data room for a retail acquisition (1,400 documents)',
          ],
        },
        {
          rows: [
            ['Internships', '2015 – 2017'],
            ['Chambers of a senior advocate; in-house team of a consumer goods company', ''],
          ],
          did: [
            'Researched case law on limitation of liability and prepared briefing notes for hearings',
          ],
        },
      ],
      [
        'Education',
        {
          rows: [
            ['Konkan Law College, Mumbai', '2013 – 2018'],
            ['BA LLB (Hons), First Class', ''],
          ],
          did: [
            'Editor of the student law review; semi-finalist, national contract drafting competition',
          ],
        },
      ],
      ['Publications', '“How to read an indemnity”, Konkan Student Law Review, 2017'],
      ['Admission', 'Bar Council of Maharashtra and Goa, 2018'],
      ['Languages', 'English, Hindi, Marathi'],
    ],
    by: ['Hiring partner', 'legal'],
    asked: [
      {
        ask: 'Tell me about a risk you caught in a contract.',
        say: 'I found {an uncapped indemnity} the day before signing.',
        add: 'We had it capped at twelve months of fees.',
      },
      {
        ask: 'How do you explain legal risk to a sales team?',
        say: 'With a {two-page guide}, in their words, not ours.',
        add: 'A client’s sales team uses mine on every deal.',
      },
    ],
  },
];

const on = (i) => (i ? '' : ' is-on');

/** The values index.html asks for. `escape` makes text safe to put into HTML. */
export const story = (escape) => {
  const plain = (text) => text.replace(/[[\]{}_]/g, '');
  /** _Underscores_ stand for what is set apart: a link, or the tools behind a project. */
  const ink = (text) =>
    escape(text)
      .replace(/_(.+?)_/g, '<u>$1</u>')
      .replace(/\{(.+?)\}/, '<b>$1</b>');
  const line = (text) =>
    text.startsWith('[')
      ? `<li data-cv-line><span class="cv-mark">${ink(text.slice(1, -1))}</span></li>`
      : `<li>${ink(text)}</li>`;
  const item = (one) => {
    if (typeof one === 'string') {
      const [, lead, rest] = one.match(/^([A-Z]\w+): (.+)$/) ?? [];
      return `<p class="cv-text">${lead ? `<b>${escape(lead)}:</b> ${escape(rest)}` : escape(one)}</p>`;
    }
    const rows = one.rows.map(
      ([left, right], i) =>
        `<p class="cv-row${i ? ' is-under' : ''}"><span>${ink(left)}</span><span>${escape(right)}</span></p>`,
    );
    const did = one.did ? `<ul>${one.did.map(line).join('')}</ul>` : '';
    return `<div class="cv-item">${rows.join('')}${did}</div>`;
  };
  const paper = (
    { look, name, title, contact, parts },
    i,
    hook = ' data-paper',
  ) => `<div class="cv cv-${look}${on(i)}"${hook}>
      <p class="cv-name">${escape(name)}</p>
      ${title ? `<p class="cv-title">${escape(title)}</p>` : ''}
      <p class="cv-contact">${contact.map((one) => `<span>${ink(one)}</span>`).join('')}</p>
      ${parts
        .map(
          ([head, ...items]) => `<div class="cv-part">
        <p class="cv-head">${escape(head)}</p>
        <div>${items.map(item).join('')}</div>
      </div>`,
        )
        .join('\n      ')}
    </div>`;
  /** The lines of a resume that get marked, in the order they are asked about. */
  const marked = ({ parts }) =>
    parts
      .flatMap(([, ...items]) => items.flatMap((one) => one.did ?? []))
      .filter((text) => text.startsWith('['));
  const turns = resumes.flatMap((resume, cv) =>
    resume.asked.map((turn, nth) => {
      const from = marked(resume)[nth];
      const shared = [from, turn.say].map((text) => text?.match(/\{(.+?)\}/)?.[1].toLowerCase());
      if (!shared[0] || shared[0] !== shared[1])
        throw new Error(`${resume.name}: line and answer ${nth + 1} share no words`);
      return { ...turn, cv, nth, from };
    }),
  );
  return {
    // The first one again, as a plain picture, for the part about the setup.
    setupPaper: paper(resumes[0], 0, '').replaceAll(' data-cv-line', ''),
    storyTabs: resumes
      .map(
        ({ field }, i) =>
          `<button type="button" role="tab" id="story-tab-${i}" aria-controls="story-panel" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}" data-story-tab><i aria-hidden="true"></i>${escape(field)}</button>`,
      )
      .join('\n'),
    storyFaces: resumes
      .map(
        ({ by }, i) =>
          `<img class="story-face${on(i)}" src="/media/resume/${by[1]}.webp" width="160" height="160" alt="" loading="lazy" decoding="async" data-story-who />`,
      )
      .join('\n'),
    storyRoles: resumes
      .map(({ by }, i) => `<p class="story-role${on(i)}" data-story-who>${escape(by[0])}</p>`)
      .join('\n'),
    storyFiles: resumes
      .map(
        ({ file }, i) =>
          `<p class="story-file${on(i)}" data-story-who><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>${escape(file)}<span>Sample</span></p>`,
      )
      .join('\n'),
    // The first line is marked from the start, for visitors without scripts.
    storyPapers: resumes
      .map((resume, i) => paper(resume, i))
      .join('\n')
      .replace('<li data-cv-line>', '<li class="is-read" data-cv-line>'),
    storyAsks: turns
      .map(({ ask }, i) => `<p class="story-ask${on(i)}" data-story-ask>${escape(ask)}</p>`)
      .join('\n'),
    storySays: turns
      .map(
        (
          { ask, say, add, cv, nth, from },
          i,
        ) => `<div class="story-say${on(i)}" data-story-say data-cv="${cv}" data-line="${nth}">
        <p class="ov-q" aria-hidden="true">${escape(ask)}</p>
        <p class="ov-say">${ink(say)}</p>
        <p class="ov-ln ov-pt">${escape(add)}</p>
        <p class="sr-only">From this line of the resume: ${escape(plain(from))}</p>
      </div>`,
      )
      .join('\n'),
  };
};
