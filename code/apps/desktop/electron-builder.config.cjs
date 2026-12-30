// Installers for Windows and macOS. Signing and the update feed switch on when their settings are
// present (see docs/releasing.md); without them this makes an unsigned build for testing.
const env = process.env;

/** "owner/name" of the PUBLIC GitHub repository that holds the releases. */
const [owner, repo] = (env.ACED_RELEASE_REPO ?? '').split('/');
if (env.ACED_RELEASE_REPO && !(owner && repo))
  throw new Error('ACED_RELEASE_REPO must be owner/name.');

const azure = {
  endpoint: env.AZURE_SIGNING_ENDPOINT,
  codeSigningAccountName: env.AZURE_SIGNING_ACCOUNT,
  certificateProfileName: env.AZURE_SIGNING_PROFILE,
  publisherName: env.AZURE_SIGNING_PUBLISHER,
};
const windowsSigned = Object.values(azure).every(Boolean);
const macSigned = Boolean(env.CSC_LINK || env.CSC_NAME);
const macNotarized = macSigned && Boolean(env.APPLE_API_KEY || env.APPLE_ID);

if (env.ACED_REQUIRE_SIGNING === 'true') {
  if (process.platform === 'win32' && !windowsSigned)
    throw new Error('A Windows release must be signed: set the AZURE_SIGNING_* values.');
  if (process.platform === 'darwin' && !macNotarized)
    throw new Error('A Mac release must be signed and notarized: set CSC_* and APPLE_* values.');
}

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.aced.app',
  productName: 'Aced',
  directories: { output: 'release', buildResources: 'build' },
  // Everything is bundled into dist, so nothing from node_modules is shipped.
  files: ['dist/**', 'package.json', '!node_modules'],
  // The install folder is named after this; the workspace name would make it "@aceddesktop".
  extraMetadata: { name: 'aced' },
  npmRebuild: false,
  asar: true,
  publish: owner && repo ? { provider: 'github', owner, repo, releaseType: 'draft' } : null,
  electronFuses: {
    // An installed copy runs only its own code: not as plain Node, not under a debugger, and not
    // from files put next to it.
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
  },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    ...(windowsSigned ? { azureSignOptions: azure } : {}),
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    artifactName: 'Aced-Setup.${ext}',
    // A shared screen shows the desktop too. The Start menu has it.
    createDesktopShortcut: false,
    include: 'build/installer.nsh',
  },
  mac: {
    category: 'public.app-category.productivity',
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] },
    ],
    artifactName: 'Aced-mac-${arch}.${ext}',
    // The meeting's sound needs the Core Audio tap Apple added in 14.2.
    minimumSystemVersion: '14.2.0',
    hardenedRuntime: macSigned,
    notarize: macNotarized,
    ...(macSigned ? {} : { identity: '-' }),
    extendInfo: {
      LSUIElement: true,
      NSAudioCaptureUsageDescription:
        'Aced listens to the meeting sound to answer the questions asked.',
      NSScreenCaptureUsageDescription: 'Aced reads the screen when you press Code or Explain.',
    },
  },
};
