import type { Profile } from '../contracts';
import { resumeLines } from './about-user';

/**
 * The names that an interview is likely to be about: tools, products, employers, clients. They stand
 * in the resume and in the job advert, and a speech service gets exactly these wrong. So they are
 * told to it, after the user's own list.
 *
 * A wrong one does harm, because it is then heard where it was not said. So nothing is taken that is
 * an everyday word (Spark, React and Snowflake are heard right without help) or sounds like one: with
 * "ICU" in the list, "I see you worked there" becomes "ICU worked there", and Xero, Qlik, Prophet and
 * EC2 sound like zero, click, profit and "easy to". That leaves all abbreviations out too, which a
 * speech service knows how to spell. Nor is the user's own name taken.
 */

const listed = (text: string): string[] => text.split(/\s*[,\n]\s*/).filter(Boolean);

/** Written like any other word, and still no English. */
const KNOWN = listed(`
  Kubernetes, Kafka, Terraform, Ansible, Grafana, Prometheus, Istio, Kibana, Elasticsearch, Logstash, Splunk
  Datadog, Dynatrace, New Relic, Jenkins, Bitbucket, Nginx, Tomcat, Podman, Vagrant, Nagios, Zabbix, Pulumi
  Redis, Cassandra, Couchbase, Postgres, PostgreSQL, SQLite, Firestore, Firebase, Supabase, Memcached, Neo4j
  Heroku, Vercel, Netlify, Cloudflare, Akamai, Databricks, Hadoop, Flink, Trino, dbt, Fivetran, Airbyte
  Dagster, Informatica, Talend, Alteryx, Tableau, Metabase, Power BI, Anaplan, Hyperion
  Django, Laravel, Symfony, Redux, Svelte, Webpack, GraphQL, gRPC, Hibernate, Mockito, Pytest, Log4j
  Selenium, Cypress, Appium, Kotlin, Golang, Haskell, Erlang, Clojure, COBOL, Solidity, Ethereum
  Keras, scikit-learn, Hugging Face, Pinecone, Milvus, Weaviate, Qdrant, Ollama, Kubeflow, Mistral
  Okta, Keycloak, Wireshark, Nessus, Metasploit, Fortinet, Zscaler, Cisco, Citrix, Nutanix, Xamarin
  Arduino, Raspberry Pi, Verilog, Simulink, MATLAB
  Salesforce, Zoho, Marketo, Pardot, Mailchimp, Klaviyo, Mixpanel, Semrush, Ahrefs, Hootsuite, Shopify, Magento
  Zendesk, Freshdesk, Freshworks, ServiceNow, Ariba, Coupa, SuccessFactors, Darwinbox, Keka, Naukri
  Bloomberg, Refinitiv, Murex, Finacle, Temenos, Razorpay, Paytm, Cashfree, Klarna, Adyen, Jira, Trello, Asana
  Kanban, Kaizen, EBITDA, HIPAA, FIDIC, SCADA
  Figma, Canva, Zeplin, Lightroom, Ansys, Abaqus, CATIA, Revit, Navisworks, Primavera, STAAD Pro, ETABS
  Cerner, Meditech, Veeva, Medidata, Minitab
`);

/** Spelt like a name, and known to everybody, or no name at all. */
const LEFT_OUT = new Set(
  listed(`
  JavaScript, TypeScript, PowerPoint, LinkedIn, YouTube, WhatsApp, iPhone, macOS, GitHub, WordPress, DevOps
  BTech, MTech, BPharm, MPharm, MPhil
`).map((word) => word.toLowerCase()),
);

