/* ---------- Route the menu download to the right platform ---------- */
const onMac = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints < 2;
const macAvailable = document.body.hasAttribute('data-mac-download');
if (onMac && macAvailable) document.documentElement.classList.add('on-mac');

const navDownload = document.querySelector('[data-nav-download]');
if (navDownload && onMac && macAvailable) {
  navDownload.href = navDownload.dataset.mac;
} else if (navDownload?.dataset.windows && /Windows NT/.test(navigator.userAgent)) {
  navDownload.href = navDownload.dataset.windows;
}

const installHelp = document.querySelector('#install-help');
if (installHelp) {
  const openInstallHelp = () => {
    if (location.hash === '#install-help') installHelp.open = true;
  };
  window.addEventListener('hashchange', openInstallHelp);
  // A second click on the same link changes no hash, but should still open the answer.
  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a[href="#install-help"]'))
      installHelp.open = true;
  });
  openInstallHelp();
}

/* ---------- Questions: one answer at a time, and beside the list there is always one ---------- */
const faq = document.querySelector('[data-faq]');
if (faq) {
  const beside = matchMedia('(min-width: 921px)');
  const questions = [...faq.querySelectorAll('details')];
  faq.addEventListener('click', (event) => {
    const open = event.target.closest('summary')?.parentElement.open;
    if (open && beside.matches) event.preventDefault();
  });
  const fill = () => {
    if (beside.matches && !questions.some(({ open }) => open)) questions[0].open = true;
  };
  beside.addEventListener('change', fill);
  // Older browsers do not close the others by themselves.
  for (const question of questions)
    question.addEventListener('toggle', () => {
      if (question.open) for (const other of questions) if (other !== question) other.open = false;
      fill();
    });
}

/* ---------- Light or dark: one button in the menu (theme.js decides before paint) ---------- */
const themeToggle = document.querySelector('[data-theme-toggle]');
const otherTheme = () => (document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
const showTheme = () => {
  if (!themeToggle) return;
  const label = `Switch to ${otherTheme()} theme`;
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
};
themeToggle?.addEventListener('click', () => {
  const change = () => window.acedTheme?.(otherTheme());
  if (motion.matches && document.startViewTransition) document.startViewTransition(change);
  else change();
});
document.addEventListener('themechange', showTheme);
showTheme();

let travelling = false;
const changes = new Set();
const refresh = () => {
  for (const update of changes) update();
};
document.addEventListener('visibilitychange', refresh);

// One observer for each margin/threshold, even for sections added later.
// Keep the last sighting during a jump, so only the destination wakes up on arrival.
const observers = new Map();
function watch(target, change, options = {}, once = false) {
  const key = JSON.stringify(options);
  if (!observers.has(key)) {
    const listeners = new Map();
    const observer = new IntersectionObserver((entries) => {
      const latest = new Map(entries.map((entry) => [entry.target, entry]));
      for (const [node, entry] of latest) {
        const group = listeners.get(node);
        if (!group) continue;
        group.entry = entry;
        for (const notify of group.callbacks) notify(entry);
      }
    }, options);
    observers.set(key, { observer, listeners });
  }
  const { observer, listeners } = observers.get(key);
  if (!listeners.has(target)) listeners.set(target, { callbacks: new Set() });
  const { callbacks, entry } = listeners.get(target);
  let inside = false;
  let active = false;
  const update = () => {
    const seen = inside && !travelling && !document.hidden;
    if (seen === active) return;
    active = seen;
    if (once) {
      callbacks.delete(notify);
      if (!callbacks.size) {
        listeners.delete(target);
        observer.unobserve(target);
      }
      changes.delete(update);
    }
    change(seen);
  };
  const notify = (entry) => {
    inside =
      entry.isIntersecting && (!once || entry.intersectionRatio >= (options?.threshold ?? 0));
    update();
  };
  callbacks.add(notify);
  changes.add(update);
  if (entry) notify(entry);
  else observer.observe(target);
}

// The first screen can paint without the parts far below it. Each of them is laid out (see .from-top in
// the styles) and then built in a task of its own, in a spare moment or at the latest on approach.
const queue = [];
let queued = false;
// Safari knows no idle moments: there a short pause has to do.
const whenIdle = window.requestIdleCallback ?? ((work) => setTimeout(work, 120));
const inSpareMoments = (...jobs) => {
  queue.push(...jobs);
  if (!queued) whenIdle(nextJob);
  queued = true;
};
// During continuous scrolling, reserve frames for the visible scenes. The approach
// observer still builds a section as it nears the screen, even if the queue waits.
let scrollingUntil = 0;
window.addEventListener(
  'scroll',
  () => {
    if (queued) scrollingUntil = performance.now() + 120;
  },
  { passive: true },
);
function nextJob() {
  if (travelling || document.hidden || performance.now() < scrollingUntil)
    return setTimeout(() => whenIdle(nextJob), 120);
  queue.shift()();
  queued = queue.length > 0;
  if (queued) whenIdle(nextJob);
}
const lowerParts = document.querySelectorAll('.from-top main > section:nth-of-type(n + 3)');
const lay = (part) => {
  if (!part.classList.contains('is-laid')) part.classList.add('is-laid');
};
// First their real heights, one after the other. Until then a jump would miss its place, so a key or a
// click does not wait for that, and after a jump with the scroll bar the page holds on to what is seen.
lowerParts.forEach((part) => inSpareMoments(() => lay(part)));
if (lowerParts.length) {
  let was = window.scrollY;
  const all = () => {
    for (const type of ['keydown', 'pointerdown']) window.removeEventListener(type, all);
    window.removeEventListener('scroll', jumped);
    lowerParts.forEach(lay);
  };
  const jumped = () => {
    const step = Math.abs(window.scrollY - was);
    was = window.scrollY;
    if (step < innerHeight) return;
    const seen = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    const at = seen?.getBoundingClientRect().top;
    all();
    if (seen) window.scrollBy({ top: seen.getBoundingClientRect().top - at, behavior: 'instant' });
  };
  for (const type of ['keydown', 'pointerdown'])
    window.addEventListener(type, all, { passive: true });
  window.addEventListener('scroll', jumped, { passive: true });
}
function prepare(section, build) {
  if (!section || !('IntersectionObserver' in window)) return;
  const part = section.closest('section');
  let ready = false;
  const start = () => {
    if (ready) return;
    ready = true;
    lay(part);
    build();
  };
  watch(section, start, { rootMargin: '100% 0px' }, true);
  inSpareMoments(start);
}

/** A scene's delays keep their remaining time when the visitor leaves. */
function timeline(target) {
  let running = false;
  const pending = new Set();
  const start = (job) => {
    job.start = performance.now();
    job.id = setTimeout(() => {
      pending.delete(job);
      job.work();
    }, job.left);
  };
  const later = (work, left) => {
    const job = { work, left };
    pending.add(job);
    if (running) start(job);
    return () => {
      clearTimeout(job.id);
      pending.delete(job);
    };
  };
  watch(target, (seen) => {
    running = seen;
    for (const job of pending) {
      if (seen) start(job);
      else {
        clearTimeout(job.id);
        job.left -= performance.now() - job.start;
      }
    }
  });
  return later;
}

if ('IntersectionObserver' in window) {
  for (const part of document.querySelectorAll(
    '.ov-writing i, .ov-ear, .keys, .pad-asks, .plan-models img',
  )) {
    watch(part, (seen) => part.classList.toggle('in-view', seen));
  }

  // Keep the position of one-off transitions (including delayed words) and scripted flights.
  for (const scene of document.querySelectorAll(
    '.hero, .places, [data-story-panel], [data-apps-rail], .apps-aced, .setup-pin, .feature, .recap-feature, .eve, .plans, .mac-laptop, .faq, .final',
  )) {
    let paused = [];
    watch(scene, (seen) => {
      if (seen) {
        scene.classList.add('has-played');
        for (const effect of paused) if (effect.playState === 'paused') effect.play();
        paused = [];
      } else {
        paused = scene
          .getAnimations({ subtree: true })
          .filter(
            (effect) =>
              effect.playState === 'running' && effect.effect.getTiming().iterations !== Infinity,
          );
        for (const effect of paused) effect.pause();
      }
    });
  }
}

/* ---------- Menu: mark the section being read ---------- */
const menuLinks = [...document.querySelectorAll('.nav-links a')];
const menuSections = menuLinks
  .map((link) => document.getElementById(link.hash.slice(1)))
  .filter(Boolean);
if (menuSections.length && 'IntersectionObserver' in window) {
  const inView = new Set();
  const markMenu = () => {
    // The first section, in page order, that crosses the middle of the window.
    const current = menuSections.find((section) => inView.has(section));
    for (const link of menuLinks) {
      if (current && link.hash === `#${current.id}`) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) inView.add(entry.target);
        else inView.delete(entry.target);
      }
      markMenu();
    },
    { rootMargin: '-45% 0px -50% 0px' },
  );
  menuSections.forEach((section) => observer.observe(section));
}

if ('IntersectionObserver' in window) {
  for (const strip of document.querySelectorAll('[data-logo-strip]')) {
    const viewport = strip.querySelector('[data-logo-window]');
    const track = strip.querySelector('[data-logo-track]');
    const copy = track.firstElementChild.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    track.append(copy);
    // The strip already has its looping layout (see .js in theme.js); this shows its Pause button.
    strip.classList.add('logo-loop');

    watch(viewport, (seen) => viewport.classList.toggle('is-visible', seen));

    const pause = strip.querySelector('[data-logo-pause]');
    pause.addEventListener('click', () => {
      const paused = viewport.classList.toggle('is-paused');
      const action = paused ? 'Play' : 'Pause';
      pause.textContent = action;
      pause.setAttribute('aria-label', action + ' ' + pause.dataset.logoPause);
    });
  }
}

/* ---------- The menu: plain words over the call, a floating bar once the page moves ---------- */
const homeMenu = document.querySelector('.nav-home');
if (homeMenu && 'IntersectionObserver' in window) {
  const marker = document.createElement('i');
  marker.className = 'nav-marker';
  document.body.prepend(marker);
  new IntersectionObserver(([entry]) => {
    homeMenu.classList.toggle('is-afloat', !entry.isIntersecting);
  }).observe(marker);
}

const motion = matchMedia('(prefers-reduced-motion: no-preference)');
// Somebody who saves data gets pictures in place of films.
const thrifty = Boolean(navigator.connection?.saveData);

/* ---------- Links move by the clock. The browser handles all other scrolling. ---------- */
const page = document.documentElement;

{
  let moving = 0;
  const stop = () => {
    cancelAnimationFrame(moving);
    if (!travelling) return;
    travelling = false;
    refresh();
  };
  for (const taking of ['pointerdown', 'touchstart', 'keydown', 'wheel', 'popstate'])
    window.addEventListener(taking, stop, { passive: true });

  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element && event.target.closest('a[href*="#"]');
    if (!link || link.origin + link.pathname !== location.origin + location.pathname) return;
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target || !motion.matches) return;
    event.preventDefault();
    const { hash } = link;
    const end = () => {
      const top = target.getBoundingClientRect().top + window.scrollY;
      const margin = parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
      return Math.min(page.scrollHeight - innerHeight, Math.max(0, top - margin));
    };
    cancelAnimationFrame(moving);
    // Before the page moves, so that Back leads to where the visitor was.
    if (location.hash !== hash) history.pushState(null, '', hash);
    travelling = true;
    refresh();
    lowerParts.forEach(lay); // the way there needs every height above it
    // Give an answer opened by the same link a frame to take its place.
    moving = requestAnimationFrame(() => {
      const to = end();
      const distance = to - window.scrollY;
      const far = Math.abs(distance) > innerHeight * 1.5;
      const from = far ? to - Math.sign(distance) * innerHeight * 0.38 : window.scrollY;
      const duration = far ? 320 : 390;
      // The first pictures of a new place take longest to draw. The clock starts after them, so that
      // the last bit of the way is always seen.
      let still = far ? 2 : 0;
      let start = performance.now();
      let expected = window.scrollY;
      const move = (now) => {
        if (Math.abs(window.scrollY - expected) > 2) return stop();
        const part = Math.min(1, (now - start) / duration);
        const eased = far ? 1 - (1 - part) ** 3 : part * part * (3 - 2 * part);
        expected = part === 1 ? end() : from + (to - from) * eased;
        window.scrollTo({ top: expected, behavior: 'instant' });
        if (part < 1) {
          moving = requestAnimationFrame((next) => {
            if (still-- > 0) start = next;
            move(next);
          });
          return;
        }
        // pushState already set the hash. Navigating again forces a second layout.
        // Move keyboard focus without scrolling or adding a permanent tab stop.
        if (!target.hasAttribute('tabindex') && target.tabIndex < 0) {
          target.tabIndex = -1;
          target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
        }
        target.focus({ preventScroll: true });
        stop();
      };
      move(start);
    });
  });

  if ('IntersectionObserver' in window) {
    for (const part of document.querySelectorAll(
      '.section-head, .apps-head, .switches, .plan, .plans-foot, .mac-steps, .faq, .final-inner > *',
    )) {
      part.classList.add('rise');
      watch(part, () => part.classList.add('is-in'), { rootMargin: '0px 0px -12% 0px' }, true);
    }
  }
}

