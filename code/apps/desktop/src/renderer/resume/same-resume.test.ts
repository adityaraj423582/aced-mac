import { expect, test } from 'vitest';
import { sameResume, sameWords } from './same-resume';

const FILE = `Amina Yusuf
Customer service agent, Lagos
EXPERIENCE
Handled 60 calls a day at Jumia and wrote the guide new colleagues start with.
Cut the waiting time by a third in one year.
SKILLS
Zendesk, Excel, English, Yoruba, Hausa`;

test('a resume that was corrected or shortened is still the one from the file', () => {
  expect(sameResume(FILE, FILE)).toBe(true);
  expect(sameResume(FILE, FILE.toUpperCase().replace(/\n/g, ' '))).toBe(true);
  expect(sameResume(FILE, FILE.replace('60', '80').replace('a third', '30 percent'))).toBe(true);
  expect(sameResume(FILE, FILE.split('\n').slice(0, 4).join('\n'))).toBe(true);
  expect(sameResume(FILE, `${FILE}\nI also trained six people and planned their weeks.`)).toBe(
    true,
  );
});

test('another one in its place is not', () => {
  expect(sameResume(FILE, '')).toBe(false);
  expect(sameResume(FILE, 'Amina')).toBe(false);
  expect(
    sameResume(
      FILE,
      'Kofi Mensah\nData engineer in Accra\nBuilt a pipeline in Python that moves four terabytes a day.',
    ),
  ).toBe(false);
  expect(sameResume('', 'Amina Yusuf')).toBe(false);
});

test('it knows words of every alphabet', () => {
  const hindi = 'अनन्या कृष्णन बेंगलुरु सॉफ्टवेयर इंजीनियर भुगतान सेवाएँ';
  expect(sameResume(hindi, hindi)).toBe(true);
  expect(sameResume(hindi, 'रोहन देशमुख मुंबई उत्पाद प्रबंधक')).toBe(false);
});

test('lines broken in another place are no change', () => {
  expect(sameWords('Amina  Yusuf\nLagos\n', 'Amina Yusuf\n\nLagos')).toBe(true);
  expect(sameWords('Amina Yusuf', 'Amina Yusufu')).toBe(false);
});
