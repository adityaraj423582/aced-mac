/**
 * What the sign-in page may load. Google's window comes back to `authDomain`: the address of the
 * Firebase project, or a domain of our own, which is the name people then read in that window.
 */
export function signInRules(nonce: string, authDomain: string, local = '') {
  const back = ['https://*.firebaseapp.com', authDomain && `https://${authDomain}`]
    .filter(Boolean)
    .join(' ');
  return [
    `script-src 'self' 'nonce-${nonce}' https://apis.google.com`,
    `connect-src https://*.googleapis.com ${back} ${local} 'self'`,
    `frame-src ${back} https://accounts.google.com ${local}`,
  ].join('; ');
}
