import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';
import { WAYS } from '../brand/marks.mjs';

// Release check. Use the Firebase CLI session and report only provider states.
const cli = createRequire(import.meta.resolve('firebase-tools'));
const auth = cli('./auth');
const { requireAuth } = cli('./requireAuth');
const { Client } = cli('./apiv2');
const project = 'aced-15183';
const options = { project, projectId: project };
try {
  auth.setActiveAccount(
    options,
    auth.getProjectDefaultAccount(process.cwd()) || auth.getGlobalDefaultAccount(),
  );
  await requireAuth(options);
  const client = new Client({
    urlPrefix: 'https://identitytoolkit.googleapis.com',
    apiVersion: 'admin/v2',
  });
  const [projectConfig, providers] = await Promise.all([
    client.get('/projects/' + project + '/config'),
    client.get('/projects/' + project + '/defaultSupportedIdpConfigs'),
  ]);
  const { signIn, authorizedDomains } = projectConfig.body;
  assert.ok(
    authorizedDomains.includes('asia-south2-aced-15183.cloudfunctions.net'),
    'ACED sign-in domain missing',
  );
  // The name people read in Google's window (docs/server.md).
  const { ACED_FIREBASE_AUTH_DOMAIN: shown } = parseEnv(
    readFileSync(new URL('../../apps/api/.env.' + project, import.meta.url), 'utf8'),
  );
  assert.ok(
    authorizedDomains.includes(shown),
    'Firebase does not allow the domain Google returns to',
  );
  assert.ok(signIn.email?.enabled && signIn.email.passwordRequired, 'Email sign-in unavailable');
  for (const way of Object.keys(WAYS)) {
    const config = providers.body.defaultSupportedIdpConfigs?.find((item) =>
      item.name.endsWith('/' + way + '.com'),
    );
    assert.ok(config?.enabled && config.clientId, way + ' sign-in unavailable');
  }
  console.log('Sign-in settings verified for email and ' + Object.keys(WAYS).join(', '));
} catch (error) {
  console.error(
    error instanceof assert.AssertionError
      ? error.message
      : 'Cannot verify Firebase Authentication settings. Check Firebase CLI access.',
  );
  process.exitCode = 1;
}
