import { randomBytes } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { hash, requireThat } from '../interviews/lease';
export function loopback(value: string) {
  const url = new URL(value);
  requireThat(
    url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      Number(url.port) >= 1024 &&
      url.pathname === '/callback' &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password,
    400,
    'Invalid loopback redirect',
  );
  return url.href;
}
export class AuthExchange {
  constructor(
    private db: Firestore,
    private now = () => Math.floor(Date.now() / 1000),
  ) {}
  async authorize(uid: string, challenge: string, redirect: string, ip: string) {
    loopback(redirect);
    requireThat(/^[A-Za-z0-9_-]{43}$/.test(challenge), 400, 'Invalid PKCE challenge');
    const code = randomBytes(32).toString('base64url');
    await this.db.runTransaction(async (tx) => {
      const refs = [`auth:${uid}`, `authip:${ip}`].map((id) =>
        this.db.doc(`limits/${hash(id)}_${Math.floor(this.now() / 60)}`),
      );
      const limits = await tx.getAll(...refs);
      limits.forEach((doc) =>
        requireThat((doc.data()?.count ?? 0) < 10, 429, 'Too many sign-in attempts'),
      );
      limits.forEach((doc) =>
        tx.set(doc.ref, { count: (doc.data()?.count ?? 0) + 1, expiresAt: this.now() + 120 }),
      );
      tx.create(this.db.doc(`authCodes/${hash(code)}`), {
        uid,
        challenge,
        redirect,
        expiresAt: this.now() + 120,
        used: false,
      });
    });
    return code;
  }
  async exchange(code: string, verifier: string, redirect: string) {
    requireThat(
      /^[A-Za-z0-9_-]{43}$/.test(code) && /^[A-Za-z0-9_-]{43,128}$/.test(verifier),
      400,
      'Invalid exchange',
    );
    loopback(redirect);
    return this.db.runTransaction(async (tx) => {
      const doc = await tx.get(this.db.doc(`authCodes/${hash(code)}`));
      const data = doc.data();
      requireThat(
        data &&
          !data.used &&
          data.expiresAt > this.now() &&
          data.challenge === hash(verifier) &&
          data.redirect === redirect,
        401,
        'Expired or invalid sign-in exchange',
      );
      tx.update(doc.ref, { used: true });
      return data.uid as string;
    });
  }
}