/* ---------- After a click on Download: what is happening, and what to do next ---------- */
const fetching = document.querySelector('[data-fetching]');
if (fetching) {
  const what = fetching.querySelector('[data-fetching-what]');
  const then = fetching.querySelector('[data-fetching-then]');
  let leaving = 0;
  const leave = () => {
    clearTimeout(leaving);
    fetching.classList.add('is-away');
    leaving = setTimeout(() => (fetching.hidden = true), 400);
  };
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element && event.target.closest('a[href]');
    const file = link && link.pathname.split('/').pop();
    if (!file || !/\.(exe|dmg)$/.test(file)) return;
    const mac = file.endsWith('.dmg');
    clearTimeout(leaving);
    fetching.classList.add('is-away');
    fetching.hidden = false;
    what.textContent = `Downloading ACED for ${mac ? 'Mac' : 'Windows'}`;
    then.textContent = `When it is done, open ${file}.`;
    fetching.getBoundingClientRect(); // from there it moves into place
    fetching.classList.remove('is-away');
    leaving = setTimeout(leave, 14000);
  });
  fetching.querySelector('[data-fetching-close]').addEventListener('click', leave);
}

/* ---------- Prices: dollars or rupees, a month or a year, and an offer that ends by itself ---------- */
const endOffer = () => {
  const { offer } = document.body.dataset;
  if (!offer) return;
  const left = Number(offer) * 1000 - Date.now();
  if (left <= 0) delete document.body.dataset.offer;
  return left;
};
// A page that stays in view is told as well. No timer runs for longer than this.
const LONGEST_TIMER = 2 ** 31 - 1;
const offerLeft = endOffer();
if (offerLeft > 0) setTimeout(endOffer, Math.min(offerLeft + 500, LONGEST_TIMER));
document.addEventListener('visibilitychange', endOffer);
const pricing = document.querySelector('[data-pricing]');
if (pricing) {
  const switches = pricing.querySelector('[data-switches]');
  const buttons = [...switches.querySelectorAll('[data-pick]')];
  const about = { inr: 'currency', usd: 'currency', month: 'period', year: 'period' };
  const pick = (choice) => {
    endOffer();
    pricing.dataset[about[choice]] = choice;
    for (const button of buttons)
      if (about[button.dataset.pick] === about[choice])
        button.setAttribute('aria-pressed', String(button.dataset.pick === choice));
  };
  for (const button of buttons)
    button.addEventListener('click', () => {
      pricing.classList.add('is-switched');
      pick(button.dataset.pick);
    });
  switches.hidden = false;
  if ('IntersectionObserver' in window) {
    watch(
      pricing.querySelector('.plans'),
      () => pricing.classList.add('is-in'),
      { rootMargin: '0px 0px -25% 0px' },
      true,
    );
  } else pricing.classList.add('is-in');
}

/* ---------- New Year above the prices, while the offer runs: 2027 lands on the ridge as the fireworks
   go off. Snow falls over the whole part. One button stops all of it. ---------- */
const eve = document.querySelector('[data-eve]');
prepare(document.body.dataset.offer && eve, () => {
  const between = (low, high) => low + Math.random() * (high - low);
  let still = false;
  let changed = () => {};

  // What a burst throws on the snow and the slopes
  const lamps = [...eve.querySelectorAll('i')];
  const tones = { gold: '255 179 71', white: '207 224 255', ice: '95 152 255' };
  let turn = 0;
  const light = (x, y, tone, power) => {
    const lamp = lamps[turn++ % lamps.length];
    lamp.style.left = `${x}px`;
    lamp.style.top = `${y + 70}px`;
    lamp.style.setProperty('--glow', tones[tone]);
    lamp.animate([{ opacity: 0 }, { opacity: 0.34 * power, offset: 0.05 }, { opacity: 0 }], {
      duration: 1500,
      easing: 'cubic-bezier(0.2, 0.6, 0.4, 1)',
    });
  };

  const sky = eve.querySelector('[data-eve-fire]');
  let fire = null;
  let shown = false;
  let skyInView = false;
  const burn = () => {
    if (!fire) return;
    if (!skyInView) return fire.stop();
    if (!motion.matches) return fire.still();
    if (!shown || still) return fire.stop();
    fire.play();
  };
  const begin = () => {
    if (!shown || !skyInView || !fire || !motion.matches || fire.began) return burn();
    fire.began = true;
    fire.show();
    burn();
  };
  watch(sky, (seen) => {
    skyInView = seen;
    begin();
  });
  /** Getting the graphics card ready and drawing the show happen in a worker, away from the page. */
  const hire = async () => {
    if (!sky.transferControlToOffscreen)
      return (await import(eve.dataset.eve)).fireworks(sky, light);
    const worker = new Worker(eve.dataset.eve, { type: 'module' });
    const canvas = sky.transferControlToOffscreen();
    worker.postMessage({ canvas }, [canvas]);
    const works = await new Promise((done) => {
      worker.onmessage = ({ data }) => done(data);
      worker.onerror = () => done(false);
    });
    if (!works) return null;
    worker.onmessage = ({ data }) => light(...data);
    const show = {};
    for (const does of ['fit', 'send', 'show', 'play', 'stop', 'still'])
      show[does] = (...how) => worker.postMessage({ does, how });
    return show;
  };
  // In a spare moment, or at the latest on approach: the night is ready when somebody arrives.
  prepare(sky, async () => {
    fire = await hire();
    if (!fire) return;
    const fit = () =>
      fire.fit(sky.clientWidth || 1, sky.clientHeight || 1, Math.min(1.5, devicePixelRatio));
    fit();
    new ResizeObserver(fit).observe(sky);
    begin();
  });
  watch(
    pricing.querySelector('.section-head h2'),
    () => {
      shown = true;
      begin();
    },
    { rootMargin: '0px 0px -20% 0px', threshold: 0.9 },
    true,
  );
  // A click on the sky sends one up there.
  pricing.addEventListener('click', (event) => {
    if (!fire || still || !motion.matches || event.target.closest('a, button, .plans')) return;
    const { left, top, width, height } = sky.getBoundingClientRect();
    const [x, y] = [(event.clientX - left) / width, (event.clientY - top) / height];
    if (y > 0.05 && y < 0.72)
      fire.send(x, y, y < 0.4 && turn % 3 === 0 ? 'willow' : 'round', ['gold', 'white', 'ice'][turn % 3]); // prettier-ignore
  });

  const snow = document.querySelector('[data-snow]');
  const pen = snow.getContext('2d');
  // Near flakes are out of focus, far ones are small and sharp.
  const flakeOf = (soft) => {
    const made = document.createElement('canvas');
    made.width = made.height = 32;
    const ink = made.getContext('2d');
    const shade = ink.createRadialGradient(16, 16, 0, 16, 16, 16);
    shade.addColorStop(0, '#ffffff');
    shade.addColorStop(1 - soft, 'rgba(255, 255, 255, 0.92)');
    shade.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ink.fillStyle = shade;
    ink.fillRect(0, 0, 32, 32);
    return made;
  };
  const looks = [flakeOf(0.55), flakeOf(0.75), flakeOf(0.98)];
  let wide = 0;
  let high = 0;
  let flakes = [];
  let moving = 0;
  let last = 0;
  let inView = false;
  const flake = () => {
    const close = Math.random() ** 2.6;
    return {
      x: between(-20, wide + 20),
      y: between(0, high),
      size: 2.2 + close * 8,
      look: close < 0.2 ? 0 : close < 0.55 ? 1 : 2,
      falls: 15 + close * 44,
      drift: between(5, 18),
      turn: between(0.3, 0.8),
      phase: between(0, 6.28),
      shade: close < 0.55 ? 0.55 + close * 0.6 : 0.5,
    };
  };
  // Keep the drop, rebound and debris on the snowfall clock, even without WebGL.
  const frame = eve.querySelector('.eve-year');
  const year = frame.querySelector('span');
  const drop = 0.8;
  let age = -drop;
  let unit = 1;
  let ridge = 0;
  const debris = [];
  const settle = () => {
    pricing.classList.remove('is-falling');
    year.style.transform = '';
    debris.length = 0;
    age = Infinity;
  };
  const land = (passed) => {
    if (age === Infinity || !shown || !skyInView) return;
    const before = age;
    age += passed;
    if (age < 0) {
      const progress = 1 + age / drop;
      year.style.transform = `translateY(${34 * (progress ** 2 - 1)}%)`;
      return;
    }
    if (before < 0) {
      pricing.classList.remove('is-falling');
      // Settle the loose rock along the crest without shaking the page.
      for (const peak of eve.querySelectorAll('.ridge-left, .ridge-right')) {
        peak.animate(
          [
            { transform: 'translateY(3px)' },
            { transform: 'translateY(-1px)' },
            { transform: 'none' },
          ],
          { duration: 220, easing: 'ease-out' },
        );
      }
      // Contact points under the feet of the digits, in the same units as the artwork.
      for (const foot of [-215, -153, -53, 42, 115, 190]) {
        for (let i = 0; i < 68; i++) {
          const rock = i >= 65;
          const mist = i < 22;
          debris.push({
            x: foot + between(-18, 18),
            y: between(0, 6),
            delay: between(0, 0.085),
            vx: between(-1, 1) * (mist ? 150 : 168),
            vy: mist ? between(-25, 91) : between(42, 214),
            size: rock ? between(2.3, 4.7) : mist ? between(10, 31) : between(1, 3.8),
            spin: between(-10, 10),
            life: mist ? between(0.8, 1.65) : between(0.5, 0.92),
            mist,
            rock,
          });
        }
      }
    }
    if (age < 0.24) {
      const t = age / 0.24;
      year.style.transform = `translateY(${-10 * t * (1 - t)}%)`;
    } else if (before < 0.24) year.style.transform = '';
    if (age > 1.75) settle();
  };
  const scatter = () => {
    if (!debris.length) return;
    pen.save();
    pen.translate(wide / 2, ridge);
    pen.scale(unit, unit);
    for (const bit of debris) {
      const t = age - bit.delay;
      if (t < 0 || t > bit.life) continue;
      // Powder slows in the air. Heavier chips tumble on a ballistic arc.
      const travel = bit.mist ? (1 - Math.exp(-3 * t)) / 3 : t;
      const x = bit.x + bit.vx * travel;
      const y = bit.y - bit.vy * travel + (bit.mist ? 24 : 375) * t * t;
      const size = bit.size * (bit.mist ? 0.65 + 2 * t : 1);
      pen.globalAlpha = (bit.mist ? 0.16 : 1) * Math.min(1, (1 - t / bit.life) * 1.65);
      if (bit.rock) {
        pen.save();
        pen.translate(x, y);
        pen.rotate(t * bit.spin);
        pen.scale(size, size);
        pen.fillStyle = '#15294c';
        pen.beginPath();
        pen.moveTo(-1, 0);
        pen.lineTo(-0.3, -0.76);
        pen.lineTo(0.86, -0.41);
        pen.lineTo(0.6, 0.8);
        pen.lineTo(-0.6, 0.55);
        pen.fill();
        pen.fillStyle = '#96b3d6';
        pen.fillRect(-0.4, -0.62, 0.9, 0.35);
        pen.restore();
      } else {
        pen.drawImage(looks[bit.mist ? 2 : 0], x - size / 2, y - size / 2, size, size);
      }
    }
    pen.restore();
  };
  const draw = () => {
    pen.clearRect(0, 0, wide, high);
    scatter();
    for (const { x, y, size, look, drift, phase, shade } of flakes) {
      pen.globalAlpha = shade;
      pen.drawImage(looks[look], x + Math.sin(phase) * drift - size / 2, y - size / 2, size, size);
    }
  };
  const fall = (now) => {
    const passed = Math.min(0.05, (now - last) / 1000);
    last = now;
    land(passed);
    for (const each of flakes) {
      each.y += each.falls * passed;
      each.phase += each.turn * passed;
      if (each.y > high + 6) Object.assign(each, flake(), { y: -6 });
    }
    draw();
    moving = requestAnimationFrame(fall);
  };
  const snowOrNot = () => {
    cancelAnimationFrame(moving);
    if (!inView || still || !motion.matches) return;
    last = performance.now();
    moving = requestAnimationFrame(fall);
  };
  new ResizeObserver(() => {
    const grown = wide !== snow.clientWidth;
    wide = snow.clientWidth;
    high = snow.clientHeight;
    unit = year.getBoundingClientRect().height / 242;
    ridge = frame.offsetTop;
    snow.width = wide;
    snow.height = high;
    if (grown) flakes = Array.from({ length: Math.round((wide * high) / 11000) }, flake);
    draw();
  }).observe(snow);
  watch(snow, (seen) => {
    inView = seen;
    snowOrNot();
  });

  if (motion.matches) {
    year.style.transform = 'translateY(-34%)';
    pricing.classList.add('is-falling');
  }
  const stop = document.querySelector('[data-snow-pause]');
  changed = () => {
    if (still || !motion.matches) {
      for (const effect of eve.getAnimations({ subtree: true })) effect.cancel();
      settle();
      draw();
    }
    stop.hidden = !motion.matches;
    pricing.classList.toggle('is-still', still);
    stop.title = `${still ? 'Start' : 'Stop'} the snow and fireworks`;
    stop.setAttribute('aria-label', stop.title);
    begin();
    snowOrNot();
  };
  stop.addEventListener('click', () => {
    still = !still;
    changed();
  });
  motion.addEventListener('change', changed);
  changed();
});

