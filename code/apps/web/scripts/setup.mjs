// The app's own setup, drawn for the part "From download to your first answer". It follows the app's
// screens (apps/desktop/src/renderer: index.html and styles/paper.css, ways.css, welcome.css and
// setup.css) at the size they have on a small laptop. The .aw rules in src/styles.css set it, and
// src/app.js plays it. When a screen changes in the app, it changes here too.
import { SYMBOL, lockup } from '../../../scripts/brand/logo.mjs';
import { APPLE, LETTER, WAYS } from '../../../scripts/brand/marks.mjs';
import { windowBar, windowDock, windowPlainBar, windowWait, windowWriting } from './window.mjs';

const line = (paths, name = 'aw-line', box = '0 0 24 24') =>
  `<svg class="${name}" viewBox="${box}">${paths}</svg>`;
const photo = (name, width, height, file) =>
  `<picture class="${name}"><source srcset="/media/${file}.avif" type="image/avif" /><img src="/media/${file}.webp" width="${width}" height="${height}" alt="" loading="lazy" decoding="async" /></picture>`;
const GO = line('<path d="m9.5 6.5 5.5 5.5-5.5 5.5" />', 'aw-go');
const TICK = '<path d="m5 12.5 4.5 4.5L19 7.5" />';
const symbol = `<svg class="aw-mark" viewBox="${SYMBOL.box}"><path d="${SYMBOL.path}" /></svg>`;

/* ---------- On the left: what there is to do ---------- */
// Only the ways that work for everybody today: docs/server.md says which ones those are.
const signIn = `<div class="aw-sheet aw-signin">
  <p class="aw-display">Let’s get<br />you ready.</p>
  <div class="aw-card">
    <p class="aw-way is-lit" data-hand="google"><svg class="aw-mark" viewBox="${WAYS.google.box}">${WAYS.google.drawing}</svg>Continue with Google${GO}</p>
    <p class="aw-way aw-apart">${LETTER.replace('way-mark way-letter', 'aw-mark aw-letter')}Continue with email${GO}</p>
  </div>
</div>`;

const pick = (mark, name, about, on) =>
  `<div class="aw-pick${on ? ' is-lit' : ''}">${mark}<p><b>${name}</b><small>${about}</small></p><i class="aw-dot${on ? ' is-on' : ''}"></i></div>`;
const choice = `<div class="aw-sheet aw-choice">
  <p class="aw-signed">${line(TICK)}arjun.mehta@example.com</p>
  <p class="aw-display">How should<br />ACED answer?</p>
  <div class="aw-card">
    ${pick(symbol, 'ACED’s AI', '30 free minutes.<br />Nothing to set up.', true)}
    ${pick(
      line(
        '<circle cx="7.4" cy="16.6" r="5.4" /><path d="M11.3 12.7 21.6 2.4M16.4 7.6l3.5 3.5" />',
        'aw-mark aw-letter',
      ),
      'Your own keys',
      'Claude, ChatGPT, Gemini and more. You pay them directly.',
    )}
  </div>
  <p class="aw-btn aw-ink aw-tall" data-hand="choose">Continue</p>
  <p class="aw-link">Not you? Use another account</p>
</div>`;

const row = (n, name, about, button = '') =>
  `<li class="aw-row"><span class="aw-n">${n}</span><p><b>${name}</b>${about ? `<small>${about}</small>` : ''}</p>${button}</li>`;
const pane = (name, title, about, card) => `<div class="aw-pane aw-${name}">
  <p class="aw-title">${title}</p>
  <p class="aw-lede">${about}</p>
  ${card}
</div>`;
const small = (name, hand, look = 'aw-ink') =>
  `<span class="aw-btn aw-small ${look}" data-hand="${hand}">${name}</span>`;

const sound = pane(
  'sound',
  'Let ACED<br />hear the call',
  'Only the call, never your microphone.<br /><span class="for-win">One thing to check in Windows.</span><span class="for-mac">macOS asks you once.</span>',
  `<ol class="aw-card for-win">
    ${row(1, 'Open Windows Sound', '', small('Open', 'open'))}
    ${row(2, 'Right-click what you use for calls', 'Speakers or headphones.')}
    ${row(3, 'Choose both, one after the other', 'Set as Default Device<br />Set as Default Communication Device')}
  </ol>
  <ol class="aw-card for-mac">
    ${row(1, 'Allow the meeting’s sound', 'macOS asks you once.', small('Allow', 'allow'))}
    ${row(2, 'Turn ACED on', 'System Settings, Screen &amp; System Audio Recording.')}
    ${row(3, 'Restart ACED', 'macOS applies it after a restart.', small('Restart', 'restart', ''))}
  </ol>`,
);

const field = (name, empty, text, hand) =>
  `<div class="aw-row aw-field" data-hand="${hand}"><span>${name}</span><p><em>${empty}</em><b data-setup-type>${text}</b></p></div>`;
