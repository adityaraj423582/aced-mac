import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { SIGN_IN_CANCELLED, type AuthCredentials, type SignInMethod } from '@aced/core';
export interface AuthStore {
  auth(): AuthCredentials | null;
  setAuth(value: AuthCredentials | null): Promise<void>;
}
export interface ManagedConfig {
  base: string;
  apiKey: string;
  emulator: boolean;
}
/** What the browser shows once it has handed the sign-in over: the build's page, or plain words. */
const signedIn = () =>
  readFile(path.join(__dirname, 'signed-in.html'), 'utf8').catch(
    () => 'You’re signed in. ACED carries on in its own window. You can close this tab.',
  );

export class ManagedAuth {
  private refreshing: Promise<string> | null = null;
  private loginAbort: AbortController | null = null;
  constructor(
    readonly config: ManagedConfig,
    private store: AuthStore,
    private openBrowser: (url: string) => Promise<unknown>,
  ) {}
  identity() {
    const value = this.store.auth();
    return value ? { uid: value.uid, email: value.email } : null;
  }
  private authURL(method: string, refresh = false) {
    const host = refresh
      ? 'securetoken.googleapis.com/v1/token'
      : `identitytoolkit.googleapis.com/v1/accounts:${method}`;
    return `${this.config.emulator ? 'http://127.0.0.1:9099/' : 'https://'}${host}?key=${encodeURIComponent(this.config.apiKey)}`;
  }
  async token() {
    const value = this.store.auth();
    if (!value) throw new Error('Sign in to use Managed mode.');
    if (value.expiresAt > Date.now() + 60000) return value.idToken;
    if (!this.refreshing)
      this.refreshing = this.refresh(value).finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }
  private async refresh(value: AuthCredentials) {
    const response = await fetch(this.authURL('', true), {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: value.refreshToken }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok)
      throw new Error('Your sign-in needs attention. Sign in again; no automatic retries.');
    const data = (await response.json()) as {
      id_token: string;
      refresh_token: string;
      expires_in: string;
    };
    if (this.store.auth()?.refreshToken !== value.refreshToken) throw new Error('Sign-in changed.');
    await this.store.setAuth({
      ...value,
      idToken: data.id_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + Number(data.expires_in) * 1000,
    });
    return data.id_token;
  }
  async signIn(method?: SignInMethod, email?: string) {
    if (this.loginAbort) throw new Error('Sign-in is already open in your browser.');
    const abort = new AbortController();
    this.loginAbort = abort;
    const verifier = randomBytes(32).toString('base64url'),
      state = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    let redirect = '';
    const done = await signedIn();
    const server = createServer();
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Cannot open sign-in callback.');
      redirect = `http://127.0.0.1:${address.port}/callback`;
      // Called off in the moment before anybody could listen for it.
      if (abort.signal.aborted) throw new Error(SIGN_IN_CANCELLED);
      const result = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Sign-in timed out. Try again.')), 300000);
        abort.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error(SIGN_IN_CANCELLED));
          },
          { once: true },
        );
        server.on('request', (req, res) => {
          const url = new URL(req.url ?? '/', redirect);
          if (
            req.method !== 'GET' ||
            req.headers.host !== `127.0.0.1:${address.port}` ||
            url.pathname !== '/callback' ||
            url.searchParams.get('state') !== state
          ) {
            res.writeHead(400);
            res.end('Invalid sign-in callback');
            return;
          }
          const code = url.searchParams.get('code');
          if (!code || !/^[A-Za-z0-9_-]{43}$/.test(code)) {
            res.writeHead(400);
            res.end('Invalid code');
            return;
          }
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Referrer-Policy', 'no-referrer');
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          const nonce = randomBytes(16).toString('base64');
          res.setHeader(
            'Content-Security-Policy',
            `default-src 'none'; style-src 'nonce-${nonce}'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
          );
          res.end(done.replaceAll('{{nonce}}', nonce));
          clearTimeout(timer);
          resolve(code);
        });
      });
      // Attach a handler before opening the browser, including failures/timeouts.
      void result.catch(() => {});
      const url = new URL(`${this.config.base}/authPage`);
      const query = new URLSearchParams({ challenge, state, redirect });
      // The page opens on what the user chose in the app; an older page ignores it.
      if (method) query.set('method', method);
      url.search = query.toString();
      // What follows the # stays in the browser: no server and no log of one gets the address.
      if (email) url.hash = new URLSearchParams({ email }).toString();
      await this.openBrowser(url.href);
      const code = await result;
      const exchange = await fetch(`${this.config.base}/authExchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, verifier, redirect }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
      });
      if (!exchange.ok)
        throw new Error('Sign-in exchange failed. Reopen sign-in and verify your email.');
      const { customToken } = (await exchange.json()) as { customToken: string };
      const signed = await fetch(this.authURL('signInWithCustomToken'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: customToken, returnSecureToken: true }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
      });
      if (!signed.ok) throw new Error('Sign-in credentials unavailable.');
      const data = (await signed.json()) as {
        idToken: string;
        refreshToken: string;
        expiresIn: string;
      };
      const lookup = await fetch(this.authURL('lookup'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: data.idToken }),
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
      });
      const details = (await lookup.json()) as {
        users?: { localId: string; email: string; emailVerified: boolean }[];
      };
      if (!lookup.ok || !details.users?.[0]?.emailVerified)
        throw new Error('Verify your email first.');
      abort.signal.throwIfAborted();
      await this.store.setAuth({
        idToken: data.idToken,
        refreshToken: data.refreshToken,
        expiresAt: Date.now() + Number(data.expiresIn) * 1000,
        uid: details.users[0].localId,
        email: details.users[0].email,
      });
    } finally {
      abort.abort();
      server.closeAllConnections();
      server.close();
      this.loginAbort = null;
    }
  }
  async signOut() {
    this.loginAbort?.abort();
    await this.store.setAuth(null);
  }
  cancelLogin() {
    this.loginAbort?.abort(new Error(SIGN_IN_CANCELLED));
  }
}
