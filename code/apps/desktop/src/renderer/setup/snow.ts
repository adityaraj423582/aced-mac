/** At most this many grains are in the air. */
const MOST = 4200;
/** Grains that hang in the sky, whatever the title does. */
const IN_THE_AIR = 560;
/** Grains a second that come loose from the letters, in an even wind. */
const LOOSE = 620;
/** The gust that uncovers the title at the start: how long it takes, and what it throws up. */
const GUST_AFTER = 0.55;
const GUST = 1.35;
const GUST_LOOSE = 2300;
/** The wind, in pixels a second, and how strongly the air turns in it. */
const WIND = 44;
const LIFT = -7;
const TURN = 5200;
/** The air is worked out on a grid of this size, and read between its points. */
const CELL = 36;
const NEAR_POINTER = 110;

const VERTEX = `#version 300 es
in vec4 grain;
uniform vec2 size;
uniform float ratio;
out float alpha;
out float radius;
void main() {
  radius = grain.z * ratio * 0.5;
  alpha = grain.w;
  gl_PointSize = 2.0 * radius + 2.0;
  gl_Position = vec4(grain.x / size.x * 2.0 - 1.0, 1.0 - grain.y / size.y * 2.0, 0.0, 1.0);
}`;
// Small grains are crisp; the few that are close to the eye are out of focus.
const FRAGMENT = `#version 300 es
precision mediump float;
in float alpha;
in float radius;
out vec4 color;
void main() {
  float away = length(gl_PointCoord - 0.5) * (2.0 * radius + 2.0);
  float crisp = clamp(radius + 0.5 - away, 0.0, 1.0);
  float soft = smoothstep(radius, 0.0, away);
  color = vec4(alpha * mix(crisp, soft, smoothstep(2.6, 4.6, radius)));
}`;

const between = (low: number, high: number) => low + Math.random() * (high - low);
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Smooth noise over a plane and time, from 0 to 1. */
function makeNoise() {
  const table = new Float32Array(4096).map(() => Math.random());
  const at = (x: number, y: number, z: number) =>
    table[((x * 73) ^ (y * 911) ^ (z * 3571)) & 4095]!;
  return (x: number, y: number, z: number) => {
    const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    const [u, v, w] = [ease(x - i), ease(y - j), ease(z - k)];
    const level = (n: number) => {
      const top = at(i, j, n) + (at(i + 1, j, n) - at(i, j, n)) * u;
      const low = at(i, j + 1, n) + (at(i + 1, j + 1, n) - at(i, j + 1, n)) * u;
      return top + (low - top) * v;
    };
    const first = level(k);
    return first + (level(k + 1) - first) * w;
  };
}