/** Puts each word of a line in a box of its own, so that they can come in one by one. --i is its
 * place, counted from `from`; the line keeps the place of its first word. */
const splitWords = (line, from = 0) => {
  const words = [];
  line.style.setProperty('--i', from);
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const text of texts) {
    const parts = text.data.split(/([ \n]+)/).filter(Boolean); // "2 million" stays together
    text.replaceWith(
      ...parts.map((part) => {
        if (!part.trim()) return ' ';
        const word = document.createElement('span');
        word.className = 'word';
        word.textContent = part;
        word.style.setProperty('--i', from + words.length);
        words.push(word);
        return word;
      }),
    );
  }
  return words;
};
/** The words of an answer in ACED's window: its lines come in one after the other. */
const splitAnswer = (answer) => {
  let count = 0;
  for (const line of answer.querySelectorAll('.ov-say, .ov-ln'))
    count += splitWords(line, count).length;
  return count;
};
const WORD = 0.034; // seconds from one word of an answer to the next, as in the app

/* ---------- The call at the top: the film keeps the time, the ACED window follows it ---------- */
// He asks, and the words appear as they are heard. When he stops, ACED writes, and the window opens
// with the line to say. The film plays only while it is on screen and the tab is showing. Visitors who
// prefer reduced motion or save data see the first question answered, and can start it themselves.
const hero = document.querySelector('[data-hero]');
const film = hero?.querySelector('[data-hero-film]');
if (hero && film && 'IntersectionObserver' in window) {
  const LINGER = 0.3; // the last answer stays this long after he starts to speak again
  const HEARD = 0.2; // from his first word to the first word on screen
  const OPENS = 0.15; // from his last word until the window opens
  const READY = 0.7; // from his last word to the first word of the answer
  const tiles = [...hero.querySelectorAll('[data-hero-tile]')];
  const pause = hero.querySelector('[data-hero-pause]');
  const steps = [...hero.querySelectorAll('[data-hero-go]')];
  const pane = hero.querySelector('[data-hero-window]');
  const status = hero.querySelector('[data-hero-state]');
  const clock = hero.querySelector('[data-hero-clock]');

  const turns = [...hero.querySelectorAll('[data-hero-turn]')].map((element) => ({
    element,
    ask: Number(element.dataset.ask),
    end: Number(element.dataset.end),
    heard: splitWords(element.querySelector('.ov-q')),
    // While the words come in, the window says that it is writing.
    writes: 0.2 + splitAnswer(element.querySelector('.hero-answer')) * WORD,
  }));

  let shown = '';
  /** Shows one question: with the words heard so far, while ACED writes, or with its answer. */
  const show = (turn, heard = Infinity, writing = false) => {
    const state = `${turns.indexOf(turn)}:${heard}:${writing}`;
    if (state === shown) return;
    shown = state;
    const answered = heard === Infinity;
    for (const other of turns) other.element.classList.toggle('is-on', other === turn);
    turn.heard.forEach((word, i) => word.classList.toggle('is-in', i < heard));
    hero.dataset.phase = writing ? 'write' : answered ? 'say' : heard ? 'ask' : 'wait';
    if (answered && !writing) hero.classList.add('is-told'); // the headline gets its full colour
    steps.forEach((step, i) => {
      if (turns[i] === turn) step.setAttribute('aria-current', 'true');
      else step.removeAttribute('aria-current');
    });
  };
  let filled = '';
  /** Fills the short lines under the call: questions done, and how far this one is. The lines are 34
      pixels long, so they move in half pixels and not with every picture of the film. */
  const progress = (turn, part) => {
    const at = turns.indexOf(turn);
    const far = Math.round(part * 68) / 68;
    if (filled === `${at}:${far}`) return;
    filled = `${at}:${far}`;
    steps.forEach((step, i) =>
      step.style.setProperty('--p', i < at ? 1 : i > at ? 0 : far.toFixed(3)),
    );
  };

  let rounds = 0; // how often the film has come round to its start
  let last = 0;
  /** The page at one moment of the film. */
  const draw = () => {
    const time = film.currentTime;
    if (time < last - 5) rounds++;
    last = time;
    let i = turns.findLastIndex((turn) => time >= turn.ask + LINGER);
    // Before the first question of the next round, the last answer is still up.
    if (i < 0) i = rounds ? turns.length - 1 : 0;
    const turn = turns[i];
    const from = turn.ask + (i || rounds ? LINGER : 0);
    const next =
      i + 1 < turns.length ? turns[i + 1].ask + LINGER : film.duration + turns[0].ask + LINGER;
    const now = time < from && rounds ? time + film.duration : time;
    const answer = turn.end + READY;
    const opens = turn.end + OPENS;
    if (now >= opens) show(turn, Infinity, now < answer);
    else {
      const span = turn.end - 0.1 - (turn.ask + HEARD);
      const part = (time - turn.ask - HEARD) / span;
      show(turn, Math.ceil(Math.max(0, part) * turn.heard.length));
    }
    const writing = now >= opens && now < answer + turn.writes;
    const doing = writing ? 'Writing' : 'Listening';
    if (status.textContent !== doing) status.textContent = doing;
    const sound = writing ? 'write' : time >= turn.ask && time < opens ? 'hear' : '';
    if (pane.dataset.ov !== sound) pane.dataset.ov = sound;
    const seconds = Math.floor(12 * 60 + 48 + rounds * (film.duration || 0) + time);
    const told = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    if (clock.textContent !== told) clock.textContent = told;
    progress(turn, Math.min(1, Math.max(0, (now - from) / (next - from))));
  };

  let seen = false;
  let held = !motion.matches || thrifty;
  // Looks at the time once for each picture of the film, where the browser can say so.
  let picture;
  const nextPicture = film.requestVideoFrameCallback
    ? (then) => film.requestVideoFrameCallback(then)
    : requestAnimationFrame;
  let run = 0;
  const tick = (mine) => {
    if (mine !== run) return;
    draw();
    picture = nextPicture(() => tick(mine));
  };
  const visibleTiles = new Set();
  for (const tile of tiles)
    watch(tile, (visible) => {
      if (visible) visibleTiles.add(tile);
      else visibleTiles.delete(tile);
      if (visible && seen && !held) tile.play().catch(() => {});
      else tile.pause();
    });
  const hold = (on) => {
    held = on;
    hero.classList.toggle('is-held', on);
    pause.setAttribute('aria-label', `${on ? 'Play' : 'Pause'} the interview`);
  };
  const update = () => {
    if (seen && !held && !document.hidden) {
      for (const tile of visibleTiles) tile.play().catch(() => {});
      // A browser that will not play films by itself keeps the picture, with the answer up.
      film.play().catch((error) => {
        if (error.name !== 'NotAllowedError') return;
        hold(true);
        update();
        show(turns[0]);
      });
    } else for (const one of [film, ...tiles]) one.pause();
  };
  for (const one of [film, ...tiles])
    one.addEventListener('playing', () => one.classList.add('is-rolling'));
  film.addEventListener('playing', () => tick(++run));
  film.addEventListener('pause', () => {
    run++;
    if (film.cancelVideoFrameCallback) film.cancelVideoFrameCallback(picture);
    else cancelAnimationFrame(picture);
  });

  pause.addEventListener('click', () => {
    hold(!held);
    update();
  });
  steps.forEach((step, i) =>
    step.addEventListener('click', () => {
      rounds = 0;
      last = 0;
      if (held) {
        // Nothing is moving: show that question answered.
        film.currentTime = turns[i].end + 2;
        show(turns[i]);
        progress(turns[i], 1);
      } else film.currentTime = i ? turns[i].ask + LINGER : 0;
    }),
  );
  film.addEventListener('seeked', () => {
    if (!film.paused) draw();
  });

  hero.querySelector('[data-hero-controls]').hidden = false;
  hold(held);
  progress(turns[0], 0);
  if (held) show(turns[0]);
  else {
    show(turns[0], 0);
    // On a slow connection the picture waits with the answer up rather than an empty window.
    timeline(film)(() => {
      if (!film.currentTime) show(turns[0]);
    }, 2500);
  }
  watch(
    film,
    (visible) => {
      seen = visible;
      update();
    },
    { threshold: 0.15 },
  );
  motion.addEventListener('change', () => {
    if (!motion.matches) hold(true);
    update();
  });
}

// The summary is written once, when it comes into view.
const recap = document.querySelector('[data-recap]');
if (recap && motion.matches && 'IntersectionObserver' in window) {
  recap.querySelectorAll('.ov-hd, .ov-ln').forEach((line, i) => line.style.setProperty('--i', i));
  recap.classList.add('is-waiting');
  watch(recap, () => recap.classList.remove('is-waiting'), { threshold: 0.5 }, true);
}

/* ---------- Where you want to work: logos on one line, on their way to finish the sentence ---------- */
const places = document.querySelector('[data-places]');
if (places && 'IntersectionObserver' in window) {
  const STEP = 1200; // from one company to the next, the way there included
  const HOME = 1500; // on the words the sentence starts with
  const BEHIND = 7; // so many of those that have been there wait out of sight on the left
  const line = places.querySelector('[data-places-line]');
  const words = places.querySelector('[data-places-any]');
  const pause = places.querySelector('[data-places-pause]');
  const stops = [...line.children]; // the words, then the companies

  let at = 0;
  let from = 0;
  let widths = [];
  /** Puts everyone in line: the first at the end of the sentence, the others smaller and fainter the
   * further away they are. */
  let room = 0;
  const arrange = () => {
    const unit = Math.min(1.08, Math.max(0.76, innerWidth * 0.000694));
    // After the words a logo needs more air than a word does. On a phone it has a line of its own.
    const air = from > 1 ? 11 * unit : 0;
    line.style.setProperty('--air', `${air}px`);
    let x = at ? air : 0;
    for (let place = 0; place < stops.length; place++) {
      const who = (at + place) % stops.length;
      const stop = stops[who];
      const gone = place >= stops.length - BEHIND;
      const size = place ? 0.56 * 0.945 ** (place - 1) : 1;
      const width = widths[who] * size;
      // They fade in at the far end. The one in the sentence is always clear.
      const near = place ? Math.min(1, Math.max(0, (room - x - width) / (70 * unit))) : 1;
      stop.classList.toggle('is-gone', gone);
      stop.style.transform = gone
        ? `translateX(${-70 * unit}px) scale(0.9)`
        : `translateX(${x.toFixed(1)}px) scale(${size.toFixed(3)})`;
      stop.style.opacity = gone ? 0 : ((1 - 0.06 * place) * near).toFixed(3);
      stop.style.setProperty('--late', gone ? '0s' : `${Math.min(place, 9) * 32}ms`);
      if (!place) line.style.setProperty('--fill', who ? width.toFixed(1) : 0);
      if (!gone) x += width + (place ? 37 * 0.97 ** place : 50) * unit;
    }
  };
  const measure = () => {
    if (!motion.matches) return;
    const row = line.parentElement.getBoundingClientRect();
    const end = words.getBoundingClientRect();
    from = end.left - row.left;
    widths = stops.map((stop) => stop.offsetWidth);
    room = line.clientWidth + line.offsetLeft - from;
    places.classList.remove('is-moving');
    line.style.setProperty('--from', `${from}px`);
    line.style.setProperty('--mid', `${end.top - row.top + end.height / 2}px`);
    arrange();
    places.classList.add('is-on');
    requestAnimationFrame(() => places.classList.add('is-moving'));
  };

  let visible = false;
  let held = false; // by the button
  let timer = 0;
  const wait = () => {
    clearTimeout(timer);
    if (!visible || held || document.hidden || !motion.matches) return;
    timer = setTimeout(
      () => {
        at = (at + 1) % stops.length;
        arrange();
        wait();
      },
      at ? STEP : HOME,
    );
  };
  /** Without motion the styles lay the logos out in rows, with nothing of the line left on them. */
  const settle = () => {
    pause.hidden = !motion.matches;
    if (motion.matches) requestAnimationFrame(measure);
    else {
      places.classList.remove('is-on', 'is-moving');
      for (const part of [line, ...stops]) part.removeAttribute('style');
    }
    wait();
  };
  pause.addEventListener('click', () => {
    held = !held;
    places.classList.toggle('is-held', held);
    pause.setAttribute('aria-label', `${held ? 'Play' : 'Pause'} the companies`);
    wait();
  });
  prepare(places, () => {
    settle();
    motion.addEventListener('change', settle);
    // Sizes, not window events: a phone's address bar that comes and goes must not disturb the line.
    const sizes = new ResizeObserver(measure);
    sizes.observe(words.parentElement);
    sizes.observe(line);
    watch(
      line,
      (seen) => {
        visible = seen;
        places.classList.toggle('is-visible', visible);
        if (visible) places.classList.add('is-in');
        wait();
      },
      { threshold: 0.25 },
    );
  });
}

