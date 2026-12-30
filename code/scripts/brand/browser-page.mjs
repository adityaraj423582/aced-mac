// The pages that open in the browser beside the app: the sign-in, the way back from it, and the one
// after a payment. They are finished here, while the server and the app are built, with their font
// and picture inside: no page asks another server for anything it shows.
import { readFile } from 'node:fs/promises';
import { lockup } from './logo.mjs';
import { WAYS, emailButton, wayButton } from './marks.mjs';

const inline = async (file, type) => {
  const url = new URL(`../../apps/desktop/src/renderer/${file}`, import.meta.url);
  return `data:${type};base64,${await readFile(url, 'base64')}`;
};

/** What the makers of the height maps ask for wherever a mountain drawn from them is shown. */
const MAPS =
  'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.';

/**
 * A finished page. Whoever sends it puts a new nonce into {{nonce}}, for its style and script. With
 * the MacBook it stands in the snow, as the app's first screen does.
 */
async function page({ title, body, foot = '', view = 'macbook-live' }) {
  const outside = view === 'macbook-live';
  const [css, ways, font, picture, land] = await Promise.all([
    readFile(new URL('./browser-page.css', import.meta.url), 'utf8'),
    readFile(new URL('../../apps/desktop/src/renderer/styles/ways.css', import.meta.url), 'utf8'),
    inline('fonts/geist.woff2', 'font/woff2'),
    inline(`media/${view}.webp`, 'image/webp'),
    outside ? inline('media/field-page.webp', 'image/webp') : 'data:,',
  ]);
  const style =
    css.replace('{{font}}', font).replace('{{view}}', picture).replace('{{land}}', land) + ways;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style nonce="{{nonce}}">${style}</style>
</head>
<body${outside ? ' class="outside"' : ''}>
<main>
${lockup('lockup').replace('aria-hidden="true"', 'role="img" aria-label="ACED"')}
<div class="sheet">
${body}
</div>
${foot}
</main>
<aside aria-hidden="true"></aside>
</body>
</html>
`;
}

/** The ways to sign in, or email; then the inbox while nobody has checked the address
 *  (apps/api/src/accounts/browser-auth.ts). */
export const signInPage = (providers = WAYS) =>
  page({
    title: 'Sign in to ACED',
    body: `<section data-is="ways">
<h1>Sign in to ACED.</h1>
<p class="lede">Choose your account in the window that opens.</p>
<div id="ways" class="ways">${Object.keys(providers).map(wayButton).join('')}${emailButton}</div>
</section>
<form id="email-form" data-is="email" novalidate hidden>
<h1>Sign in to ACED.</h1>
<p class="lede">New here? The same form makes your account.</p>
<label><span>Email</span><input id="email" type="email" autocomplete="email" spellcheck="false"></label>
<label><span>Password</span><input id="password" type="password" autocomplete="current-password"></label>
<button id="signin" class="btn ink" type="submit">Continue</button>
<p class="links"><button id="reset" type="button">Forgot your password?</button><button type="button" data-go="ways">Other ways to sign in</button></p>
</form>
<section data-is="inbox" hidden>
<h1>Check your inbox.</h1>
<p class="lede">Open the link we sent to <b id="inbox-email"></b>. This page then carries on by itself.</p>
<div class="stack"><button id="continue" class="btn ink" type="button">I opened the link</button></div>
<p class="links"><button id="verify" type="button">Send it again</button><button type="button" data-go="">Use another account</button></p>
</section>
<div class="busy" aria-hidden="true"></div>
<p id="status" role="status"></p>`,
    foot: `<p class="legal">By continuing, you agree to the <a href="https://aced.co.in/terms.html" target="_blank" rel="noopener">Terms</a> and <a href="https://aced.co.in/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>.</p>
<script nonce="{{nonce}}">window.acedAuthConfig={{config}}</script><script src="./authScript"></script>`,
  });

/** Back in the app: it has the account now (apps/desktop/src/main/account/managed-auth.ts). */
export const signedInPage = () =>
  page({
    title: 'You’re signed in to ACED',
    body: `<section>
<h1>You’re signed in.</h1>
<p class="lede">ACED carries on in its own window. You can close this tab.</p>
</section>`,
  });

/** Where Razorpay sends the browser. Whether it was paid is told to the server, not to this page. */
export const paidPage = () =>
  page({
    title: 'Back to ACED',
    view: 'everest',
    body: `<section>
<h1>Thank you. Go back to ACED.</h1>
<p class="lede">Razorpay tells ACED about your payment by itself. Your interviews then show in the app, usually within a minute.</p>
<p class="fine">Nothing there yet? Open Account in the app and press Refresh. Please do not pay twice for the same order.</p>
</section>`,
    foot: `<p class="legal">The mountain is ${MAPS}</p>`,
  });