const job = pane(
  'job',
  'Tell ACED<br />about the job',
  'Answers speak from your resume, to this role.',
  `<div class="aw-card">
    <div class="aw-row aw-file" data-hand="file">
      <p class="aw-empty"><b>Your resume</b><small>PDF, Word or TXT · <u>Paste it</u></small></p>
      <p class="aw-full"><b>Arjun-Mehta-resume.pdf</b><small>298 words · <u>Edit text</u></small></p>
      <span class="aw-btn aw-small aw-ink aw-empty">Choose file</span>
      <span class="aw-btn aw-small aw-full">Replace</span>
    </div>
    ${field('Role', 'Software Engineer', 'Senior Backend Engineer', 'role')}
    ${field('Company', 'Company name', 'Quayside Bank', 'company')}
    <div class="aw-row aw-more"><b>Job advert and names</b><em>Optional</em>${line('<path d="M12 5v14M5 12h14" />')}</div>
    <div class="aw-row"><p><b>Only in English</b><small>The interview is heard more accurately.</small></p><i class="aw-flip"></i></div>
  </div>`,
);

const practice = pane(
  'practice',
  'Hear your<br />first answer',
  'A real one, from your resume.<br />It uses a few seconds of your minutes.',
  `<div class="aw-card">
    <div class="aw-row aw-asks">
      <p class="aw-who"><span class="aw-face"><img src="/media/hero/interviewer.webp" width="1600" height="900" alt="" loading="lazy" decoding="async" /></span>The interviewer asks</p>
      <p class="aw-question">Tell me about yourself and why you want this job.</p>
      <p class="aw-btns"><span class="aw-btn aw-ink aw-ask" data-hand="ask">Ask me this</span><span class="aw-btn aw-again">Ask again</span></p>
    </div>
  </div>`,
);

/* ---------- On the right: the thing it is about ---------- */
const menuBar = `<div class="aw-menubar"><svg viewBox="${APPLE.box}">${APPLE.drawing}</svg><b>Finder</b><span>File</span><span>Edit</span><span>View</span><span>Go</span><span>Window</span><span>Help</span><i></i><svg class="aw-wifi" viewBox="0 0 20 15"><path d="M10 14.6 6.9 11a4.6 4.6 0 0 1 6.2 0zM4.7 8.6a8 8 0 0 1 10.6 0l1.9-2.2a10.9 10.9 0 0 0-14.4 0zM.9 4.2a14 14 0 0 1 18.2 0L21 2A17 17 0 0 0-1 2z" /></svg><svg class="aw-cell" viewBox="0 0 27 13"><rect x=".6" y=".6" width="22.8" height="11.8" rx="3.6" /><rect class="fill" x="2.3" y="2.3" width="17" height="8.4" rx="2.1" /><path d="M25.4 4.6v3.8" /></svg><span>Wed 9:41 AM</span></div>`;
const macBook = `<div class="aw-scene aw-mac">
  ${photo('aw-macbook', 1600, 1160, 'setup/macbook')}
  <div class="aw-lit">
    <div class="aw-desk aw-idle">
      ${photo('aw-wall', 1360, 883, 'laptop/dunes')}
      ${menuBar}
      <div class="ov aw-window">${windowBar({ clock: '12:50' })}<div class="ov-body">${windowWait}</div>${windowDock()}</div>
    </div>
    <div class="aw-desk aw-call">
      <div class="aw-film">
        <img src="/media/hero/interviewer.webp" width="1600" height="900" alt="" loading="lazy" decoding="async" />
        <video width="1600" height="900" muted playsinline disablepictureinpicture preload="none" tabindex="-1" data-setup-film>
          <source src="/media/hero/interviewer-av1.mp4" type="video/mp4; codecs=av01.0.08M.10" />
          <source src="/media/hero/interviewer.mp4" type="video/mp4" />
        </video>
      </div>
      <div class="ov aw-window" data-setup-answer>
        ${windowPlainBar('data-setup-state')}
        <div class="ov-body">
          <div class="aw-heard">
            ${windowWait}
            <p class="ov-q" data-setup-heard>Tell me about yourself and why you want this job.</p>
          </div>
          <div class="aw-reply">
            <div>
              ${windowWriting}
              <div data-setup-say>
                <p class="ov-say">I keep payments running, and I’d like to do it here.</p>
                <p class="ov-ln ov-pt">Seven years in payments and logistics, mostly in Go and Java.</p>
                <p class="ov-ln ov-pt">At Kestrel Pay I moved <b>40 million</b> payments a month to a new ledger.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>`;

const device = (name, about, drawing, states) => `<div class="aw-dev" data-hand="${name}">
        ${line(drawing, 'aw-dev-mark', '0 0 32 32')}
        <i class="aw-ok">${line(`<g class="aw-is-tick">${TICK}</g><path class="aw-is-phone" d="M7.4 5.2c-1 .9-1.6 2-1.3 3.4 1 4.4 5 8.4 9.3 9.3 1.4.3 2.5-.3 3.4-1.3l-3-3-1.9 1.3c-1.8-.8-3.5-2.5-4.3-4.3l1.3-1.9z" />`)}</i>
        <p><b>${name[0].toUpperCase()}${name.slice(1)}</b>${about}<br />${states.map((state) => `<em>${state}</em>`).join('')}</p>
      </div>`;