/* ---------- Your resume has the answer: a question, the line that fits it, the words to say ---------- */
// Somebody asks, a marker finds the line in the resume, and a copy of that line is carried into the
// ACED window, where it turns into the answer. It goes on by itself until the visitor takes over.
const story = document.querySelector('[data-story]');
prepare(story, () => {
  const DWELL = 9500; // one question and the time to read its answer
  const MARK = 1000; // from the start of the question to the marker
  const LIFT = 1700; // until the marked line lifts off the page
  const FLIGHT = 1750; // it grows, stays to be read, and goes into the window
  const SAY = 1640; // into its flight it turns into the first word of the answer
  const LATEST = 3400; // the answer never waits longer than this for the flight
  const wrap = story.querySelector('[data-story-wrap]');
  const panel = story.querySelector('[data-story-panel]');
  const desk = story.querySelector('[data-story-desk]');
  const pause = story.querySelector('[data-story-pause]');
  const list = story.querySelector('[data-story-tabs]');
  const pane = story.querySelector('[data-story-window]');
  const status = story.querySelector('[data-story-state]');
  const clock = story.querySelector('[data-story-clock]');
  const tabs = [...list.querySelectorAll('[data-story-tab]')];
  const papers = [...desk.querySelectorAll('[data-paper]')];
  const who = [...story.querySelectorAll('[data-story-who]')]; // the faces, their roles, their files
  const asks = [...story.querySelectorAll('[data-story-ask]')];
  const turns = [...story.querySelectorAll('[data-story-say]')].map((say, i) => {
    const cv = Number(say.dataset.cv);
    splitWords(asks[i]);
    splitWords(say.querySelector('.ov-q'));
    return {
      cv,
      ask: asks[i],
      say,
      first: say.querySelector('.ov-say'),
      writes: (splitAnswer(say) * WORD + 0.2) * 1000,
      line: papers[cv].querySelectorAll('[data-cv-line]')[Number(say.dataset.line)],
    };
  });
  const wide = matchMedia('(min-width: 1101px)');
  const slip = document.createElement('div');
  slip.className = 'story-slip';
  slip.setAttribute('aria-hidden', 'true');
  wrap.append(slip);

  let current = 0;
  let elapsed = 0;
  let playing = false;
  const later = timeline(panel);
  let waits = [];
  let flight;

  /** In one column only a strip of the page shows: it slides to the line that was asked for. */
  const place = () => {
    const middleOfDesk = wide.matches ? 0 : desk.clientHeight * 0.6;
    const positions = papers.map((paper, cv) => {
      if (wide.matches) return 0;
      const { line } =
        turns[current].cv === cv ? turns[current] : turns.find((one) => one.cv === cv);
      const middle = line.offsetTop + line.offsetHeight / 2;
      return Math.min(0, Math.round(middleOfDesk - middle));
    });
    papers.forEach((paper, i) => {
      paper.style.setProperty('--y', positions[i] + 'px');
    });
  };
  /** The active tab's line: how far through that person's questions we are. */
  const paint = () => {
    const { cv } = turns[current];
    const own = turns.filter((turn) => turn.cv === cv);
    const part = playing ? (own.indexOf(turns[current]) + elapsed / DWELL) / own.length : 1;
    tabs.forEach((tab, i) => tab.style.setProperty('--p', i === cv ? part.toFixed(3) : 0));
    const time = 8 * 60 + 12 + Math.floor((current * (DWELL + 100) + elapsed) / 1000);
    const told = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
    if (clock.textContent !== told) clock.textContent = told;
  };
  const read = (turn) => {
    for (const { line } of turns) line.classList.toggle('is-read', line === turn?.line);
  };
  /** Lifts a copy of the marked line off the page and carries it to where its answer will be. */
  const carry = ({ cv, line, first }) => {
    const home = wrap.getBoundingClientRect();
    const [from, to] = [line, first].map((one) => one.getBoundingClientRect());
    const grown = wide.matches ? 1.25 : 1.06;
    const size = parseFloat(getComputedStyle(papers[cv]).fontSize);
    const there = line.firstElementChild.getClientRects()[0];
    slip.className = `story-slip ${papers[cv].classList[1]}`;
    slip.replaceChildren(line.firstElementChild.cloneNode(true));
    slip.style.fontSize = `${size * grown}px`;
    slip.style.width = `${Math.min(from.width * grown, home.width)}px`;
    slip.style.transform = 'none';
    const box = slip.getBoundingClientRect();
    const { width, height } = box;
    // It starts exactly on top of the words it copies, grows to the left over the edge of the page,
    // and shrinks to the width of the window.
    const here = slip.firstElementChild.getClientRects()[0];
    const small = 1 / grown;
    const fit = Math.min(1, to.width / width);
    const move = (x, y, scale) =>
      `translate(${x - home.left}px, ${y - home.top}px) scale(${scale})`;
    const start = move(
      there.left - (here.left - box.left) * small,
      there.top - (here.top - box.top) * small,
      small,
    );
    const left = Math.min(from.right - width + size, home.right - width);
    const large = move(Math.max(home.left, left), from.top + (from.height - height) / 2, 1);
    const end = move(
      to.left + (to.width - width * fit) / 2,
      to.top + (to.height - height * fit) / 2,
      fit,
    );
    return slip.animate(
      [
        { transform: start, opacity: 0 },
        { transform: start, opacity: 1, offset: 0.05, easing: 'cubic-bezier(.3,0,.15,1)' },
        { transform: large, opacity: 1, offset: 0.27, easing: 'linear' },
        { transform: large, opacity: 1, offset: 0.6, easing: 'cubic-bezier(.6,.02,.3,1)' },
        { transform: end, opacity: 1, offset: 0.88, easing: 'ease-out' },
        { transform: end, opacity: 0 },
      ],
      { duration: FLIGHT },
    );
  };
  const answer = (turn) => {
    if (turn !== turns[current] || story.dataset.phase === 'say') return;
    story.dataset.phase = 'say';
    waits.push(later(() => does('Listening', ''), turn.writes));
  };
  /** What the window says it does, and what its bars show. */
  const does = (word, sound) => {
    status.textContent = word;
    pane.dataset.ov = sound;
  };
  const show = (index) => {
    waits.forEach((cancel) => cancel());
    flight?.cancel();
    const turn = turns[index];
    const late = turn.cv === turns[current].cv ? 0 : 380;
    current = index;
    elapsed = 0;
    for (const other of turns) {
      other.ask.classList.toggle('is-on', other === turn);
      other.say.classList.toggle('is-on', other === turn);
    }
    papers.forEach((paper, i) => paper.classList.toggle('is-on', i === turn.cv));
    who.forEach((one, i) => one.classList.toggle('is-on', i % papers.length === turn.cv));
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === turn.cv));
      tab.tabIndex = i === turn.cv ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', tabs[turn.cv].id);
    if (!wide.matches) requestAnimationFrame(place);
    paint();
    if (!motion.matches) {
      read(turn);
      story.dataset.phase = 'say';
      return;
    }
    read();
    does('Listening', 'hear');
    story.dataset.phase = 'ask';
    waits = [
      later(() => {
        read(turn);
        does('Writing', 'write');
        story.dataset.phase = 'find';
      }, MARK + late),
      later(() => {
        flight = carry(turn);
        // A busy computer may start the flight late: the answer waits for it.
        flight.ready.then(
          () => waits.push(later(() => answer(turn), SAY)),
          () => {}, // the next question was asked before it took off
        );
      }, LIFT + late),
      later(() => answer(turn), LIFT + late + LATEST),
    ];
  };
  const play = (on) => {
    playing = on;
    story.classList.toggle('is-held', !on);
    pause.setAttribute('aria-label', `${on ? 'Pause' : 'Play'} the examples`);
    // What the visitor asks for is read out; what moves on by itself is not.
    panel.setAttribute('aria-live', on ? 'off' : 'polite');
    paint();
  };
  /** A tab opens that person's first question, and their next one when it is open already. */
  const open = (cv) => {
    const own = turns.filter((turn) => turn.cv === cv);
    const next = own[(own.indexOf(turns[current]) + 1) % own.length];
    play(false);
    show(turns.indexOf(next));
  };

  tabs.forEach((tab, i) => tab.addEventListener('click', () => open(i)));
  list.addEventListener('keydown', (event) => {
    const { cv } = turns[current];
    const to = {
      ArrowRight: (cv + 1) % tabs.length,
      ArrowLeft: (cv + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    open(to);
    tabs[to].focus();
  });

  if (!('ResizeObserver' in window)) requestAnimationFrame(place);
  if ('ResizeObserver' in window) new ResizeObserver(place).observe(story);
  if (!motion.matches) {
    play(false);
    show(0);
  } else {
    let over = false;
    story.dataset.phase = 'wait';
    read();
    play(true);
    pause.hidden = false;
    pause.addEventListener('click', () => play(!playing));
    panel.addEventListener('pointerenter', () => (over = true));
    panel.addEventListener('pointerleave', () => (over = false));
    let interval;
    const tick = () => {
      const keys =
        story.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
      if (!playing || over || keys) return;
      elapsed += 100;
      if (elapsed < DWELL) paint();
      else show((current + 1) % turns.length);
    };
    watch(
      panel,
      (seen) => {
        clearInterval(interval);
        // The flying copy is a sibling of the panel, outside its animation subtree.
        if (!seen) {
          if (flight?.playState === 'running') flight.pause();
          return;
        }
        if (flight?.playState === 'paused') flight.play();
        if (story.dataset.phase === 'wait') show(current);
        interval = setInterval(tick, 100);
      },
      { threshold: 0.6 },
    );
  }
});

/* ---------- Works with your meeting app: the calls change, the ACED window stays ---------- */
// One call after another slides in behind the window. While the interviewer asks, the words come in
// as they are heard; then the line to say. Each app's hairline shows how far its call is. A visitor
// who picks an app keeps it until they press play.
const meetings = document.querySelector('[data-apps]');
prepare(meetings, () => {
  const STAY = 6600; // one call, with the time to read the answer; the films are a little longer
  const HEARD = 750; // the words of the question come in from here
  const ASKED = 2650; // to here
  const SAY = 3050; // and the answer starts here
  const rail = meetings.querySelector('[data-apps-rail]');
  const calls = [...rail.querySelectorAll('[data-call]')];
  const films = calls.map((call) => call.querySelector('video'));
  const asks = [...meetings.querySelectorAll('[data-apps-ask]')].map((line) => ({
    line,
    words: splitWords(line),
  }));
  const says = [...meetings.querySelectorAll('[data-apps-say]')];
  // Split the first answer on arrival, the other calls one per idle turn. A visitor picking
  // a different tab before its turn still gets the complete animation.
  const writes = [];
  const ready = (i) => (writes[i] ??= (splitAnswer(says[i]) * WORD + 0.2) * 1000);
  ready(0);
  for (let i = 1; i < says.length; i++) inSpareMoments(() => ready(i));
  const panel = meetings.querySelector('[data-apps-panel]');
  const status = meetings.querySelector('[data-apps-state]');
  const clocks = meetings.querySelectorAll('[data-apps-clock]');
  const pause = meetings.querySelector('[data-apps-pause]');
  const list = meetings.querySelector('[data-apps-tabs]');
  const tabs = [...list.querySelectorAll('[data-apps-tab]')];

  let at = 0;
  let elapsed = 0;
  let seconds = 12 * 60 + 48;
  let auto = motion.matches; // goes on to the next app by itself
  let still = !motion.matches; // nothing moves
  let seen = false;
  let frame = 0;
  let last = 0;

  /** The window and the hairlines at one moment of the current call. */
  const paint = () => {
    const { words } = asks[at];
    const heard = still ? 1 : (elapsed - HEARD) / (ASKED - HEARD);
    words.forEach((word, i) => word.classList.toggle('is-in', i < heard * words.length));
    const phase = still || elapsed >= SAY ? 'say' : elapsed >= ASKED ? 'write' : 'ask';
    if (meetings.dataset.phase !== phase) meetings.dataset.phase = phase;
    const writing = !still && elapsed >= ASKED && elapsed < SAY + writes[at];
    const doing = writing ? 'Writing' : 'Listening';
    if (status.textContent !== doing) status.textContent = doing;
    const sound = writing ? 'write' : phase === 'ask' ? 'hear' : '';
    if (panel.dataset.ov !== sound) panel.dataset.ov = sound;
    const part = still ? 1 : Math.min(1, elapsed / STAY);
    tabs.forEach((tab, i) => tab.style.setProperty('--p', i === at ? part.toFixed(3) : 0));
    const time = Math.floor(seconds);
    const shown = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
    if (clocks[0].textContent !== shown) for (const clock of clocks) clock.textContent = shown;
  };
  const load = (film) => {
    if (thrifty || !motion.matches || film.preload !== 'none') return;
    film.preload = 'auto';
    if (film.paused) film.load();
  };
  /** Starts or stops whatever should be moving now. */
  const run = () => {
    const on = seen && !still && !document.hidden && (auto || elapsed < STAY);
    films.forEach((film, i) => {
      if (on && i === at && !thrifty) film.play().catch(() => {});
      else film.pause();
    });
    cancelAnimationFrame(frame);
    if (!on) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  const tick = (now) => {
    // A tab that was away does not jump ahead.
    const passed = Math.min(80, now - last);
    last = now;
    elapsed += passed;
    seconds += passed / 1000;
    if (elapsed < STAY) {
      paint();
      frame = requestAnimationFrame(tick);
    } else if (auto) go((at + 1) % calls.length);
    else {
      paint();
      run();
    }
  };
  /** Slides the line of calls to another app, the short way round. */
  const go = (to) => {
    ready(to);
    const count = calls.length;
    const ahead = (to - at + count) % count;
    const step = ahead > count / 2 ? ahead - count : ahead;
    // Those out of sight first line up on the side they will come from.
    const behind = step < 0 ? count - 2 : 1;
    const places = calls.map((_, i) => ((i - at + behind + count) % count) - behind);
    rail.classList.remove('is-moving');
    calls.forEach((call, i) => call.style.setProperty('--at', places[i]));
    rail.getBoundingClientRect();
    rail.classList.toggle('is-moving', motion.matches);
    calls.forEach((call, i) => call.style.setProperty('--at', places[i] - step));

    at = to;
    elapsed = 0;
    films.forEach((film, i) => {
      if (i !== at) film.pause();
      // Back to the first picture where nobody sees it, and in time for the next round.
      if (film.readyState && (i === at || Math.abs(places[i] - step) > 1)) film.currentTime = 0;
    });
    load(films[at]);
    load(films[(at + 1) % count]);
    calls.forEach((call, i) => call.classList.toggle('is-on', i === at));
    asks.forEach(({ line }, i) => line.classList.toggle('is-on', i === at));
    says.forEach((say, i) => say.classList.toggle('is-on', i === at));
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === at));
      tab.tabIndex = i === at ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', tabs[at].id);
    paint();
    run();
  };
  const play = (on) => {
    auto = on;
    meetings.classList.toggle('is-held', !on);
    pause.setAttribute('aria-label', `${on ? 'Pause' : 'Play'} the calls`);
    // What the visitor picks is read out; what moves on by itself is not.
    panel.setAttribute('aria-live', on ? 'off' : 'polite');
  };
  const choose = (to) => {
    still = !motion.matches;
    play(false);
    go(to);
  };

  films.forEach((film) => film.addEventListener('playing', () => film.classList.add('is-rolling')));
  tabs.forEach((tab, i) => tab.addEventListener('click', () => choose(i)));
  calls.forEach((call, i) =>
    call.addEventListener('click', () => {
      if (i !== at) choose(i);
    }),
  );
  list.addEventListener('keydown', (event) => {
    const to = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    choose(to);
    tabs[to].focus();
  });
  pause.addEventListener('click', () => {
    play(!auto);
    still = !auto;
    // After an app that was picked has finished, play goes on to the next one.
    if (auto && elapsed >= STAY) go((at + 1) % calls.length);
    else {
      paint();
      run();
    }
  });
  const settle = () => {
    still = !motion.matches;
    pause.hidden = still;
    play(motion.matches);
    paint();
    run();
  };
  settle();
  motion.addEventListener('change', settle);
  watch(
    rail,
    (visible) => {
      seen = visible;
      run();
    },
    { threshold: 0.45 },
  );
  // The first film is fetched when the section comes near, the others as their turn comes.
  watch(
    rail,
    () => {
      load(films[0]);
    },
    { rootMargin: '700px 0px' },
    true,
  );
});

