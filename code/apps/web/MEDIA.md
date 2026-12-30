# Where the films, photos and logos come from

## The call at the top

It shows real people from stock footage, all from Pexels. No part of it is generated. The licence
allows commercial use without a credit, but not selling the clips on their own, and not showing the
people as if they endorsed ACED. That is why they have roles here and no names.

| Files in `public/media/hero`                                 | Made from                                    |
| ------------------------------------------------------------ | -------------------------------------------- |
| `interviewer-av1.mp4`, `interviewer.mp4`, `interviewer.webp` | The hiring manager: [Pexels 8048256][asks]   |
| `panel.mp4`, `panel.webp`                                    | The engineering lead: [Pexels 8136090][lead] |
| `candidate.mp4`, `candidate.webp`                            | "You": [Pexels 8061451][you]                 |

- The hiring manager's film is made of the clip's own frames. He asks two questions, and his quiet
  moments follow while the answer is on screen. Four cuts are hidden by moving from one picture to
  the next within a third of a second. The room behind him is held still, a little lighter, and its
  plants are calmer in colour. His face, mouth and gestures are not altered.
- The loop is 18.8 seconds. The `data-ask` and `data-end` marks in `src/index.html` say when each
  question starts and ends, so a new film needs new marks.
- The Zoom window around them is drawn in HTML, like the ones further down the page.

## The sample resumes

The four people, their firms and their schools are made up (`resumes.mjs`), and every address on the
pages ends in `example.com`. The pages are HTML, not pictures.

| Files in `public/media/resume` | Who asks, cut from one picture of the film |
| ------------------------------ | ------------------------------------------ |
| `engineering`                  | [Pexels 8136078][manager]                  |
| `research`                     | The film for Discord below                 |
| `design`                       | The film for Meet below                    |
| `legal`                        | The film for Webex below                   |

`public/fonts/paper-*.woff2` is Computer Modern, the typeface of LaTeX, for the engineer's resume. It
comes from KaTeX (`KaTeX_Main`) with fewer characters. Its licence, in `paper-OFL.txt`, asks for another
name once the font was changed, hence "ACED Paper".

## The six meeting apps

Real people again, one for each app, all from Pexels. Its licence allows commercial use without a
credit, but not selling the clips on their own, and not showing the people as if they endorsed ACED.

| Files in `public/media/calls` | Made from               |
| ----------------------------- | ----------------------- |
| `meet`                        | [Pexels 5940726][meet]  |
| `zoom`                        | [Pexels 5439086][zoom]  |
| `teams`                       | [Pexels 7647691][teams] |
| `slack`                       | [Pexels 7581218][slack] |
| `webex`                       | [Pexels 7581379][webex] |
| `discord`                     | [Pexels 8048249][disc]  |

- Each film is the clip's own frames in their own order, cut to a wide picture that follows the
  face. The quiet part is slowed down while the answer is on screen. Faces are not altered.
- Every film asks until second 2.8 and waits until second 6.9. The words in `src/app.js` come in to
  that (`ASKED`, `SAY` and `STAY`).
- The windows around them are drawn in HTML. They are not screenshots.
- The interviewer in the code part is the film for Slack once more. The coding page around him, its
  problem and its answers are our own (`src/solutions.js`); no coding site's page is shown.
- The interviewer on the laptop in the Mac part is the film for Teams once more, a little closer.
- `slack-small` and `teams-small` are the same two films for these smaller screens.
- `*-icon.webp` are the official icons from the app stores, December 2026. They belong to Google,
  Zoom, Microsoft, Slack, Cisco and Discord.

## The app's window and its setup

Every picture of ACED on the page is drawn in HTML with the desktop app's own sizes and colours:
`scripts/window.mjs` writes the interview window and `scripts/setup.mjs` the four setup steps. When the
app changes, change them there. Only these pictures are files, all from the app itself
(`apps/desktop/src/renderer/media`):

| Files                             | What they show                                           |
| --------------------------------- | -------------------------------------------------------- |
| `setup/snow.*`, `setup/macbook.*` | The snow behind the setup, and the laptop on it          |
| `laptop/dunes.*`                  | The desktop on that laptop, and the one behind the recap |

- The interviewer in the last setup step is the film from the top of the page once more. It plays from
  its first question, so that question has to stay at the start of the film.
- The Google sign on the first step belongs to Google. The Sound window and the macOS card are our own
  drawings of what Windows and macOS show.

## The laptop in the dim part

The laptop and the desk are drawn for ACED by computer, from nothing: no photo and no maker's model is
in them. What is on its screen is the page itself.