function link(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

/**
 * Fine snow in a morning wind. It lies on the letters of a title until a gust uncovers them, and
 * from then on it comes loose from their edges and drifts across the window. The air turns without
 * piling up anywhere (it is the curl of smooth noise), so the grains draw together into threads, as
 * blown snow does. Without a graphics card nothing falls, and the title simply stands there.
 */
export function createSnow(canvas: HTMLCanvasElement) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    depth: false,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  });
  const program = gl && link(gl);
  const noise = makeNoise();

  // One grain after the other: where it is, how it moves, how long it has been there and stays.
  const x = new Float32Array(MOST);
  const y = new Float32Array(MOST);
  const vx = new Float32Array(MOST);
  const vy = new Float32Array(MOST);
  const age = new Float32Array(MOST);
  const life = new Float32Array(MOST);
  const width = new Float32Array(MOST);
  const alpha = new Float32Array(MOST);
  const pull = new Float32Array(MOST);
  /** 1 for a grain from the letters, 0 for one that hangs in the sky. */
  const loose = new Uint8Array(MOST);
  const drawn = new Float32Array(MOST * 4);
  let count = 0;
  let hanging = 0;

  let snowing = false;
  let title: HTMLElement | null = null;
  /** The right and upper edges of its letters, as x, y, x, y. */
  let edges: number[] = [];
  /** Where it stood then, and when that was looked at last. */
  const traced = { left: 0, top: 0, text: '' };
  let looked = 0;
  let [W, H, ratio] = [0, 0, 1];
  let [columns, rows] = [0, 0];
  let flow = new Float32Array(0);
  let air = new Float32Array(0);
  let clock = 0;
  let owed = 0;
  let last = 0;
  let frame = 0;
  /** Seconds since the title came up covered in snow; null once it is uncovered. */
  let gust: number | null = null;
  const pointer = { x: -1e4, y: -1e4, vx: 0, vy: 0, at: -9 };

  if (gl && program) {
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, drawn.byteLength, gl.DYNAMIC_DRAW);
    const place = gl.getAttribLocation(program, 'grain');
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 4, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  function measure() {
    ratio = Math.min(devicePixelRatio, 2);
    [W, H] = [canvas.clientWidth, canvas.clientHeight];
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);
    [columns, rows] = [Math.ceil(W / CELL) + 3, Math.ceil(H / CELL) + 3];
    flow = new Float32Array(columns * rows);
    air = new Float32Array(columns * rows * 2);
    if (!gl || !program) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(gl.getUniformLocation(program, 'size'), W, H);
    gl.uniform1f(gl.getUniformLocation(program, 'ratio'), ratio);
  }
  /** Finds the edges of the letters, by setting them once more where nobody sees it. */
  function trace() {
    edges = [];
    if (!title || !W) return;
    const [from, box] = [canvas.getBoundingClientRect(), title.getBoundingClientRect()];
    [traced.left, traced.top, traced.text] = [box.left, box.top, title.textContent!];
    // A little room around the title, because a letter can reach out of its line.
    const [left, top] = [Math.floor(box.left) - 8, Math.floor(box.top) - 8];
    const sheet = document.createElement('canvas');
    const [wide, tall] = [Math.ceil(box.width) + 16, Math.ceil(box.height) + 16];
    [sheet.width, sheet.height] = [wide, tall];
    const pen = sheet.getContext('2d', { willReadFrequently: true })!;
    const { fontWeight, fontSize, fontFamily } = getComputedStyle(title);
    pen.font = `${fontWeight} ${fontSize} ${fontFamily}`;
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText('g');
    const texts = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let text = texts.nextNode(); text; text = texts.nextNode())
      for (let at = 0; at < text.textContent!.length; at += 1) {
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        const spot = range.getBoundingClientRect();
        const base = spot.top - top + (spot.height - up - down) / 2 + up;
        pen.fillText(text.textContent![at]!, spot.left - left, base);
      }
    const { data } = pen.getImageData(0, 0, wide, tall);
    const ink = (px: number, py: number) => data[(py * wide + px) * 4 + 3]! > 128;
    for (let py = 1; py < tall; py += 1)
      for (let px = 0; px < wide - 1; px += 1)
        if (ink(px, py) && (!ink(px + 1, py) || !ink(px, py - 1)))
          edges.push(px + left - from.left, py + top - from.top);
  }
  /** The title moves while a screen comes in, and in setup it says something else at every step. */
  function follow() {
    looked = clock;
    const box = title!.getBoundingClientRect();
    const moved = Math.abs(box.left - traced.left) + Math.abs(box.top - traced.top) > 0.5;
    if (moved || title!.textContent !== traced.text) trace();
  }

  /** The air a moment later: a slowly changing hill map, and the wind along its contour lines. */
  function blow() {
    const t = clock * 0.13;
    for (let j = 0, n = 0; j < rows; j += 1)
      for (let i = 0; i < columns; i += 1, n += 1)
        flow[n] = noise(i * 0.21, j * 0.21, t) + 0.42 * noise(i * 0.52 + 40, j * 0.52, t * 1.8 + 9);
    for (let j = 0, n = 0; j < rows; j += 1)
      for (let i = 0; i < columns; i += 1, n += 1) {
        const [left, right] = [i ? n - 1 : n, i < columns - 1 ? n + 1 : n];
        const [above, below] = [j ? n - columns : n, j < rows - 1 ? n + columns : n];
        air[2 * n] = ((flow[below]! - flow[above]!) * TURN) / (2 * CELL);
        air[2 * n + 1] = ((flow[left]! - flow[right]!) * TURN) / (2 * CELL);
      }
  }

  function put(n: number, kind: 'loose' | 'hanging', px: number, py: number) {
    const near = kind === 'hanging' && Math.random() < 0.05;
    const size = Math.random();
    [x[n], y[n], vx[n], vy[n], age[n]] = [px, py, 0, 0, 0];
    loose[n] = kind === 'loose' ? 1 : 0;
    if (kind === 'loose') {
      width[n] = 0.7 + 1.9 * size ** 5;
      alpha[n] = between(0.45, 1);
      life[n] = between(1.2, 6);
      pull[n] = between(0.5, 1.5);
    } else {
      width[n] = near ? between(4, 8) : 0.7 + 1.5 * size ** 3;
      alpha[n] = near ? between(0.12, 0.3) : between(0.3, 0.95);
      life[n] = between(5, 12);
      pull[n] = near ? between(1.4, 2) : between(0.3, 0.9);
    }
  }
  function hang(old = 0) {
    if (count >= MOST) return;
    put(count, 'hanging', between(-60, W), H * 0.6 * Math.random() ** 1.15);
    age[count] = old;
    count += 1;
    hanging += 1;
  }
  /** A grain comes loose. The wind takes them from one place now and from another then. */
  function shed(front: number | null) {
    if (count >= MOST || !edges.length) return;
    for (let tries = 0; tries < 6; tries += 1) {
      const at = 2 * Math.floor((Math.random() * edges.length) / 2);
      const [px, py] = [edges[at]!, edges[at + 1]!];
      const taken =
        front === null
          ? noise(px * 0.021, py * 0.03, clock * 0.4) > 0.5
          : Math.abs(px - front) < 20 + 26 * Math.random();
      if (!taken) continue;
      put(count, 'loose', px + between(-0.5, 1), py + between(-1, 0.5));
      if (front !== null) vx[count] = between(20, 90);
      count += 1;
      return;
    }
  }

  function step(dt: number) {
    clock += dt;
    if (title && clock - looked > 0.2) follow();
    blow();
    const gusty = 0.86 + 0.32 * Math.sin(clock * 0.47) * Math.sin(clock * 0.19 + 1.1);
    let front: number | null = null;
    if (gust !== null && title) {
      gust += dt;
      const part = Math.min(1, Math.max(0, (gust - GUST_AFTER) / GUST));
      const box = title.getBoundingClientRect();
      const reach = -60 + (box.width + 150) * (part * (0.55 + 0.45 * part));
      title.style.setProperty('--blown', `${reach}px`);
      if (part > 0) front = box.left - canvas.getBoundingClientRect().left + reach;
      if (part === 1) uncover();
    }
    owed += dt * (front === null ? (gust === null ? LOOSE * gusty : 0) : GUST_LOOSE);
    for (; owed > 1; owed -= 1) shed(front);
    while (hanging < IN_THE_AIR && count < MOST) hang();

    const settle = 1 - Math.exp(-dt * 3.2);
    const touched = clock - pointer.at < 1;
    for (let n = 0; n < count; n += 1) {
      age[n]! += dt;
      if (age[n]! > life[n]! || x[n]! > W + 20) {
        // The last one takes its place.
        if (!loose[n]) hanging -= 1;
        count -= 1;
        for (const list of [x, y, vx, vy, age, life, width, alpha, pull]) list[n] = list[count]!;
        loose[n] = loose[count]!;
        n -= 1;
        continue;
      }
      const gx = Math.min(columns - 2, Math.max(0, x[n]! / CELL + 1));
      const gy = Math.min(rows - 2, Math.max(0, y[n]! / CELL + 1));
      const [i, j] = [Math.floor(gx), Math.floor(gy)];
      const [u, v] = [gx - i, gy - j];
      const c = 2 * (j * columns + i);
      const d = c + 2 * columns;
      const mix = (o: number) =>
        (air[c + o]! * (1 - u) + air[c + 2 + o]! * u) * (1 - v) +
        (air[d + o]! * (1 - u) + air[d + 2 + o]! * u) * v;
      // A grain that just came loose is slow at first.
      const free = loose[n] ? 0.25 + 0.75 * Math.min(1, age[n]! / 0.8) : 1;
      let toX = (WIND * gusty + mix(0)) * pull[n]! * free;
      let toY = (LIFT + mix(1)) * pull[n]! * free;
      if (touched) {
        const [dx, dy] = [x[n]! - pointer.x, y[n]! - pointer.y];
        const away = Math.hypot(dx, dy) || 1;
        if (away < NEAR_POINTER) {
          const push = (1 - away / NEAR_POINTER) ** 2;
          toX += ((dx * 150 - dy * 70) / away + pointer.vx * 0.4) * push;
          toY += ((dy * 150 + dx * 70) / away + pointer.vy * 0.4) * push;
        }
      }
      vx[n]! += (toX - vx[n]!) * settle;
      vy[n]! += (toY - vy[n]!) * settle;
      x[n]! += vx[n]! * dt;
      y[n]! += vy[n]! * dt;
    }
    pointer.vx *= Math.exp(-dt * 4);
    pointer.vy *= Math.exp(-dt * 4);
  }
  function draw() {
    if (!gl) return;
    for (let n = 0; n < count; n += 1) {
      const rest = (life[n]! - age[n]!) / life[n]!;
      const come = Math.min(1, age[n]! / (loose[n] ? 0.12 : 1.4));
      // Over the snow on the ground a white grain is not seen: it goes before it gets there.
      const low = loose[n] ? 1 : Math.min(1, Math.max(0, (0.66 - y[n]! / H) / 0.2));
      drawn[4 * n] = x[n]!;
      drawn[4 * n + 1] = y[n]!;
      drawn[4 * n + 2] = width[n]!;
      drawn[4 * n + 3] = alpha[n]! * come * Math.min(1, rest * 1.8) * low;
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, drawn, 0, count * 4);
    gl.drawArrays(gl.POINTS, 0, count);
  }

  function uncover() {
    gust = null;
    title?.removeAttribute('data-covered');
    title?.style.removeProperty('--blown');
  }
  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    // Sixty times a second is enough, whatever the screen can do.
    if (now - last < 12) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(dt);
    draw();
  }

  addEventListener('pointermove', (event) => {
    if (!frame) return;
    const box = canvas.getBoundingClientRect();
    const [px, py] = [event.clientX - box.left, event.clientY - box.top];
    if (clock - pointer.at < 0.2) {
      pointer.vx = pointer.vx * 0.6 + (px - pointer.x) * 14;
      pointer.vy = pointer.vy * 0.6 + (py - pointer.y) * 14;
    }
    [pointer.x, pointer.y, pointer.at] = [px, py, clock];
  });
  new ResizeObserver(() => {
    if (!snowing) return;
    measure();
    trace();
    if (!frame) draw();
  }).observe(canvas);

  return {
    /**
     * Lets it snow, and come loose from the letters of this title. `covered`: the title comes up
     * white, and a gust frees it. Without a title it only falls: the app's own pages are there to
     * be read.
     */
    play(around: HTMLElement | null, covered = false) {
      if (!gl || !program) return;
      uncover();
      snowing = true;
      title = around;
      measure();
      if (!count) for (let n = 0; n < IN_THE_AIR; n += 1) hang(between(0, 6));
      trace();
      if (still.matches) {
        for (let n = 0; n < 240; n += 1) step(1 / 40);
        return draw();
      }
      if (around && covered) {
        gust = 0;
        around.setAttribute('data-covered', '');
        around.style.setProperty('--blown', '-60px');
      }
      cancelAnimationFrame(frame);
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      uncover();
      snowing = false;
      title = null;
      edges = [];
    },
  };
}
export type Snow = ReturnType<typeof createSnow>;