// The ridge and the mountains otherwise decode together during the jump to Pricing. Queue
// them after the calls above, without forcing a layout, and respect the browser's data saver.
if (pricing && !thrifty && 'requestIdleCallback' in window) {
  for (const image of pricing.querySelectorAll('.eve-land, .plan-view img')) {
    inSpareMoments(() => {
      if (image.complete) return;
      image.fetchPriority = 'low';
      image.loading = 'eager';
      image.decode().catch(() => {});
    });
  }
}

/* ---------- From download to your first answer: the app's setup, being used ---------- */
// On a wide screen the section is pinned and the page's own scrolling picks the step. Each step is a
// short scene: at every beat the window gets one more class (b1, b2 and so on), and the styles say
// what that brings. Elsewhere, and for visitors who prefer reduced motion, a step is picked by its name.
const setup = document.querySelector('[data-setup]');
prepare(setup, () => {
  const win = setup.querySelector('[data-setup-window]');
  const pane = win.firstElementChild;
  const hand = win.querySelector('[data-setup-hand]');
  const film = win.querySelector('[data-setup-film]');
  const answer = win.querySelector('[data-setup-answer]');
  const doing = win.querySelector('[data-setup-state]');
  const items = [...setup.querySelectorAll('.setup-list > li')];
  const typed = [...win.querySelectorAll('[data-setup-type]')].map((field) => ({
    field,
    text: field.textContent,
  }));
  const pinned = matchMedia(
    '(min-width: 1101px) and (min-height: 620px) and (prefers-reduced-motion: no-preference)',
  );
  splitWords(win.querySelector('[data-setup-heard]'));
  const written = splitAnswer(win.querySelector('[data-setup-say]')) * WORD * 1000 + 300;

  // Each beat: when it comes (ms), where the pointer goes then, and whether it presses what it is on.
  const SCENES = [
    // To Google and press it; the choice; on to Continue and press it.
    [[500, 'google'], [1150, '', true], [1450], [2250, 'choose'], [2950, '', true]],
    document.documentElement.classList.contains('on-mac')
      ? // Allow the sound, turn ACED on, start it again.
        [
          [450, 'allow'],
          [1050, '', true],
          [1700, 'flip'],
          [2400, '', true],
          [2900, 'restart'],
          [3600, '', true],
        ]
      : // Open Windows Sound, right-click the headphones and choose the one, then again for the other.
        [
          [450, 'open'],
          [1050, '', true],
          [1650, 'headphones'],
          [2350, '', true],
          [2800, 'device'],
          [3500, '', true],
          [3850, 'headphones'],
          [4500, '', true],
          [4900, 'calls'],
          [5650, '', true],
        ],
    // The resume is carried in and dropped; the role; the company; on to Continue and press it.
    [
      [120, 'file'],
      [1150, '', true],
      [1700, 'role'],
      [3250, 'company'],
      [4450, 'next'],
      [5100, '', true],
    ],
    // Ask it: the question is heard, ACED writes, and the answer stands.
    [[450, 'ask'], [1100, '', true], [2950], [3500], [3500 + written]],
  ];
  /** Where in a thing the pointer stops, from its left and top. In the middle, unless it is said here. */
  const SPOTS = {
    headphones: [0.36, 0.5],
    device: [0.52, 0.6],
    calls: [0.6, 0.6],
    file: [0.3, 0.36],
    role: [0.66, 0.6],
    company: [0.6, 0.6],
  };

  let step = 0;
  let waits = [];
  let under = null; // what the pointer is on
  // Move the highlight between rows with a single transform, even if they differ in height.
  const rows = new Map();
  const sizes = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) rows.set(target, borderBoxSize[0].blockSize);
  });
  for (const row of win.querySelectorAll('.aw-card > .aw-row')) sizes.observe(row);
  const highlight = (sheet, from) => {
    for (const card of win.querySelectorAll(sheet + ' .aw-card')) {
      const a = rows.get(card.children[from]);
      const b = rows.get(card.children[from + 1]);
      if (!a || !b) continue;
      card.animate(
        [{ transform: 'translateY(-' + a + 'px) scaleY(' + a / b + ')' }, { transform: 'none' }],
        { pseudoElement: '::before', duration: 500, easing: 'cubic-bezier(.22,1,.36,1)' },
      );
    }
  };
  const schedule = timeline(win);
  const later = (work, ms) => waits.push(schedule(work, ms));
  let rolling = false;
  /** The pointer goes to a thing in the window, wherever that lies on this screen. */
  const goTo = (name) => {
    under = win.querySelector(`[data-hand='${name}']`);
    const [x, y] = SPOTS[name] ?? [0.52, 0.6];
    const from = pane.getBoundingClientRect();
    const to = under.getBoundingClientRect();
    const pixel = from.width / pane.offsetWidth; // as large as one of the window's is drawn
    hand.style.translate = `${(to.left + to.width * x - from.left) / pixel}px ${(to.top + to.height * y - from.top) / pixel}px`;
  };
  const press = () => {
    const pressed = under;
    hand.classList.add('is-down');
    if (pressed.matches('.aw-btn, .aw-way')) pressed.classList.add('is-pressed');
    later(() => {
      hand.classList.remove('is-down');
      pressed.classList.remove('is-pressed');
    }, 170);
  };
  /** Types into a field at the pace of a person who knows the word. */
  const type = ({ field, text }) => {
    field.textContent = '';
    [...text].forEach((_, i) =>
      later(() => (field.textContent = text.slice(0, i + 1)), 420 + i * 40 + (i % 3) * 14),
    );
  };
  /** The film of the interviewer: he asks as the button is pressed, and then listens. */
  const ask = () => {
    if (thrifty || !film.offsetParent) return;
    film.currentTime = 0;
    film.play().then(
      () => film.classList.add('is-on'),
      () => {}, // the picture stays
    );
    rolling = true;
    later(() => {
      rolling = false;
      film.pause();
    }, 8000);
  };
  const says = (word, sound) => {
    doing.textContent = word;
    answer.dataset.ov = sound;
  };
  /** Shows one step, and plays its scene from the start where there may be motion. */
  const open = (index) => {
    const before =
      pinned.matches && index !== step
        ? items.map((item) => item.getBoundingClientRect().top)
        : null;
    step = index;
    rolling = false;
    waits.forEach((cancel) => cancel());
    waits = [];
    win.classList.remove(...[...win.classList].filter((name) => /^b\d+$/.test(name)));
    win.querySelectorAll('.is-pressed').forEach((one) => one.classList.remove('is-pressed'));
    hand.classList.remove('is-down', 'is-away');
    for (const { field, text } of typed) field.textContent = text;
    film.pause();
    film.classList.remove('is-on');
    says('Listening', '');
    win.classList.toggle('is-live', motion.matches);
    setup.dataset.step = index + 1;
    items.forEach((item, i) => {
      item.classList.toggle('is-on', i === index);
      const button = item.querySelector('button');
      if (i === index) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
      if (!pinned.matches) item.style.setProperty('--p', i === index ? 1 : 0);
    });
    if (!motion.matches) return;
    if (before) {
      const offsets = items.map((item, i) => before[i] - item.getBoundingClientRect().top);
      offsets.forEach((dy, i) => {
        if (dy)
          items[i].animate([{ transform: 'translateY(' + dy + 'px)' }, { transform: 'none' }], {
            duration: 550,
            easing: 'cubic-bezier(.32,.72,0,1)',
          });
      });
    }
    if (index === 2) {
      // The file comes from outside the window.
      hand.style.transition = 'none';
      hand.style.translate = '900px 640px';
      hand.getBoundingClientRect();
      hand.style.transition = '';
    }
    const scene = SCENES[index];
    scene.forEach(([ms, to, down], i) =>
      later(() => {
        win.classList.add(`b${i + 1}`);
        if (index === 1 && (i === 1 || i === 4)) highlight('.aw-sound', i === 1 ? 0 : 1);
        if (index === 2 && (i === 2 || i === 3)) highlight('.aw-job', i - 2);
        if (to) goTo(to);
        if (down) press();
        if (index === 2 && (to === 'role' || to === 'company')) type(typed[to === 'role' ? 0 : 1]);
        if (index !== 3) return;
        if (i === 1) {
          says('Listening', 'hear');
          ask();
        }
        if (i === 2) says('Writing', 'write');
        if (i === 4) says('Listening', '');
      }, ms),
    );
    // Then the pointer leaves what it has shown.
    later(() => hand.classList.add('is-away'), scene.at(index === 3 ? 2 : -1)[0] + 700);
  };

  // The step names are plain headings until there is a script to answer a click.
  let goal = null; // a step picked by name: the ones scrolled past on the way there are not shown
  items.forEach((item, i) => {
    const heading = item.querySelector('[data-setup-go]');
    const button = document.createElement('button');
    button.type = 'button';
    button.append(...heading.childNodes);
    heading.append(button);
    button.addEventListener('click', () => {
      open(i);
      if (!pinned.matches) return;
      const { top, height } = setup.getBoundingClientRect();
      goal = i;
      scrollTo({
        top: scrollY + top + ((height - innerHeight) * (i + 0.12)) / items.length,
        behavior: 'smooth',
      });
    });
  });

  let started = false;
  let frame = 0;
  const follow = () => {
    frame = 0;
    if (!pinned.matches) return;
    const { top, height } = setup.getBoundingClientRect();
    const part = Math.min(0.9999, Math.max(0, -top / (height - innerHeight))) * items.length;
    items.forEach((item, i) =>
      item.style.setProperty('--p', Math.min(1, Math.max(0, part - i)).toFixed(3)),
    );
    const now = Math.floor(part);
    if (now === goal) goal = null;
    if (started && goal === null && now !== step) open(now);
  };
  const scrolled = () => (frame ||= requestAnimationFrame(follow));
  addEventListener('wheel', () => (goal = null), { passive: true });

  if (pinned.matches) {
    setup.dataset.step = 1;
    items[0].classList.add('is-on');
    win.classList.add('is-live');
    hand.classList.add('is-away');
  } else open(items.length - 1);
  pinned.addEventListener('change', () => {
    started = started && pinned.matches;
    open(pinned.matches ? 0 : items.length - 1);
    scrolled();
  });
  watch(win, (seen) => {
    if (seen) addEventListener('scroll', scrolled, { passive: true });
    else removeEventListener('scroll', scrolled);
    win.classList.toggle('is-seen', seen);
    if (!seen) {
      film.pause();
      cancelAnimationFrame(frame);
      frame = 0;
    } else {
      if (rolling) film.play().catch(() => {});
      scrolled();
    }
  });
  watch(
    win,
    (seen) => {
      if (!seen || started || !pinned.matches) return;
      started = true;
      open(step);
      scrolled();
    },
    { threshold: 0.6 },
  );
});

