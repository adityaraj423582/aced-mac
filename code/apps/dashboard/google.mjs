import { createRequire } from 'node:module';
import path from 'node:path';

/** Something the owner can read as it is. */
export class Told extends Error {}

const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
const LIMIT_MS = 15_000;
const SIGN_IN_MS = 180_000;
const SIGN_IN = 'Sign in with Google first.';

/** The Google account that Firebase's own tool is signed in with on this computer. */
export function googleAccount(code) {
  let auth;
  const tool = () =>
    (auth ??= createRequire(path.join(code, 'package.json'))('firebase-tools/lib/auth'));
  const account = () => tool().selectAccount(undefined, code);
  return {
    email: () => account()?.user.email ?? null,
    async token() {
      const refresh = account()?.tokens.refresh_token;
      if (!refresh) throw new Told(SIGN_IN);
      const tokens = await tool()
        .getAccessToken(refresh, [SCOPE])
        .catch(() => null);
      // For a sign-in that has run out, the tool hands back what it was given.
      if (!tokens?.access_token || tokens.access_token === refresh) throw new Told(SIGN_IN);
      return tokens.access_token;
    },
    async signIn() {
      let late;
      const inTime = new Promise((_resolve, reject) => {
        const text = 'The sign-in in the browser was not finished. Try it again.';
        late = setTimeout(() => reject(new Told(text)), SIGN_IN_MS);
      });
      try {
        tool().recordCredentials(await Promise.race([tool().loginGoogle(true), inTime]));
      } finally {
        clearTimeout(late);
      }
    },
  };
}

const toValue = (value) => {
  if (typeof value === 'boolean') return { booleanValue: value };
  if (Number.isSafeInteger(value)) return { integerValue: String(value) };
  if (typeof value === 'string') return { stringValue: value };
  throw new Error('Not a value this dashboard saves');
};
const fromValue = (value) => {
  if ('mapValue' in value) return dataOf(value.mapValue);
  if ('integerValue' in value) return Number(value.integerValue);
  return value.doubleValue ?? value.booleanValue ?? value.stringValue;
};
const dataOf = ({ fields = {} }) =>
  Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, fromValue(value)]));

/** ACED's database, its accounts and its secrets, spoken to directly. */
export class Cloud {
  constructor({
    project,
    token,
    database = 'https://firestore.googleapis.com',
    accounts = 'https://identitytoolkit.googleapis.com',
    secrets = 'https://secretmanager.googleapis.com',
  }) {
    this.token = token;
    this.accounts = `${accounts}/v1/projects/${project}/accounts`;
    this.documents = `projects/${project}/databases/(default)/documents`;
    this.database = `${database}/v1/${this.documents}`;
    this.secrets = `${secrets}/v1/projects/${project}/secrets`;
  }

  /** Null when the thing asked for is not there. */
  async #ask(url, body) {
    let response;
    try {
      response = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${await this.token()}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(LIMIT_MS),
      });
    } catch (error) {
      if (error instanceof Told) throw error;
      throw new Told("ACED's server cannot be reached. Check the internet connection.");
    }
    if (response.ok) return response.json();
    if (response.status === 404) return null;
    if (response.status === 401) throw new Told(SIGN_IN);
    const { error } = await response.json().catch(() => ({}));
    if (response.status === 409 || error?.status === 'FAILED_PRECONDITION')
      throw new Told('Something else was saved in the meantime. Look at it, then try again.');
    if (response.status === 403)
      throw new Told(
        "This Google account may not change ACED's server. Sign in with the right one.",
      );
    throw new Told(
      `Google refused that (${error?.status ?? response.status}). Nothing was changed.`,
    );
  }

  /** Documents by their path: what they hold, and which version of them this is. */
  async read(paths) {
    const rows = await this.#ask(`${this.database}:batchGet`, {
      documents: paths.map((path) => `${this.documents}/${path}`),
    });
    const found = Object.fromEntries(paths.map((path) => [path, null]));
    for (const { found: doc } of rows ?? []) {
      if (doc)
        found[doc.name.slice(doc.name.indexOf('/documents/') + 11)] = {
          data: dataOf(doc),
          version: doc.updateTime,
        };
    }
    return found;
  }

  /** The documents of a collection, all or those with one field as asked: only the fields named. */
  async find(collection, asked, names) {
    const [field, op, value] = asked ?? [];
    const rows = await this.#ask(`${this.database}:runQuery`, {
      structuredQuery: {
        from: [{ collectionId: collection }],
        ...(asked && {
          where: { fieldFilter: { field: { fieldPath: field }, op, value: toValue(value) } },
        }),
        select: { fields: names.map((name) => ({ fieldPath: name })) },
      },
    });
    return (rows ?? [])
      .filter(({ document }) => document)
      .map(({ document }) => ({ ...dataOf(document), id: document.name.split('/').at(-1) }));
  }

  /** Everybody with an account, as Google's sign-in service knows them. */
  async people() {
    const found = [];
    let page;
    do {
      const next = page ? `&nextPageToken=${encodeURIComponent(page.nextPageToken)}` : '';
      page = await this.#ask(`${this.accounts}:batchGet?maxResults=1000${next}`);
      found.push(...(page?.users ?? []));
    } while (page?.users?.length && page.nextPageToken);
    return found;
  }

  /**
   * Changes some fields of a document, but only the version that was looked at. Without a version it
   * must not be there yet. A field without a value is taken away.
   */
  async change(path, fields, version) {
    const given = Object.entries(fields).filter(([, value]) => value !== undefined);
    await this.#ask(`${this.database}:commit`, {
      writes: [
        {
          update: {
            name: `${this.documents}/${path}`,
            fields: Object.fromEntries(given.map(([name, value]) => [name, toValue(value)])),
          },
          updateMask: { fieldPaths: Object.keys(fields) },
          currentDocument: version ? { updateTime: version } : { exists: false },
        },
      ],
    });
  }

  /** The newest version of a secret, or null when there is none. */
  async secret(name) {
    const found = await this.#ask(`${this.secrets}/${name}/versions/latest:access`);
    return found && Buffer.from(found.payload.data, 'base64').toString('utf8');
  }

  /** The label is how Firebase knows a secret that belongs to its functions. */
  async makeSecret(name, value) {
    const labels = { 'firebase-managed': 'true' };
    const kept = await this.#ask(`${this.secrets}/${name}`);
    if (!kept)
      await this.#ask(`${this.secrets}?secretId=${name}`, {
        replication: { automatic: {} },
        labels,
      });
    await this.#ask(`${this.secrets}/${name}:addVersion`, {
      payload: { data: Buffer.from(value, 'utf8').toString('base64') },
    });
  }
}