const windowsSound = `<div class="aw-scene aw-w for-win">
  <div class="aw-wbox">
    <p class="aw-wtop">${line('<path d="M2 6h2.6L8 3v10L4.6 10H2z" />', '', '0 0 16 16')}Sound<span>✕</span></p>
    <p class="aw-wtabs"><b>Playback</b><i>Recording</i><i>Sounds</i><i>Communications</i></p>
    <div class="aw-wpage">
      <p>Select a playback device below to modify its settings:</p>
      <div class="aw-wlist">
        ${device('speakers', 'Realtek(R) Audio', '<rect x="9" y="3" width="14" height="25" rx="1.5" /><circle cx="16" cy="19" r="4.6" /><circle cx="16" cy="9" r="2" />', ['Default Device', 'Default Communications Device', 'Ready'])}
        ${device('headphones', 'USB Audio', '<path d="M5 19v-3a11 11 0 0 1 22 0v3" /><rect x="4" y="18" width="6" height="10" rx="2" /><rect x="22" y="18" width="6" height="10" rx="2" />', ['Ready', 'Default Device', 'Default Device'])}
        <div class="aw-wmenu"><span>Test</span><span>Disable</span><u></u><span data-hand="device">Set as Default Device</span><span data-hand="calls">Set as Default Communication Device</span><u></u><span>Properties</span></div>
      </div>
      <p class="aw-wbuttons"><s>Configure</s><s>Set Default</s><s>Properties</s></p>
    </div>
    <p class="aw-wfoot"><s>OK</s><s>Cancel</s><s>Apply</s></p>
  </div>
</div>`;
const macAccess = `<div class="aw-scene aw-w for-mac">
  <div class="aw-access">
    <p class="aw-mtop"><i></i><i></i><i></i><b>Screen &amp; System Audio Recording</b></p>
    <p class="aw-mtext">Allow the apps below to record the content of your screen and audio.</p>
    <p class="aw-mrow"><img src="/media/app-icon.svg" width="30" height="30" alt="" loading="lazy" />Aced<i class="aw-mflip" data-hand="flip"></i></p>
  </div>
</div>`;

/** The sheet before there is a resume: a name and three parts, as grey lines. */
const blank = () => {
  let y = 34;
  const lines = [[46], [72], [], [100, 94, 88, 97, 60], [], [100, 91, 96, 74], [], [98, 86, 52]];
  const drawn = lines.flatMap((part, i) => {
    if (!part.length) y += 18;
    return part.map((wide) => {
      const high = i ? 6 : 14;
      const bar = `<rect x="34" y="${y}" width="${wide * 3.04}" height="${high}" rx="2" />`;
      y += high + 10;
      return bar;
    });
  });
  return `<svg class="aw-blank" viewBox="0 0 372 526">${drawn.join('')}</svg>`;
};
/** The whole window. `page` is the sample resume, set as it stands in the part about the resume. */
export const setupWindow = (page) => `<div class="aw" data-setup-window>
  <div class="aw-frame">
    ${photo('aw-land', 1600, 1037, 'setup/snow')}
    <span class="aw-snow"></span>
    ${line('<path d="M7 7l10 10M17 7 7 17" />', 'aw-line aw-close')}
    <div class="aw-form">
      <p class="aw-head">${lockup('aw-lockup')}<span class="aw-later">Finish later</span></p>
      ${signIn}
      ${choice}
      <div class="aw-sheet aw-setup">
        <p class="aw-steps"><i></i><i></i><i></i><i></i><span><b>Step 2 of 4</b><b>Step 3 of 4</b><b>Step 4 of 4</b></span></p>
        <div class="aw-panes">
          ${sound}
          ${job}
          ${practice}
        </div>
        <p class="aw-foot"><span class="aw-btn aw-back">${line('<path d="M19 12H5M11 6l-6 6 6 6" />')}</span><span class="aw-btn aw-ink aw-tall" data-hand="next">Continue</span></p>
      </div>
      <p class="aw-legal">By continuing, you agree to<br />the <u>Terms</u> and <u>Privacy Policy</u>.</p>
    </div>
    <div class="aw-stage">
      ${macBook}
      ${windowsSound}
      ${macAccess}
      <div class="aw-scene aw-paper">
        <div class="aw-page">
          ${blank()}
          ${page}
        </div>
        <p class="aw-note"><span class="aw-empty">Your resume shows here.</span><span class="aw-full">ACED reads this before every answer.</span></p>
      </div>
    </div>
    <div class="aw-hand" data-setup-hand>
      <span class="aw-drag">${line('<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" /><path d="M14 3.5V8h4.5M9 12.5h6M9 16h4" />')}Arjun-Mehta-resume.pdf</span>
      <svg class="aw-pointer" viewBox="0 0 13 20"><path d="M1 1v15.5l3.7-3.5 2.3 5.6 2.3-1-2.3-5.4H12z" /></svg>
    </div>
  </div>
</div>`;