/* ---------- On screen: four moments of a coding interview, and three questions in words ---------- */
// Two windows, one player. A question stands there, the keys go down, a light reads the screen, and the
// answer is written the way the app writes it. One moment follows the other until a visitor picks one;
// that one then plays and stays.
const SOLVE = 'Solve the problem on screen';
const QUESTION = { reads: true, opens: '', label: SOLVE, pace: 90, stays: 5000 };
// The moments: whether ACED reads the screen for it, which answer still stands when it begins ('' for a
// new question, which finds the window waiting), the answer it brings, what the window calls it until
// that is there, how fast its lines are written, and how long it is looked at.
// Where a picture goes with the answer, every line has a time of its own, and so has every step of the
// picture, with the total beside it. No line comes before what it speaks of, and all of it ends together.
const PAD_SCENES = {
  solve: { reads: true, opens: '', brings: 'code', label: SOLVE, pace: 90, stays: 4300 },
  explain: { brings: 'explain', label: 'Explain the code on screen', pace: 420, stays: 3400 },
  pseudo: { brings: 'pseudo', label: 'Pseudocode of the last solution', pace: 90, stays: 3400 },
  follow: { reads: true, opens: 'code', brings: 'follow', label: SOLVE, pace: 90, stays: 5000 },
  dice: {
    ...QUESTION,
    brings: 'dice',
    lines: [0, 420, 840, 2940, 3100],
    steps: [840, 1260, 1680, 2100, 2520, 2940],
    totals: [0, 1, 7, 22, 50, 95, 161],
  },
  // The two slowest belong together. Then five times over the bridge, each when the one before has
  // arrived: two minutes take 640, one takes 420, ten take 1150.
  torch: {
    ...QUESTION,
    brings: 'torch',
    lines: [0, 420, 840, 1900, 4110, 4910],
    steps: [840, 1260, 1900, 2320, 3470, 4110, 4750],
    totals: [0, 0, 0, 2, 3, 13, 15, 17],
  },
  // Two columns and one figure light up. When all is written, a pointer comes, goes down and up.
  pages: {
    ...QUESTION,
    brings: 'pages',
    lines: [0, 420, 840, 1680, 1860],
    steps: [840, 1260, 1680, 2530, 3170, 3330],
  },
};
// A tall screen shows both windows. Then the one in its middle plays, or the one that was used last.
const padsOnScreen = new Set();
let padInMiddle = null;
const takeTurns = () => {
  for (const run of padsOnScreen) run();
};

function playPad(pad) {
  const READING = 1150; // the light on its way down the screen
  const WORD = 185; // he says about five words in a second
  const stage = pad.querySelector('[data-pad-stage]');
  const sheet = pad.querySelector('[data-pad-window]');
  const film = pad.querySelector('[data-pad-film]');
  const clocks = pad.querySelectorAll('[data-pad-clock]');
  const pause = pad.querySelector('[data-pad-pause]');
  const list = pad.querySelector('[data-pad-tabs]');
  const tabs = [...list.querySelectorAll('[data-pad-tab]')];
  const caps = tabs.map((tab) => tab.querySelector('.keys'));
  const pane = pad.querySelector('[data-pad-aced]');
  const body = pad.querySelector('[data-pad-body]');
  const title = pad.querySelector('[data-pad-title]');
  const status = pad.querySelector('[data-pad-state]');
  const turns = pad.querySelector('[data-pad-turns]');
  const wait = pad.querySelector('.ov-wait').lastChild;
  const waiting = wait.data;
  const answers = Object.fromEntries(
    [...pad.querySelectorAll('[data-pad-answer]')].map((part) => [part.dataset.padAnswer, part]),
  );
  // Each with its own question and picture. The moments of the coding interview share theirs.
  const moments = tabs.map(({ dataset: { padTab: name } }) => {
    const parts = [...pad.querySelectorAll(`[data-pad-part="${name}"]`)];
    const all = (what) =>
      (parts.length ? parts : [sheet]).flatMap((part) => [...part.querySelectorAll(what)]);
    const ask = pad.querySelector(`[data-pad-ask="${name}"]`);
    return {
      name,
      ...PAD_SCENES[name],
      parts,
      ask,
      words: ask ? splitWords(ask) : [],
      called: all('.pad-title')[0].firstChild.data.trim(),
      marks: all('[data-pad-read]'),
      total: all('[data-pad-total]')[0],
      stages: all('[data-pad-step]'),
    };
  });

  let at = 0;
  let elapsed = 0;
  let seconds = clocks[0].textContent.split(':').reduce((minutes, rest) => minutes * 60 + +rest, 0);
  let auto = motion.matches; // goes on to the next moment by itself
  let still = !motion.matches; // nothing moves
  let seen = false;
  let frame = 0;
  let last = 0;
  let phase = '';
  let sent = false; // what was read is on its way to the window
  let given = []; // the answers so far, in the order they came

  /** When everything happens in one moment, in milliseconds from its start. */
  const plan = (i) => {
    const { reads, brings, pace, stays, words, lines, steps, stages } = moments[i];
    // A question that nobody says stands there for as long as one of six words.
    const asked = 350 + (words.length || 6) * WORD;
    const keys = asked + 380;
    const read = keys + 320;
    const write = reads ? read + READING : keys + 420;
    // From here on every line has its time, and the frame round the code that of its first line.
    let count = 0;
    const cues = [...answers[brings].querySelectorAll('.pad-line, .ov-src')].map((node) => {
      const line = node.matches('.ov-src') ? count : count++;
      return { node, time: lines?.[line] ?? line * pace };
    });
    const done = write + Math.max(cues.at(-1).time + pace + 250, (steps?.at(-1) ?? 0) + 420);
    for (const node of [...stages, ...answers[brings].querySelectorAll('[data-pad-step]')])
      cues.push({ node, time: steps[node.dataset.padStep - 1] });
    return { asked, keys, read, write, cues, done, end: done + stays };
  };
  let times = plan(0);

  /** Which answer the window shows, and whether it is being written at this moment. */
  const show = (name, written = false) => {
    if (seen) body.scrollTop = 0;
    pad.toggleAttribute('data-waiting', !name);
    for (const [key, part] of Object.entries(answers)) {
      part.classList.toggle('is-on', key === name);
      part.classList.toggle('is-writing', key === name && written);
    }
  };
  /** More of the answer stands below: there the window fades out, as in the app. */
  const edge = () =>
    body.toggleAttribute('data-more', body.scrollHeight - body.clientHeight - body.scrollTop > 3);
  /** What was marked on the page goes over to ACED's window. */
  const send = () => {
    const to = stage.getBoundingClientRect();
    const goal = body.getBoundingClientRect();
    moments[at].marks
      .map((mark) => mark.getBoundingClientRect())
      .forEach((from, i) => {
        if (!from.width) return;
        const [x, y] = [from.left + from.width / 2 - to.left, from.top + from.height / 2 - to.top];
        const [a, b] = [goal.left + 36 - to.left, goal.top + 34 + i * 18 - to.top];
        const spark = document.createElement('i');
        spark.className = 'pad-spark';
        stage.append(spark);
        spark
          .animate(
            [
              { transform: `translate(${x}px, ${y}px) scale(0.3)`, opacity: 0 },
              { opacity: 1, offset: 0.2 },
              {
                transform: `translate(${(x + a) / 2}px, ${Math.min(y, b) - 34}px) scale(1)`,
                opacity: 1,
                offset: 0.55,
              },
              { transform: `translate(${a}px, ${b}px) scale(0.4)`, opacity: 0 },
            ],
            {
              duration: 640,
              delay: i * 80,
              easing: 'cubic-bezier(0.45, 0.05, 0.3, 1)',
              fill: 'both',
            },
          )
          .finished.catch(() => {})
          .then(() => spark.remove());
      });
  };

  // The follow-up to the code: one square is closed, in the picture and in the example under the
  // editor, and the way goes round it.
  const squares = pad.querySelectorAll('[data-pad-square]');
  const close = (how) => {
    pad.classList.toggle('is-blocked', how !== 'open');
    pad.classList.toggle('is-solved', how === 'solved');
    moments[at].total.textContent = { open: '10', closed: '?', solved: '11' }[how];
    for (const square of squares) square.textContent = how === 'open' ? '3' : '−1';
  };

  /** One step of the moment begins. */
  const enter = (next) => {
    const { name, reads, opens, brings, label, called } = moments[at];
    const fresh = opens === '';
    phase = next;
    pad.dataset.phase = next;
    if (next === 'ask') {
      sheet.classList.toggle('is-read', !fresh);
      if (squares.length) close('open');
      // The first question finds the window waiting. The others come while an answer still stands;
      // for the follow-up the solution has been turned back to.
      if (fresh) given = [];
      else if (!given.length) given = ['code'];
      if (fresh) show('');
      else if (opens || pad.hasAttribute('data-waiting')) show('code');
    }
    if (next === 'read' || (next === 'write' && reads)) sheet.classList.add('is-read');
    if (next === 'write') {
      if (name === 'follow') close('solved');
      given.push(brings);
      show(brings, !still);
    }
    // Until an answer has its name, the window says what it is at.
    if (next !== 'ask') title.textContent = next === 'write' && reads ? called : label;
    const place = given.findLastIndex((name) => answers[name].classList.contains('is-on')) + 1;
    turns.hidden = given.length < 2;
    turns.dataset.end = place === 1 ? 'first' : place === given.length ? 'last' : '';
    turns.children[1].textContent = `${place} of ${given.length}`;
  };
  const paint = () => {
    const { name, reads, opens, words, steps, totals, total } = moments[at];
    const said = !words.length ? 0 : still ? words.length : (elapsed - 350) / WORD;
    words.forEach((word, i) => word.classList.toggle('is-in', i < said));
    // He closes the square while he says so.
    if (
      name === 'follow' &&
      said > words.length * 0.45 &&
      phase === 'ask' &&
      !pad.classList.contains('is-blocked')
    )
      close('closed');
    // What he says shows in the window while it is said.
    const heard = opens === '' && phase !== 'write' && said > 0;
    const line = heard
      ? words
          .slice(0, Math.ceil(said))
          .map(({ textContent }) => textContent)
          .join(' ')
      : waiting;
    if (wait.data !== line) wait.data = line;
    const { keys, read, write, cues, done, end } = times;
    const next =
      still || elapsed >= write
        ? 'write'
        : elapsed < keys
          ? 'ask'
          : elapsed < read || !reads
            ? 'keys'
            : 'read';
    if (next !== phase) enter(next);

    const since = still ? Infinity : elapsed - write;
    for (const { node, time } of cues) node.classList.toggle('is-in', since >= time);
    if (steps) {
      const step = steps.filter((time) => since >= time).length;
      if (pad.dataset.step !== String(step)) {
        pad.dataset.step = step;
        if (total) total.textContent = totals[step];
      }
    }

    const writing = !still && next !== 'ask' && elapsed < done;
    const doing = writing ? 'Writing' : 'Listening';
    if (status.textContent !== doing) status.textContent = doing;
    const sound = writing ? 'write' : !still && next === 'ask' && said > 0 ? 'hear' : '';
    if (pane.dataset.ov !== sound) pane.dataset.ov = sound;
    caps.forEach((cap, i) =>
      cap.classList.toggle(
        'is-down',
        i === at && !still && elapsed >= keys && elapsed < keys + 260,
      ),
    );
    if (!sent && !still && reads && elapsed > write - 420) {
      sent = true;
      if (elapsed < write) send();
    }
    const part = still ? 1 : Math.min(1, elapsed / end);
    tabs.forEach((tab, i) => tab.style.setProperty('--p', i === at ? part.toFixed(3) : 0));
    const time = Math.floor(seconds);
    const shown = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
    if (clocks[0].textContent !== shown) for (const clock of clocks) clock.textContent = shown;
  };
  /** Starts or stops whatever should be moving now. */
  const run = () => {
    const [first] = padsOnScreen;
    const mine = run === (padsOnScreen.has(padInMiddle) ? padInMiddle : first);
    const on = seen && mine && !still && !document.hidden && (auto || elapsed < times.end);
    if (on && !thrifty && film.offsetParent) film.play().catch(() => {});
    else film.pause();
    pad.classList.toggle('is-moving', on);
    cancelAnimationFrame(frame);
    if (!on) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  };
  const tick = (now) => {
    // A tab that was away does not jump ahead.
    const passed = Math.min(80, now - last);
    last = now;
    elapsed += passed;
    seconds += passed / 1000;
    if (elapsed < times.end || (auto && elapsed - passed < times.end)) {
      paint();
      frame = requestAnimationFrame(tick);
    } else if (auto) go((at + 1) % moments.length);
    else {
      paint();
      run();
    }
  };
  /** Another moment, from the question on or from the keys on. */
  const go = (to, fromKeys = false) => {
    at = to;
    times = plan(at);
    elapsed = fromKeys ? times.keys : 0;
    phase = '';
    sent = false;
    pad.dataset.scene = moments[at].name;
    pad.dataset.step = '';
    moments.forEach(({ ask, parts }, i) => {
      for (const part of [ask, ...parts]) part?.classList.toggle('is-on', i === at);
    });
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === at));
      tab.tabIndex = i === at ? 0 : -1;
    });
    stage.setAttribute('aria-labelledby', tabs[at].id);
    enter('ask');
    paint();
    run();
  };
  const play = (on) => {
    auto = on;
    pad.classList.toggle('is-held', !on);
    pause.setAttribute('aria-label', on ? 'Pause' : 'Play');
  };
  /** Whoever uses this window looks at it, and not at the other one. */
  const use = () => {
    padInMiddle = run;
    takeTurns();
  };
  const choose = (to, fromKeys) => {
    still = !motion.matches;
    play(false);
    go(to, fromKeys);
    use();
  };

  /** Every line of code knows how far in it stands. */
  const indent = (part) => {
    for (const line of part.querySelectorAll('[data-in]'))
      line.style.setProperty('--in', line.dataset.in);
  };
  for (const answer of Object.values(answers)) indent(answer);
  body.addEventListener('scroll', edge, { passive: true });
  const sizes = new ResizeObserver(() => {
    if (seen) edge();
  });
  sizes.observe(body);
  for (const answer of Object.values(answers)) sizes.observe(answer);

  film.addEventListener('playing', () => film.classList.add('is-rolling'));
  tabs.forEach((tab, i) => tab.addEventListener('click', () => choose(i)));
  list.addEventListener('keydown', (event) => {
    const to = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    choose(to);
    tabs[to].focus();
  });
  pause.addEventListener('click', () => {
    play(!auto);
    still = !auto;
    // After a moment that was picked has finished, play goes on to the next one.
    if (auto && elapsed >= times.end) go((at + 1) % moments.length);
    else {
      paint();
      run();
    }
    use();
  });

  const field = pad.querySelector('[data-pad-lang]');
  if (field) {
    const language = field.querySelector('select');
    const starter = pad.querySelector('[data-pad-starter]');
    const file = pad.querySelector('[data-pad-file]');
    /** Writes the answers and the start of the editor in one language. */
    let book;
    const write = async (name) => {
      book ??= await import(pad.dataset.pad);
      answers.code.innerHTML = book.solution(name);
      answers.follow.innerHTML = book.solution(name, true);
      indent(answers.code);
      indent(answers.follow);
      const { file: called, lines } = book.starter(name);
      file.textContent = called;
      starter.innerHTML = lines;
      times = plan(at);
    };
    let written = language.value;
    language.addEventListener('change', async () => {
      const wanted = language.value;
      try {
        await write(wanted);
      } catch {
        // The other languages could not be loaded: the menu says what is really shown.
        language.value = written;
        return;
      }
      written = wanted;
      choose(moments[at].name === 'follow' ? at : 0, true);
    });
    field.hidden = false;
    // A language that the browser remembered from the last visit
    watch(
      stage,
      () => {
        if (language.value !== 'python') write(language.value).catch(() => {});
      },
      { rootMargin: '700px 0px' },
      true,
    );
  }

  const settle = () => {
    still = !motion.matches;
    pause.hidden = still;
    play(motion.matches);
    go(at);
  };
  settle();
  motion.addEventListener('change', settle);
  // The light reaches each marked place at its own time.
  const marks = new Set(moments.flatMap((moment) => moment.marks));
  const measure = () => {
    const { top, height } = sheet.getBoundingClientRect();
    const delays = [...marks].map((mark) =>
      Math.round(((mark.getBoundingClientRect().top - top) / height) * READING * 0.9 + 60),
    );
    [...marks].forEach((mark, i) => mark.style.setProperty('--after', delays[i] + 'ms'));
  };
  watch(
    stage,
    (visible) => {
      seen = visible;
      if (seen) {
        padsOnScreen.add(run);
        measure();
        edge();
      } else {
        padsOnScreen.delete(run);
        run();
      }
      takeTurns();
    },
    { threshold: 0.4 },
  );
  watch(
    stage,
    (there) => {
      if (!there) return;
      padInMiddle = run;
      takeTurns();
    },
    { rootMargin: '-50% 0px' },
  );
  watch(
    stage,
    () => {
      if (thrifty || !motion.matches || !film.offsetParent) return;
      film.preload = 'auto';
      if (film.paused) film.load();
    },
    { rootMargin: '700px 0px' },
    true,
  );
}
for (const pad of document.querySelectorAll('[data-pad]')) prepare(pad, () => playPad(pad));

