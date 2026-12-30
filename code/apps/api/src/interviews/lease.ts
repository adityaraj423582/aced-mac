import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function requireThat(value: unknown, status: number, message: string): asserts value {
  if (!value) throw new ApiError(status, message);
}
export const hash = (value: string) => createHash('sha256').update(value).digest('base64url');
export interface Lease {
  uid: string;
  sid: string;
  exp: number;
  maxEnd: number;
  v: 1;
}
export function signLease(value: Lease, secret: string) {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}
export function verifyLease(
  token: string,
  secret: string,
  uid: string,
  now: number,
  allowExpired = false,
): Lease {
  requireThat(token.length < 2048, 401, 'Invalid lease');
  const [body, signature, extra] = token.split('.');
  requireThat(body && signature && !extra, 401, 'Invalid lease');
  const expected = createHmac('sha256', secret).update(body).digest();
  const actual = Buffer.from(signature, 'base64url');
  requireThat(
    actual.length === expected.length && timingSafeEqual(actual, expected),
    401,
    'Invalid lease',
  );
  let lease: Lease;
  try {
    lease = JSON.parse(Buffer.from(body, 'base64url').toString()) as Lease;
  } catch {
    throw new ApiError(401, 'Invalid lease');
  }
  requireThat(
    lease.uid === uid &&
      lease.v === 1 &&
      /^[A-Za-z0-9_-]{43}$/.test(lease.sid) &&
      Number.isSafeInteger(lease.exp) &&
      Number.isSafeInteger(lease.maxEnd),
    401,
    'Invalid lease',
  );
  requireThat(allowExpired || (now < lease.exp && now < lease.maxEnd), 401, 'Lease expired');
  return lease;
}
