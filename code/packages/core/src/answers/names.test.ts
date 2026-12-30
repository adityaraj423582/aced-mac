import { describe, expect, test } from 'vitest';
import { namesOf } from './names';
import { parseWords } from './word-list';

const DEVELOPER = `ROHAN MEHTA
Bengaluru, India | +91 98765 43210 | rohan.mehta@example.com | github.com/rohanm
SUMMARY
Backend engineer with 6 years of experience in building payment systems in Java and Go.
EXPERIENCE
Senior Software Engineer, Lumen Pay, Bengaluru — Jan 2021 – Present
• Moved the ledger from a single PostgreSQL database to CockroachDB and cut settlement time by 40%.
• Designed event streaming with Kafka and Debezium for 12 services on kubernetes (EKS).
• Worked with Tata Motors and Swiggy on reconciliation of refunds.
Software Engineer | Zyvotek Labs Pvt. Ltd. | Pune | Jun 2018 - Dec 2020
• Built REST APIs in Spring Boot; tests with JUnit and Mockito; CI/CD on Jenkins.
• Led the migration to AWS (EC2, S3, RDS) using Terraform.
PROJECTS
Smart Attendance System (React, Node.js, MongoDB) — 2017
EDUCATION
B.Tech in Computer Science, Indian Institute of Technology, Delhi, 2014 - 2018, CGPA 8.7
SKILLS
Languages: Java, Go, Python, C++, SQL
Tools: Docker, Kubernetes, Terraform, Grafana, Snowflake, gRPC, OAuth2`;

const SALES = `KARAN MALHOTRA
Key Account Manager | Mumbai
PROFESSIONAL EXPERIENCE
Key Account Manager, Hindustan Unilever, Mumbai                  2019 to now
• Grew modern trade sales for DMart and Reliance Retail by 22% in two years.
• Negotiated annual contracts worth INR 40 crore with Big Bazaar.
• Managed a team of 8 and handled reporting in Salesforce and Excel.
Sales Executive, ITC Limited, Pune                               2016 to 2019
• Won the Best Employee award at National level.`;

const NURSE = `Maria D'Souza
Work history
Staff Nurse, ICU, Fortis Hospital, Chennai, 2019 - Present
• Care for up to 4 ventilated patients per shift, including ECMO and CRRT, with Dräger ventilators.
• Record vitals and medication in Epic and train new nurses in BLS and ACLS.
Education
BSc Nursing, St. John's College, Bangalore, 2016
Languages
English, Hindi, Tamil, Konkani`;

describe('names that the resume and the job advert bring along', () => {
  test('tools, products, employers and clients, those of the job first', () => {
    const advert = `Senior Backend Engineer. You will report to the Head of Platform and work with Product and Design.
You need 5+ years with Kotlin and Kafka. Experience with ClickHouse is a plus. We follow Agile and Scrum.`;
    expect(namesOf({ resume: DEVELOPER, advert })).toEqual([
      ...['Kotlin', 'Kafka', 'ClickHouse'],
      ...['PostgreSQL', 'CockroachDB', 'Kubernetes', 'JUnit', 'Mockito', 'Jenkins', 'Terraform'],
      ...['MongoDB', 'Grafana', 'gRPC', 'OAuth', 'Lumen Pay', 'Zyvotek Labs'],
      ...['Debezium', 'Tata Motors', 'Swiggy'],
    ]);
  });
  test('in other trades too', () => {
    expect(namesOf({ resume: SALES })).toEqual([
      ...['DMart', 'Salesforce', 'Hindustan Unilever', 'Big Bazaar'],
    ]);
    expect(namesOf({ resume: NURSE })).toEqual(['Fortis Hospital', 'Dräger']);
  });
  test('nothing that is an everyday word or sounds like one', () => {
    const resume = `Used Xero, Qlik, Scala, Stata, Prophet, Slack, Notion, Epic, Spark, React and Go at work.
Deployed on EC2 and S3 with REST, SOAP and CI/CD for the ICU, the CRM and the ERP.
Studied for the MBA and the PhD with JavaScript, PowerPoint and LinkedIn.
Worked with the Growth team in English and Maths for Black Friday, on Weekends and at State level.`;
    expect(namesOf({ resume, advert: resume })).toEqual([]);
  });
  test('neither who the user is nor where to reach them', () => {
    const names = namesOf({ resume: DEVELOPER }).join(' ');
    expect(names).not.toMatch(/rohan|mehta|example|98765|bengaluru/i);
  });
  test('not even when nothing stands between their name and the first job', () => {
    for (const top of [
      'Asha Verma\nasha.verma@example.com',
      'Asha Verma asha.verma@example.com',
      'Asha Verma - Pune\n+91 98765 43210',
      'Asha Verma',
    ]) {
      const resume = `${top}\nSoftware Engineer\nLumen Pay, 2019 to now\n- Built the ledger in Kotlin.`;
      expect(namesOf({ resume }), top).toEqual(['Kotlin', 'Lumen Pay']);
    }
  });
  test('two words that a PDF ran together are no name', () => {
    const resume = `John SmithSenior DeveloperExperienceSenior DeveloperAcme CorpJan2020-Present
SkillsPython, JavaScript, ReactJS, NodeJS, MySQL
Worked On Many Projects Using Machine Learning For Better Customer Experience`;
    expect(namesOf({ resume })).toEqual(['MySQL']);
  });
  test('in a language that writes every noun with a capital, only what is surely a name', () => {
    const resume = `Softwareentwickler, Müller Technik GmbH, München, 2019 bis heute
- Entwicklung von Schnittstellen in Java und Kotlin für Kunden in Österreich
- Einführung von Kubernetes in Zusammenarbeit mit dem Betrieb und in Projekten`;
    expect(namesOf({ resume })).toEqual(['Kotlin', 'Kubernetes']);
  });
  test('the user’s own words come first, and the whole stays within what is accepted', () => {
    const many = Array.from(
      { length: 80 },
      (_, i) => `${'ABCDEFGHIJKLMNOPQRST'[i % 20]}lphaSoft${'xyzw'[i >> 4]}q`,
    );
    const words = parseWords('Priya Nair\nNorthwind', namesOf({ resume: many.join(', ') }));
    expect(words.slice(0, 2)).toEqual(['Priya Nair', 'Northwind']);
    expect(words.length).toBeGreaterThan(20);
    expect(words.length).toBeLessThanOrEqual(50);
  });
});