/* ---------- Dim: the same laptop from your seat and from the next one ---------- */
// The pictures of the laptop are drawn from a few places between the two seats. In between, its lid and
// its base are each moved to where the camera would see them, so it turns without a jump. The screen in
// the picture is the page's own: it follows the same camera.
const dim = document.querySelector('[data-dim]');
prepare(dim, () => {
  const WIDE = 1240;
  const HIGH = 700;
  const VIEWS = 21; // 0 is your seat, the last one the next seat
  const SHEETS = 3; // with seven views each, one under the other
  const stage = dim.querySelector('[data-dim-stage]');
  const world = dim.querySelector('[data-dim-world]');
  const screen = dim.querySelector('[data-dim-screen]');
  const shade = dim.querySelector('[data-dim-shade]');
  const next = dim.querySelector('[data-dim-next]');
  const canvas = dim.querySelector('[data-dim-way]');
  const pen = canvas.getContext('2d');
  const film = dim.querySelector('[data-dim-film]');
  const clocks = dim.querySelectorAll('[data-dim-clock]');
  const row = dim.querySelector('[data-dim-row]');
  const toggle = dim.querySelector('[data-dim-switch]');
  const range = dim.querySelector('[data-dim-level]');
  const slot = range.closest('label');
  const seats = [...dim.querySelectorAll('[data-dim-seat]')];
  const pause = dim.querySelector('[data-dim-pause]');
  const caps = [...slot.querySelectorAll('kbd')];
  const keys = {
    dim: [...toggle.querySelectorAll('kbd')],
    fainter: [caps[0], caps[1], caps[2]],
    clearer: [caps[0], caps[1], caps[3]],
  };
  const small = matchMedia('(max-width: 760px)');

  /* The laptop, in centimetres, and the camera that drew it. */
  const tilt = (18 * Math.PI) / 180;
  const onLid = ([x, y, z]) => [
    x,
    1.3 + Math.cos(tilt) * y + Math.sin(tilt) * z,
    -0.12 - Math.sin(tilt) * y + Math.cos(tilt) * z,
  ];
  const SCREEN = [
    [-14.86, 20.3375, 0.19],
    [14.86, 20.3375, 0.19],
    [14.86, 1.7625, 0.19],
    [-14.86, 1.7625, 0.19],
  ].map(onLid);
  // The base in three rows from the hinge to its front edge, each with a left and a right half: pieces
  // flat enough to be moved as one. They meet between two rows of keys. The lid is a piece of its own.
  const ROWS = [-0.1, 5.945, 11.81, 21.6];
  const half = (row, side) =>
    [ROWS[row], ROWS[row + 1]].flatMap((z) => [0, side * 15.6].map((x) => [x, 1.22, z]));
  const middle = onLid([0, 11.05, 0]);
  /** Where the camera sees a spot, on its way from your seat (0) to the next one (1). */
  const camera = (t) => {
    const round = (52 * Math.PI * t) / 180;
    const up = ((18 - 3 * t) * Math.PI) / 180;
    const away = 60 + 20 * t;
    const right = [Math.cos(round), 0, -Math.sin(round)];
    const back = [Math.sin(round) * Math.cos(up), Math.sin(up), Math.cos(round) * Math.cos(up)];
    const top = [-Math.sin(round) * Math.sin(up), Math.cos(up), -Math.cos(round) * Math.sin(up)];
    const along = (spot, axis) =>
      spot.reduce((sum, value, i) => sum + (value - middle[i]) * axis[i], 0);
    return (spot) => {
      const far = away - along(spot, back);
      const lens = 13 / 60;
      return [
        WIDE / 2 + ((along(spot, right) / far + 0.095 * t) / lens) * (HIGH / 2),
        HIGH / 2 - ((along(spot, top) / far + 0.0346667 - 0.0126667 * t) / lens) * (HIGH / 2),
      ];
    };
  };
  const home = SCREEN.map(camera(0));

  /** The best shift, turn and stretch that brings four spots to four others. */
  const fit = (from, to) => {
    const mean = (spots, i) => spots.reduce((sum, spot) => sum + spot[i] / 4, 0);
    const [fx, fy, tx, ty] = [mean(from, 0), mean(from, 1), mean(to, 0), mean(to, 1)];
    let [xx, xy, yy, ax, ay, bx, by] = [0, 0, 0, 0, 0, 0, 0];
    from.forEach(([x, y], i) => {
      const [p, q, v, w] = [x - fx, y - fy, to[i][0] - tx, to[i][1] - ty];
      xx += p * p;
      xy += p * q;
      yy += q * q;
      ax += v * p;
      ay += v * q;
      bx += w * p;
      by += w * q;
    });
    const all = xx * yy - xy * xy;
    const a = (ax * yy - ay * xy) / all;
    const c = (ay * xx - ax * xy) / all;
    const b = (bx * yy - by * xy) / all;
    const d = (by * xx - bx * xy) / all;
    return [a, b, c, d, tx - a * fx - c * fy, ty - b * fx - d * fy];
  };
  let turn = 0; // where the camera is
  let glide = null; // where it is going
  const views = [];
  const draw = () => {
    const now = camera(turn);
    // Where each row begins: at the left edge of the picture, in the middle of the base, at the right.
    const lines = ROWS.slice(0, 3).map((z) => {
      const [[ax, ay], [bx, by], mid] = [-15.6, 15.6, 0].map((x) => now([x, 1.22, z]));
      const at = (x) => [x, ay + ((by - ay) / (bx - ax)) * (x - ax)];
      return [at(0), mid, at(WIDE)];
    });
    const [[ax, ay], [bx, by]] = [lines[2][1], now([0, 1.22, 21.6])];
    lines.push([
      [0, 4 * HIGH],
      [ax + (bx - ax) * 9, ay + (by - ay) * 9],
      [WIDE, 4 * HIGH],
    ]);
    const [left, , right] = lines[0];
    const pieces = [{ spots: SCREEN, edge: [[0, 0], [WIDE, 0], right, left] }];
    for (let row = 0; row < 3; row++)
      for (const side of [-1, 1]) {
        const [top, low] = [lines[row], lines[row + 1]];
        pieces.push({
          spots: half(row, side),
          edge: [top[1], top[side + 1], low[side + 1], low[1]],
        });
      }
    const place = turn * (VIEWS - 1);
    const first = Math.min(VIEWS - 2, Math.floor(place));
    pen.globalAlpha = 1;
    pen.drawImage(views[first + 1], 0, 0, WIDE, HIGH);
    // The view from farther away lies under both: only it reaches every edge of the picture.
    for (const [k, share] of [
      [first + 1, 1],
      [first, 1],
      [first + 1, place - first],
    ]) {
      if (share < 0.004) continue;
      const then = camera(k / (VIEWS - 1));
      for (const { spots, edge } of pieces) {
        pen.save();
        pen.beginPath();
        // Half a pixel wider all round, so that no seam shows between two pieces.
        const [mx, my] = [0, 1].map((i) => edge.reduce((sum, spot) => sum + spot[i] / 4, 0));
        for (const [x, y] of edge) pen.lineTo(x + Math.sign(x - mx) / 2, y + Math.sign(y - my) / 2);
        pen.clip();
        pen.globalAlpha = share;
        pen.transform(...fit(spots.map(then), spots.map(now)));
        pen.drawImage(views[k], 0, 0, WIDE, HIGH);
        pen.restore();
      }
    }
  };
  /** Shows the laptop, and lays the page's screen onto it. */
  const place = () => {
    const between = turn > 0 && turn < 1 && views.length === VIEWS;
    const scale = world.offsetWidth / WIDE;
    const [w, h] = [screen.offsetWidth, screen.offsetHeight];
    if (between) draw();
    canvas.style.opacity = between ? Math.min(1, Math.min(turn, 1 - turn) / 0.012) : 0;
    next.style.opacity = turn > 0.5 ? 1 : 0;
    shade.style.opacity = turn * 0.46;
    seats.forEach((seat, i) => seat.style.setProperty('--p', (i ? turn : 1 - turn).toFixed(3)));
    if (!turn) {
      screen.style.transform = '';
      return;
    }
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = SCREEN.map(camera(turn)).map(([x, y]) => [
      (x - home[0][0]) * scale,
      (y - home[0][1]) * scale,
    ]);
    const [ax, ay, bx, by] = [x1 - x2, y1 - y2, x3 - x2, y3 - y2];
    const [sx, sy] = [x0 - x1 + x2 - x3, y0 - y1 + y2 - y3];
    const all = ax * by - bx * ay;
    const g = (sx * by - bx * sy) / all;
    const k = (ax * sy - sx * ay) / all;
    const matrix = [
      [(x1 - x0 + g * x1) / w, (y1 - y0 + g * y1) / w, 0, g / w],
      [(x3 - x0 + k * x3) / h, (y3 - y0 + k * y3) / h, 0, k / h],
      [0, 0, 1, 0],
      [x0, y0, 0, 1],
    ];
    screen.style.transform = `matrix3d(${matrix.flat().join()})`;
  };

  /* What is on, and what the controls say about it */
  let on = false;
  let level = 5;
  let seat = 0;
  const say = () => {
    dim.classList.toggle('is-dim', on);
    dim.dataset.level = level;
    dim.dataset.seat = seat;
    toggle.setAttribute('aria-checked', String(on));
    toggle.style.setProperty('--p', on ? 1 : 0);
    range.value = level;
    range.setAttribute('aria-valuetext', `Level ${level} of 7`);
    slot.style.setProperty('--p', level / 7);
    seats.forEach((button, i) => button.setAttribute('aria-pressed', String(i === seat)));
  };
  const later = timeline(stage);
  let turning;
  const turnTo = (to) => {
    turning?.();
    stage.classList.remove('is-turning');
    seat = to;
    say();
    if (!motion.matches || small.matches || views.length < VIEWS) {
      glide = null;
      if (turn === to) return;
      const show = () => {
        turn = to;
        world.dataset.seat = to;
        place();
        stage.classList.remove('is-turning');
      };
      if (!motion.matches) return show();
      stage.classList.add('is-turning');
      turning = later(show, 260);
      return;
    }
    glide = { from: turn, to, start: 0, time: 520 + 980 * Math.abs(to - turn) };
    run();
  };
  /** The keys go down and up again, and the window answers. */
  const press = (name) => {
    for (const key of keys[name]) key.classList.add('is-down');
    later(() => {
      if (name === 'dim') on = !on;
      else level = Math.min(7, Math.max(1, level + (name === 'clearer' ? 1 : -1)));
      say();
    }, 90);
    later(() => {
      for (const key of keys[name]) key.classList.remove('is-down');
    }, 260);
  };

  /* The story: anyone beside you can read the window, then only you can. */
  const STORY = [
    [1500, () => turnTo(1)],
    [4100, () => press('dim')],
    [6300, () => press('fainter')],
    [6950, () => press('fainter')],
    [9000, () => turnTo(0)],
    [12200, () => press('clearer')],
    [12850, () => press('clearer')],
    [14700, () => press('dim')],
  ];
  const LENGTH = 15800;
  let elapsed = 0;
  let told = 0; // how many steps of it are done
  let auto = motion.matches;
  let still = !motion.matches;
  let seen = false;
  let frame = 0;
  let last = 0;
  let seconds = 12 * 60 + 41;
  const begin = () => {
    elapsed = 0;
    told = 0;
    on = false;
    level = 5;
    say();
    if (seat || turn) turnTo(0);
  };
  const tick = (now) => {
    const passed = Math.min(80, now - last);
    last = now;
    if (glide) {
      glide.start += passed;
      const part = Math.min(1, glide.start / glide.time);
      const eased = part < 0.5 ? 4 * part ** 3 : 1 - (2 - 2 * part) ** 3 / 2;
      turn = glide.from + (glide.to - glide.from) * eased;
      if (part === 1) {
        turn = glide.to;
        glide = null;
      }
      place();
    }
    if (!still) {
      seconds += passed / 1000;
      const time = Math.floor(seconds);
      const shown = `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
      if (clocks[0].textContent !== shown) for (const clock of clocks) clock.textContent = shown;
    }
    if (auto) {
      elapsed += passed;
      while (told < STORY.length && elapsed >= STORY[told][0]) STORY[told++][1]();
      if (elapsed >= LENGTH) begin();
    }
    if (glide || !still) frame = requestAnimationFrame(tick);
    else frame = 0;
  };
  /** Starts or stops whatever should be moving now. */
  const run = () => {
    const rolling = seen && !still && !document.hidden;
    if (rolling && !thrifty) film.play().catch(() => {});
    else film.pause();
    dim.classList.toggle('is-moving', rolling);
    if (!frame && seen && (glide || rolling)) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    } else if (frame && (!seen || (!glide && !rolling))) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
  const play = (goes) => {
    auto = goes;
    dim.classList.toggle('is-held', !goes);
    pause.setAttribute('aria-label', goes ? 'Pause' : 'Play');
  };
  /** The visitor takes over: the call goes on, the story waits. */
  const take = () => {
    play(false);
    still = !motion.matches;
    run();
  };

  film.addEventListener('playing', () => film.classList.add('is-rolling'));
  toggle.addEventListener('click', () => {
    take();
    on = !on;
    say();
  });
  range.addEventListener('input', () => {
    take();
    on = true;
    level = Number(range.value);
    say();
  });
  seats.forEach((button, i) =>
    button.addEventListener('click', () => {
      take();
      turnTo(i);
    }),
  );
  pause.addEventListener('click', () => {
    const goes = !auto;
    play(goes);
    still = !goes;
    if (goes) begin();
    run();
  });

  /* The laptop can be turned by hand. */
  let hand = null;
  stage.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    hand = { x: event.clientX, turn, moved: false };
  });
  stage.addEventListener('pointermove', (event) => {
    if (!hand) return;
    const moved = hand.x - event.clientX;
    if (!hand.moved) {
      if (Math.abs(moved) < 6) return;
      hand.moved = true;
      stage.setPointerCapture(event.pointerId);
      stage.classList.add('is-held');
      take();
    }
    hand.way = moved;
    if (!motion.matches || small.matches || views.length < VIEWS) return;
    glide = null;
    turn = Math.min(1, Math.max(0, hand.turn + moved / (stage.offsetWidth * 0.62)));
    place();
  });
  const drop = () => {
    if (hand?.moved) {
      stage.classList.remove('is-held');
      const free = motion.matches && !small.matches && views.length === VIEWS;
      if (!free) turnTo(hand.way > 30 ? 1 : hand.way < -30 ? 0 : seat);
      else turnTo(hand.way > 40 ? 1 : hand.way < -40 ? 0 : Math.round(turn));
    }
    hand = null;
  };
  stage.addEventListener('pointerup', drop);
  stage.addEventListener('pointercancel', drop);

  /** Waits until the page has a moment to spare, so that scrolling stays smooth. */
  const breathe = () =>
    new Promise((done) => {
      if (window.requestIdleCallback) requestIdleCallback(done, { timeout: 1200 });
      else setTimeout(done, 60);
    });
  /** The views between the seats, once the part is near. */
  const load = async () => {
    const kind = stage.querySelector('img').currentSrc.endsWith('.avif') ? 'avif' : 'webp';
    const each = VIEWS / SHEETS;
    const found = [];
    for (let i = 0; i < SHEETS; i++) {
      const sheet = new Image();
      sheet.src = `/media/laptop/way-${i + 1}.${kind}`;
      await sheet.decode();
      await breathe();
      // The sheet is read once for all its views, and only when the page has time for it.
      const whole = await createImageBitmap(sheet);
      await breathe();
      const high = whole.height / each;
      for (let k = 0; k < each; k++)
        found.push(await createImageBitmap(whole, 0, k * high, whole.width, high));
      whole.close();
    }
    views.push(...found);
  };
  const settle = () => {
    still = !motion.matches;
    pause.hidden = still;
    play(motion.matches);
    if (still) {
      on = true;
      level = 5;
      say();
      turnTo(0);
    } else begin();
    run();
  };
  row.hidden = false;
  settle();
  motion.addEventListener('change', settle);
  new ResizeObserver(place).observe(world);
  watch(
    stage,
    (visible) => {
      seen = visible;
      run();
    },
    { threshold: 0.4 },
  );
  watch(
    stage,
    () => {
      if (thrifty || !motion.matches) return;
      film.preload = 'auto';
      if (film.paused) film.load();
    },
    { rootMargin: '900px 0px' },
    true,
  );
  watch(
    stage,
    () => {
      if (!small.matches && motion.matches && !thrifty) load().catch(() => {});
    },
    {},
    true,
  );
});

/* ---------- ACED for Mac: four steps on the screen of a laptop ---------- */
// Each step is a short scene. At every beat the screen gets one more class (b1 to b4), and the styles
// say what that brings. With less motion a step is a still picture, and shows only when it is picked.
const mac = document.querySelector('[data-mac-part]');
prepare(mac, () => {
  const BEATS = [
    [400, 1250, 2150, 3000], // to the Apple menu, open it, the window, the line with the chip
    [400, 1300, 2150, 2550], // to the app, carry it, let go, it starts
    [400, 1300, 2000, 3500], // to the switch, turn it on, asked to reopen, done
    [350, 1100, 2450, 3050], // the call and the window, the question, it writes, the answer
  ];
  const STAY = [5600, 5000, 5800, 8200];
  const screen = mac.querySelector('[data-mac-screen]');
  const film = mac.querySelector('[data-mac-film]');
  const pause = mac.querySelector('[data-mac-pause]');
  const chips = [...mac.querySelectorAll('[data-mac-chip]')];
  const items = [...mac.querySelectorAll('.mac-steps > li')];
  const pane = mac.querySelector('[data-mac-window]');
  const status = mac.querySelector('[data-mac-state]');
  splitWords(mac.querySelector('[data-mac-ask]'));
  const written = splitAnswer(mac.querySelector('[data-mac-say]')) * WORD * 1000 + 200;

  let step = 0;
  let at = 0; // how far into the scene, in milliseconds
  let beat = 0;
  let held = false;
  let seen = false;
  let frame = 0;
  let before = 0;
  const paint = () => {
    const now = BEATS[step].filter((time) => at >= time).length;
    if (now !== beat) {
      beat = now;
      for (let i = 1; i <= 4; i += 1) screen.classList.toggle(`b${i}`, i <= beat);
    }
    items[step].style.setProperty('--p', Math.min(1, at / STAY[step]).toFixed(4));
    if (step !== 3) return;
    const writing = beat > 2 && at < BEATS[3][3] + written;
    const doing = writing ? 'Writing' : 'Listening';
    if (status.textContent !== doing) status.textContent = doing;
    const sound = writing ? 'write' : beat === 2 ? 'hear' : '';
    if (pane.dataset.ov !== sound) pane.dataset.ov = sound;
  };
  /** Her film plays while the call is on the screen. Until it can, there is the picture. */
  const roll = () => {
    if (thrifty || !motion.matches || step !== 3 || !seen || held) return film.pause();
    film.play().then(
      () => film.parentElement.classList.add('is-moving'),
      () => {},
    );
  };
  const open = (to, from = 0) => {
    step = to;
    at = from;
    beat = 0;
    screen.classList.remove('b1', 'b2', 'b3', 'b4');
    screen.classList.toggle('is-live', motion.matches);
    mac.dataset.step = to;
    items.forEach((item, i) => {
      item.toggleAttribute('data-on', i === to);
      item.style.setProperty('--p', motion.matches || i !== to ? 0 : 1);
      const button = item.querySelector('button');
      if (i === to) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    if (motion.matches) paint();
    roll();
  };
  const tick = (now) => {
    // A tab that slept does not jump ahead.
    at += Math.min(100, now - before);
    before = now;
    if (at >= STAY[step]) open((step + 1) % items.length);
    else paint();
    frame = requestAnimationFrame(tick);
  };
  const run = () => {
    const goes = seen && !held && motion.matches;
    if (goes && !frame) {
      before = performance.now();
      frame = requestAnimationFrame(tick);
    } else if (!goes && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    roll();
  };
  const hold = (on) => {
    held = on;
    mac.classList.toggle('is-held', on);
    pause.setAttribute('aria-label', on ? 'Play' : 'Pause');
    run();
  };
  /** A step that is picked while the scenes stand still shows how it ends. */
  const pick = (to, from = 0) => open(to, held ? STAY[to] - 1 : from);

  // The names of the steps are plain headings until there is a script to answer a click.
  items.forEach((item, i) => {
    const heading = item.querySelector('[data-mac-go]');
    const button = document.createElement('button');
    button.type = 'button';
    button.append(...heading.childNodes);
    heading.append(button);
    button.addEventListener('click', () => pick(i));
  });
  let picked = false;
  const chip = (which) => {
    mac.dataset.chip = which;
    for (const button of chips)
      button.setAttribute('aria-pressed', String(button.dataset.macChip === which));
  };
  for (const button of chips)
    button.addEventListener('click', () => {
      picked = true;
      chip(button.dataset.macChip);
      pick(0, BEATS[0][2]); // where this Mac says which chip it has
    });
  // A Mac with an Intel processor can say so; then its download is there at once.
  if (onMac)
    navigator.userAgentData?.getHighEntropyValues?.(['architecture']).then(
      ({ architecture }) => {
        if (!picked && architecture === 'x86') chip('intel');
      },
      () => {},
    );
  pause.addEventListener('click', () => hold(!held));

  const settle = () => {
    pause.hidden = !motion.matches;
    open(motion.matches ? 0 : 3);
    run();
  };
  settle();
  motion.addEventListener('change', settle);
  mac.classList.add('is-shown');
  watch(
    mac.querySelector('.mac-laptop'),
    (visible) => {
      seen = visible;
      run();
    },
    { threshold: 0.35 },
  );
});

// All sections are registered. Keep the scripted layout.
window.acedReady = true;
