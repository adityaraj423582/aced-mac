// How the website moves: opening it, going to a part of it from the menu, turning the mouse wheel.
// In an Edge without a window, once as fast as this computer is and once four times slower, which is
// what a simple laptop feels like. Build the website first: node apps/web/scripts/build.mjs
// The site is walked through once before anything counts: a brand-new browser prepares its graphics
// during the first minute, on any page, and that would hide what the website itself does.
// Ends with 1 as long as a number is over its limit; --show only tells the numbers.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Milliseconds; `late` is the part of the frames, in percent, that came after 25 ms or more. The limits
 * stand a little above what the website reached on 29 December 2026, so that it can only get better.
 */
const LIMITS = {
  1: { picture: 900, stuck: 180, arrives: 500, longest: 150, late: 25, unseen: 0, holdsWheel: 0 },
  4: { picture: 1500, stuck: 1400, arrives: 600, longest: 300, unseen: 0, holdsWheel: 0 },
};
const TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
};
const dist = path.resolve('apps/web/dist');
const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const file = pathname === '/' ? '/index.html' : pathname;
  try {
    const body = await readFile(path.join(dist, file));
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'text/html' });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));

/** In the page: every frame from now on, until it stands still or `most` milliseconds are over. */
const watch = (most) =>
  new Promise((resolve) => {
    const began = performance.now();
    const gaps = [];
    let last = began;
    let moved = began;
    let at = window.scrollY;
    const frame = (now) => {
      gaps.push(now - last);
      last = now;
      if (window.scrollY !== at) moved = now;
      at = window.scrollY;
      const still = now - moved > 250 && now - began > 700;
      if (!still && now - began < 6000 && (!most || now - began < most))
        return requestAnimationFrame(frame);
      const during = most ? gaps : gaps.filter((_, i) => i * 16 < Math.max(500, moved - began));
      resolve({
        arrives: Math.round(moved - began),
        longest: Math.round(Math.max(...during)),
        late: Math.round((during.filter((gap) => gap > 25).length / during.length) * 100),
      });
    };
    requestAnimationFrame(frame);
  });

/** In the page: films that play and movements that run where nobody sees them. */
const unseen = () => {
  const away = (element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return bottom < 0 || top > innerHeight;
  };
  const films = [...document.querySelectorAll('video')].filter((film) => !film.paused);
  const moves = document
    .getAnimations()
    .filter((one) => one.playState === 'running')
    .map((one) => one.effect.target);
  return [...films, ...moves].filter(away).length;
};

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const address = `http://127.0.0.1:${server.address().port}/`;
{
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(address, { waitUntil: 'load' });
  for (let turn = 0; turn < 60; turn++) {
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(60);
  }
  await page.close();
}
let failed = false;
for (const slower of [1, 4]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const tools = await context.newCDPSession(page);
  await tools.send('Emulation.setCPUThrottlingRate', { rate: slower });
  await page.addInitScript(() => {
    window.picture = 0;
    window.stuck = 0;
    const see = (type, note) =>
      new PerformanceObserver((list) => list.getEntries().forEach(note)).observe({
        type,
        buffered: true,
      });
    see('largest-contentful-paint', (entry) => (window.picture = Math.round(entry.startTime)));
    see('longtask', (entry) => (window.stuck = Math.max(window.stuck, Math.round(entry.duration))));
  });
  const tell = (what, numbers) => {
    const over = Object.keys(numbers).filter((name) => numbers[name] > LIMITS[slower][name]);
    failed ||= over.length > 0;
    const line = Object.entries(numbers).map(([name, value]) =>
      over.includes(name) ? `${name} ${value} (limit ${LIMITS[slower][name]})` : `${name} ${value}`,
    );
    console.log(
      `${slower}x  ${over.length ? 'SLOW' : 'good'}  ${what.padEnd(20)}${line.join(', ')}`,
    );
  };

  await page.goto(address, { waitUntil: 'load' });
  await page.waitForTimeout(2000);
  tell('Opening', await page.evaluate(() => ({ picture: window.picture, stuck: window.stuck })));

  const links = page.locator('header nav a[href*="#"]');
  const names = await links.evaluateAll((all) => all.map((one) => one.firstChild.textContent));
  for (const name of new Set(names.map((one) => one.trim()).filter(Boolean))) {
    // From the top each time, the way a visitor uses the menu first.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(700);
    await links.filter({ hasText: name }).first().click();
    const way = await page.evaluate(watch, 0);
    await page.waitForTimeout(1500);
    tell(`To "${name}"`, { ...way, unseen: await page.evaluate(unseen) });
  }

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(700);
  await page.mouse.move(700, 450);
  const wheel = page.evaluate(watch, 5000);
  for (let turn = 0; turn < 45; turn++) {
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(80);
  }
  const { longest, late } = await wheel;
  // A listener that may stop the wheel makes the browser wait for the script at every turn.
  const { result } = await tools.send('Runtime.evaluate', { expression: 'window' });
  const { listeners } = await tools.send('DOMDebugger.getEventListeners', {
    objectId: result.objectId,
  });
  const holdsWheel = listeners.filter((one) => one.type === 'wheel' && !one.passive).length;
  tell('Mouse wheel', { longest, late, holdsWheel });
  await context.close();
}
await browser.close();
server.close();
if (failed && !process.argv.includes('--show')) process.exitCode = 1;