| Files in `public/media/laptop` | What they show                                                       |
| ------------------------------ | -------------------------------------------------------------------- |
| `yours`, `next`                | The laptop from your seat, and from the seat beside you              |
| `way-1`, `way-2`, `way-3`      | 21 views on the way from one seat to the other, seven to a file      |
| `evening`, `evening-av1`       | The interviewer on the screen: [Pexels 5442623][evening], same terms |
| `grain.png`                    | The grain over the drawn pictures                                    |

- `src/app.js` knows the camera that drew them (`camera`) and the laptop's measures. New pictures need
  the same camera, or the screen no longer sits in its frame.
- In the film the room was changed, not the person: the curtain goes on to the left, and the daylight
  behind her became dusk. Her face and what she does are not altered. She does not endorse ACED.

## The laptop in the Mac part

Drawn by the same program, with a clear background and its shadow, so that it stands on the page.

| Files in `public/media/laptop` | What they show                                   |
| ------------------------------ | ------------------------------------------------ |
| `mac-day-*`                    | The laptop in daylight, for the light page       |
| `mac-night-*`                  | The same laptop in the evening, for the dark one |

- Its screen is HTML (`src/mac.html`). `.mac-screen` in `src/styles.css` holds the camera; a new
  picture needs a new one. The windows on it are our own drawings of what macOS shows.
- It carries no maker's mark. The Apple mark in the menu bar shows where to click.

## The mountains on the price cards

`public/media/plans`: K2 from the south for the trial, Kanchenjunga from the south-east for Starter
and Mount Everest from the north for Pro. Their shapes are real: ACED drew them from the public height
maps of the Copernicus programme (GLO-30, 30 m). Light, snow, stars and the snow blown off Everest are
drawn, and hills that stood in the way were lowered. No photo is in them.

The maps may be used commercially with this notice, which is in the footer of the homepage:

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH
> 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved

The maps themselves are not in this repository.

## The New Year night

Drawn for ACED by computer, from nothing: no photo and no other artist's work is in them.

| Files in `public/media`      | What they show                                             |
| ---------------------------- | ---------------------------------------------------------- |
| `eve/night-*`, `eve/stars`   | The valley at night, above the prices while the offer runs |
| `eve/morning`, `eve/evening` | The same valley beside the questions, in light and dark    |

The fireworks and the snow are not films. `src/fireworks.js` and `src/app.js` draw them live.

## The picture for shared links

`share-first-line.jpg` (1200 × 630) is the top of the homepage without its menu and buttons, with only
the first line of the answer in ACED's window.
`icon-180.png` is the symbol for phones, on a full square. Take both again when the homepage or the logo
changes. Browsers keep files in `public/media` for a day, so a changed picture gets a new name. The
logo itself is `scripts/brand/logo.mjs`: the build draws the menu, the browser icon and `app-icon.svg` from it.

## The company logos

They show companies people prepare for. They belong to those companies, none of which endorses ACED,
and the footer says so. Each file is the company's own drawing, trimmed to its edges. Where the
lettering is dark there is a white version for the dark page (`uber.svg`) next to the original
(`uber-light.svg`); nothing else was changed.

| Added in December 2026     | From                      |
| -------------------------- | ------------------------- |
| Bain, Eternal, IMC, Tower  | The company's own website |
| Barclays, BCG, Cisco, Dell | Wikimedia Commons         |
| NVIDIA, Swiggy, Uber       | Wikimedia Commons         |

The small marks on the price cards (`ai/*-mark.svg`: Claude, OpenAI, Gemini, Groq) are cut from the
logos already in `ai/`. They belong to those companies. OpenCode's is the drawing on its own page,
[opencode.ai/brand](https://opencode.ai/brand): `opencode-mark-light.svg` for the light page and
`opencode-mark.svg` for the dark one. Its rules: 16 by 20 pixels or a step of 4 by 5 more, no other
colours, and "OpenCode" as one word with two capitals.

[asks]: https://www.pexels.com/video/8048256/
[lead]: https://www.pexels.com/video/8136090/
[you]: https://www.pexels.com/video/8061451/
[manager]: https://www.pexels.com/video/8136078/
[meet]: https://www.pexels.com/video/5940726/
[zoom]: https://www.pexels.com/video/5439086/
[teams]: https://www.pexels.com/video/7647691/
[slack]: https://www.pexels.com/video/7581218/
[webex]: https://www.pexels.com/video/7581379/
[disc]: https://www.pexels.com/video/8048249/
[evening]: https://www.pexels.com/video/5442623/
