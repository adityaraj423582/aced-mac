import { expect, test } from 'vitest';
import { signInRules } from './page-rules';

const part = (rules: string, name: string) =>
  rules
    .split('; ')
    .find((rule) => rule.startsWith(name))!
    .split(' ')
    .filter(Boolean);

test('Google may come back to a domain of our own, and still to the one of Firebase', () => {
  const rules = signInRules('n', 'aced.co.in');
  for (const name of ['frame-src', 'connect-src']) {
    expect(part(rules, name)).toContain('https://aced.co.in');
    expect(part(rules, name)).toContain('https://*.firebaseapp.com');
  }
  expect(part(rules, 'script-src')).toEqual([
    'script-src',
    "'self'",
    "'nonce-n'",
    'https://apis.google.com',
  ]);
});

test('without a domain nothing more is allowed than before', () => {
  expect(part(signInRules('n', ''), 'frame-src')).toEqual([
    'frame-src',
    'https://*.firebaseapp.com',
    'https://accounts.google.com',
  ]);
  expect(part(signInRules('n', '', 'http://localhost:*'), 'frame-src')).toContain(
    'http://localhost:*',
  );
});
