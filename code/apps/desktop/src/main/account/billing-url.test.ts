import { expect, test } from 'vitest';
import { billingUrl } from './billing-url';
test('billing can only open exact HTTPS provider destinations', () => {
  for (const url of ['https://rzp.io/i/test', 'https://rzp.sh/test', 'https://razorpay.com/test'])
    expect(billingUrl(url)).toBe(url);
  for (const url of [
    'javascript:alert(1)',
    'file:///test',
    'http://rzp.io/i/test',
    'https://rzp.io.evil.test/i/test',
    'https://user@rzp.io/i/test',
    'https://rzp.io:444/test',
  ])
    expect(() => billingUrl(url)).toThrow();
});