/** Written with a capital in many a resume, and still no name; or a name that is an everyday word. */
const EVERYDAY = new Set(
  (
    'sales marketing finance financial engineering product products design operations legal support success customer ' +
    'customers human resources management leadership senior junior executive executives board government national state ' +
    'district university college school institute department ministry bachelor bachelors master masters diploma degree ' +
    'computer science sciences technology technologies information commerce arts business administration machine learning ' +
    'deep data analytics analysis artificial intelligence natural language processing vision cloud web mobile software ' +
    'hardware network networks networking security cyber agile scrum lean quality assurance testing project projects ' +
    'program programs portfolio supply chain retail healthcare health care banking insurance education fortune top best ' +
    'award awards employee employees year years month quarter annual international global regional local class grade level ' +
    'phase tier team teams client clients vendor vendors partner partners stakeholder stakeholders services service ' +
    'home first second third final present current remote hybrid the our your this these all any key main general head ' +
    'core new old full stack front back end big code studio next native street line test tests career physics chemistry ' +
    'biology maths mathematics english history growth risk safety special needs needed curriculum committee emergency ' +
    'department night shift black white red blue green gold silver platinum group company office branch field sector ' +
    'public private social media digital content brand people culture talent training trainer campus campaign club ' +
    'council court bench bar trust house party army navy force police church temple hospital clinic ward unit theatre ' +
    'cricket football hockey badminton tennis chess music dance yoga reading writing travel sport sports games winner ' +
    // Times, languages and places
    'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august ' +
    'september october november december diwali christmas english hindi tamil telugu kannada marathi bengali gujarati ' +
    'punjabi urdu spanish french german italian dutch portuguese russian japanese chinese korean arabic mandarin ' +
    'north south east west central asia europe africa america american india indian british kingdom states emirates ' +
    'mumbai delhi bengaluru bangalore hyderabad chennai pune kolkata gurgaon gurugram noida ahmedabad jaipur kochi ' +
    'indore lucknow nagpur maharashtra karnataka kerala gujarat punjab london paris berlin munich frankfurt zurich ' +
    'geneva amsterdam dublin singapore dubai tokyo sydney melbourne toronto york boston chicago seattle austin texas ' +
    'california germany france spain italy switzerland netherlands canada australia china japan brazil mexico ' +
    // Names that everybody knows or that are words
    'google microsoft amazon apple facebook meta netflix twitter instagram excel word office outlook windows linux ' +
    'android python java photoshop chrome zoom docker spark react angular node spring boot swift rust flask snowflake ' +
    'airflow hive oracle azure express looker tally epic stripe square segment notion slack linear sketch lever ' +
    'greenhouse lattice workday concur temporal prophet amplitude braze plaid drift storm sentry vault consul nomad ' +
    'puppet postman swagger cucumber canvas flutter unity unreal blender phoenix falcon comet neptune apollo harvest ' +
    'bubble mural outreach chorus discover target orange sprint shell fidelity visa sigma scale scala stata'
  ).split(' '),
);

const MONTH =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|present|current|now|today)\b/i;
const YEAR = /\b(?:19|20)\d{2}\b/;
const TITLE =
  /\b(?:engineer|developer|programmer|architect|designer|manager|director|head|lead|leader|officer|executive|associate|assistant|analyst|consultant|specialist|generalist|coordinator|administrator|supervisor|intern|internship|trainee|apprentice|president|vp|founder|owner|partner|scientist|researcher|accountant|auditor|teacher|lecturer|professor|tutor|nurse|doctor|physician|pharmacist|technician|operator|representative|agent|advisor|adviser|recruiter|editor|writer|producer|chef|clerk|cashier|freelance\w*|volunteer|tester|buyer|planner|strategist|counsel|lawyer|advocate|secretary|receptionist|sde|swe|qa)\b/i;
const COMPANY_FORM = /\s*\b(?:pvt|private|ltd|limited|inc|llc|llp|gmbh|corp|plc|co)\b\.?/gi;
/** The end of one heading and the beginning of the next, run together by a PDF: "SkillsHubSpot". */
const RUN_IN =
  /^(?:experience|skills?|education|summary|projects?|profile|languages?|tools|senior|junior|india|remote)$/i;

/** Addresses and numbers, which are nobody's business here. */
const PRIVATE =
  /\S+@\S+|(?:https?:\/\/|www\.)\S+|\S+\.(?:com|in|org|net|io|dev|ai|co|app|me)\/\S*|\+?\d[\d ()-]{8,}\d/gi;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** The endings of everyday words: "Compliance", "Educational", "Weekends". */
const ENDING =
  /(?:tion|ment|ness|ings?|ance|ence|ity|ship|ism|ics|al|ous|ful|able|ible|ive|ary|ory|ers|ies|self|days?|ends?|ed|ly)s?$/i;
const isEveryday = (word: string): boolean =>
  EVERYDAY.has(word.toLowerCase()) || ENDING.test(word) || TITLE.test(word);
const inCapitals = (word: string): boolean => /^\p{Lu}+s?$/u.test(word);

const KNOWN_NAME = new RegExp(
  `(?<![\\p{L}\\d.@/-])(?:${KNOWN.map(escaped).join('|')})(?![\\p{L}\\d@]|[-/.]\\p{L})`,
  'giu',
);
const SPELLING = new Map(KNOWN.map((name) => [name.toLowerCase(), name]));

/** A capital inside: no everyday word is spelt so. */
function isSpeltAsName(word: string): boolean {
  if (word.length < 5 || !/\p{L}\p{Lu}/u.test(word) || inCapitals(word) || /JS$/.test(word))
    return false;
  const parts = word.split(/(?<=\p{Ll})(?=\p{Lu})/u);
  return !parts.some((part) => RUN_IN.test(part) || TITLE.test(part) || MONTH.test(part));
}

/** Names that are known, and names by their spelling, in the order in which they come. */
function toolsIn(text: string): string[] {
  const found: Array<{ name: string; at: number }> = [];
  for (const match of text.matchAll(KNOWN_NAME))
    found.push({ name: SPELLING.get(match[0].toLowerCase()) ?? match[0], at: match.index });
  for (const match of text.matchAll(/(?<![\p{L}\d.&-])\p{L}+(?![\p{L}&-]|\.\p{L})/gu))
    if (isSpeltAsName(match[0])) found.push({ name: match[0], at: match.index });
  return found.sort((a, b) => a.at - b.at).map(({ name }) => name);
}

const NAME = "\\p{Lu}[\\p{L}'’-]*(?:\\s+(?:&\\s+)?\\p{Lu}[\\p{L}'’-]*){0,3}";
const NAMES_AFTER = new RegExp(
  `(?<![\\p{L}\\d])(?:[Aa]t|[Kk]nowledge\\s+of|with|for|from|by|using|via|in|like)\\s+(${NAME}(?:(?:,\\s+|\\s+(?:and|or)\\s+)${NAME})*)`,
  'gu',
);

/** Names in a sentence, where a name stands: "payments for Zyvotek", "budgets in Pigment". */
function namesInSentences(text: string): string[] {
  // In a language that writes other words with a capital too, a capital says nothing.
  if ((text.match(/\b(?:the|and|with|for)\b/gi) ?? []).length < 4) return [];
  const names: string[] = [];
  for (const line of text.split(/\n|(?<=[.!?])\s+/)) {
    const words = line.match(/\p{L}+/gu) ?? [];
    // Nor does it in a line of which most words have one.
    if (words.length < 5 || words.filter((word) => /^\p{Ll}/u.test(word)).length < words.length / 2)
      continue;
    for (const match of line.matchAll(NAMES_AFTER))
      names.push(
        ...match[1]!.split(/,\s+|\s+(?:and|or)\s+/).map((name) => name.replace(/['’]s?$/u, '')),
      );
  }
  const alsoSmall = (word: string): boolean =>
    new RegExp(`(?<![\\p{L}\\d])${escaped(word.toLowerCase())}(?![\\p{L}\\d])`, 'u').test(text);
  return names.filter((name) => {
    const words = name.match(/\p{L}+/gu) ?? [];
    return words.some(
      (word) => word.length >= 5 && !isEveryday(word) && !inCapitals(word) && !alsoSmall(word),
    );
  });
}

/** Whether a name is the user's own: a resume begins with it, and most email addresses have it. */
function isTheirs(resume: string): (name: string) => boolean {
  const [top = ''] = resume.trim().split('\n');
  const own = YEAR.test(top) ? '' : top.split(/\s*[,|•·–—(\t:]\s*|\s-\s/)[0]!.trim();
  const mail = (/\S+(?=@\S)/.exec(resume)?.[0] ?? '').toLowerCase();
  return (name) =>
    name === own ||
    name
      .toLowerCase()
      .split(' ')
      .some((word) => word.length > 3 && mail.includes(word));
}

/** Whom they worked for. The heading of a job has a title and a year: it is the other part. */
function employersIn(resume: string): string[] {
  const theirs = isTheirs(resume);
  const headings = new Set(resumeLines(resume).map(({ where }) => where));
  return [...headings].flatMap((heading) => {
    if (!YEAR.test(heading) || !TITLE.test(heading)) return [];
    const name = heading
      .split(/\s*(?:[,|•·–—()\t:]|\s-\s|\s@\s|\bat\b)\s*/)
      .map((part) => part.replace(COMPANY_FORM, '').trim())
      .find(
        (part) =>
          !theirs(part) &&
          /^\p{Lu}/u.test(part) &&
          /\p{Ll}{2}|\p{Lu}{5}/u.test(part) &&
          part.split(' ').length <= 5 &&
          ![TITLE, YEAR, MONTH].some((other) => other.test(part)) &&
          !part.split(' ').every(isEveryday),
      );
    if (!name) return [];
    return [/^\p{Lu}+$/u.test(name) ? name[0] + name.slice(1).toLowerCase() : name];
  });
}

/** The most useful first; word-list.ts takes as many as a speech service accepts. */
export function namesOf({ resume, advert = '' }: Pick<Profile, 'resume' | 'advert'>): string[] {
  const texts = [advert, resume].map((text) => text.replace(PRIVATE, ' '));
  const names = new Map<string, string>();
  for (const name of [
    // What the job asks for comes up before anything else.
    ...texts.flatMap(toolsIn),
    ...employersIn(resume),
    ...texts.flatMap(namesInSentences),
  ]) {
    const key = name.toLowerCase();
    if (!names.has(key) && !LEFT_OUT.has(key)) names.set(key, name);
  }
  return [...names.values()];
}
