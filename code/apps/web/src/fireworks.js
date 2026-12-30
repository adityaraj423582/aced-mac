/* Fireworks for the night above the prices. The graphics card works out every spark from the moment
   its star burst, so nothing is moved or kept here: a burst is one draw call. */

const STARS = 340;
const TRAIL = 30;

// A star slows down in the air and falls. What it sheds on its way hangs there, cools and sinks.
const SPARK = `
attribute vec3 way;
attribute vec3 luck;
uniform vec2 size, at, from;
uniform float sharp, age, rocket, speed, drag, fall, life, tail, dot_, glitter, breeze;
uniform vec3 young, tone, dying;
varying vec3 light;
void main() {
  float shed = rocket > .5 ? luck.x * tail : (luck.z * luck.z + luck.y * .02) * tail;
  float own = life * (.74 + .26 * luck.x);
  float a = age - shed;
  vec2 p;
  float cool = clamp(shed / tail, 0., 1.);
  float power;
  if (rocket > .5) {
    float q = clamp(a / life, 0., 1.);
    p = mix(from, at, vec2(q, q * (2. - q)));
    p += vec2((luck.y - .5) * 16. * shed, 46. * shed * shed);
    power = pow(1. - cool, 2.4) * .62 * step(a, life) * (.45 + .55 * sin(age * 60. + luck.y * 80.));
  } else {
    float e = (1. - exp(-drag * a)) / drag;
    p = at + way.xy * speed * (.93 + .12 * luck.y) * e;
    p.y += fall * (a - e) / drag + fall * .32 * shed * shed;
    p.x += breeze * (a - e) + (luck.y - .5) * 7. * shed;
    float left = 1. - smoothstep(own * .5, own, age);
    power = pow(1. - cool, 1.5) * left * (luck.z < .02 ? 1.5 : .8);
    power *= mix(1., .25 + 1.1 * pow(.5 + .5 * sin(age * (17. + 26. * luck.y) + luck.x * 90. + luck.z * 40.), 2.), glitter * smoothstep(.12, .5, age / own));
  }
  power *= step(0., a) * step(age - shed, own);
  float t = age / own;
  light = mix(mix(young, tone, smoothstep(0., .16, t + cool * .4)), dying, smoothstep(.45, 1., t + cool * .3)) * power;
  gl_PointSize = dot_ * sharp * (1. + .3 * way.z) * (1. - .35 * cool) * (luck.z < .02 ? 1.35 : 1.);
  gl_Position = power > .004 ? vec4(p.x / size.x * 2. - 1., 1. - p.y / size.y * 2., 0., 1.) : vec4(2., 2., 0., 1.);
}`;
const DOT = `
precision mediump float;
varying vec3 light;
void main() {
  vec2 q = gl_PointCoord * 2. - 1.;
  float m = max(0., 1. - dot(q, q));
  vec3 c = light * m * (.5 + m);
  gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
}`;
// The flash of a burst, and the smoke that it lights and leaves behind
const PUFF = `
attribute vec2 corner;
uniform vec2 size, at;
uniform float reach;
varying vec2 v;
void main() {
  v = corner;
  vec2 p = at + corner * reach;
  gl_Position = vec4(p.x / size.x * 2. - 1., 1. - p.y / size.y * 2., 0., 1.);
}`;
const HAZE = `
precision mediump float;
varying vec2 v;
uniform vec3 tone;
uniform float flash, smoke, seed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.99, 78.23))) * 43758.5); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
}
void main() {
  float d = length(v);
  float edge = max(0., 1. - d);
  vec2 p = v * 2.1 + seed;
  float n = noise(p) * .55 + noise(p * 2.1 + 3.) * .3 + noise(p * 4.3 + 7.) * .15;
  float cloud = smoothstep(.35, 1., n + edge * .75 - .2) * edge;
  vec3 c = tone * (flash * (pow(edge, 5.) * 1.3 + pow(edge, 2.) * .3) + smoke * cloud);
  c += (hash(v * 91.7 + seed) - .5) / 255.;
  c = max(c, 0.);
  gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
}`;

const TONES = {
  gold: [
    [1, 0.93, 0.74],
    [1, 0.7, 0.27],
    [0.85, 0.36, 0.1],
  ],
  white: [
    [1, 1, 1],
    [0.86, 0.93, 1],
    [0.5, 0.66, 1],
  ],
  ice: [
    [0.95, 0.98, 1],
    [0.45, 0.69, 1],
    [0.22, 0.42, 0.95],
  ],
};
const SHELLS = {
  // A round shell: short trails, gone in two seconds
  round: { speed: 350, drag: 2.15, fall: 44, life: 2.1, tail: 0.42, dot_: 2.5, glitter: 0.12, stars: 260 }, // prettier-ignore
  small: { speed: 236, drag: 2.4, fall: 40, life: 1.6, tail: 0.32, dot_: 2.2, glitter: 0.3, stars: 150 }, // prettier-ignore
  // A willow: gold that hangs in the air for a long time
  willow: { speed: 330, drag: 1.72, fall: 52, life: 3.9, tail: 1.35, dot_: 2.1, glitter: 0.8, stars: 210 }, // prettier-ignore
};
const RISE = 1.15;

/** Evenly spread directions in a mixed order, so that any first part of them is a whole ball too. */
const ball = () => {
  const order = Array.from({ length: STARS }, (_, i) => i);
  let turn = 7;
  for (let i = STARS - 1; i > 0; i--) {
    turn = (turn * 16807) % 2147483647;
    const j = turn % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const data = new Float32Array(STARS * TRAIL * 6);
  order.forEach((k, star) => {
    const z = 1 - (2 * k + 1) / STARS;
    const r = Math.sqrt(1 - z * z);
    const angle = k * 2.39996 + Math.random() * 0.25;
    for (let j = 0; j < TRAIL; j++)
      data.set(
        [r * Math.cos(angle), r * Math.sin(angle), z, Math.random(), Math.random(), j / TRAIL],
        (star * TRAIL + j) * 6,
      );
    // All sparks of one star share its luck; only what they shed differs.
    const [one, two] = [Math.random(), Math.random()];
    for (let j = 0; j < TRAIL; j++) {
      const place = (star * TRAIL + j) * 6 + 3;
      data[place] = one;
      data[place + 1] = two;
    }
  });
  return data;
};

/**
 * Fireworks on a canvas. `lit(x, y, tone, power)` is called at every burst, for its light on the
 * snow. Gives nothing where the browser cannot draw them. `fit` has to come before anything else.
 */
export const fireworks = async (canvas, lit = () => {}) => {
  const gl = canvas.getContext('webgl', { antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const started = [
    [SPARK, DOT],
    [PUFF, HAZE],
  ].map(([vertex, fragment]) => {
    const made = gl.createProgram();
    for (const [kind, text] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(made, shader);
    }
    gl.linkProgram(made);
    return made;
  });
  // The graphics card gets ready on its own. Asking it for the result too early would hold everything up.
  const ready = gl.getExtension('KHR_parallel_shader_compile');
  while (
    ready &&
    !started.every((made) => gl.getProgramParameter(made, ready.COMPLETION_STATUS_KHR))
  )
    await new Promise((next) => setTimeout(next, 30));
  if (!started.every((made) => gl.getProgramParameter(made, gl.LINK_STATUS))) return null;
  const [sparks, haze] = started.map((made) => {
    const places = {};
    for (let i = gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      const { name } = gl.getActiveUniform(made, i);
      places[name] = gl.getUniformLocation(made, name);
    }
    return { made, places };
  });
  const buffer = (data) => {
    const made = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, made);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return made;
  };
  const stars = buffer(ball());
  const square = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const way = gl.getAttribLocation(sparks.made, 'way');
  const luck = gl.getAttribLocation(sparks.made, 'luck');
  const corner = gl.getAttribLocation(haze.made, 'corner');
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);

  const between = (low, high) => low + Math.random() * (high - low);
  let wide = 1;
  let high = 1;
  let sharp = 1;
  let clock = 0;
  let shells = [];
  let queue = [];
  const scale = () => Math.min(1.2, Math.max(0.56, wide / 1440));

  /** Sends one up: where it opens, as parts of the sky, and when, in seconds from now. */
  const send = (x, y, kind = 'round', tone = 'white', wait = 0, big = 1) =>
    queue.push({ x, y, kind, tone, big, starts: clock + wait, turn: between(0, 6.28) });

  const draw = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const live = shells.map((shell) => {
      const type = SHELLS[shell.kind];
      const k = scale() * shell.big;
      return { ...shell, type, k, age: clock - shell.starts - RISE, at: [shell.x * wide, shell.y * high] }; // prettier-ignore
    });

    gl.useProgram(haze.made);
    gl.bindBuffer(gl.ARRAY_BUFFER, square);
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(haze.places.size, wide, high);
    for (const { age, at, type, k, tone, turn } of live) {
      if (age < 0) continue;
      const reach = (type.speed / type.drag) * k;
      const flash = age < 0.05 ? age / 0.05 : Math.exp(-(age - 0.05) * 5.5);
      const smoke =
        0.2 * Math.min(1, age * 5) * Math.exp(-age * 0.95) + 0.05 * Math.exp(-age * 0.5);
      gl.uniform2f(haze.places.at, at[0] + age * 9, at[1] + age * 3);
      gl.uniform1f(haze.places.reach, reach * (1.5 + age * 0.12));
      gl.uniform3fv(haze.places.tone, TONES[tone][1]);
      gl.uniform1f(haze.places.flash, flash * 0.8);
      gl.uniform1f(haze.places.smoke, smoke);
      gl.uniform1f(haze.places.seed, turn);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.useProgram(sparks.made);
    gl.bindBuffer(gl.ARRAY_BUFFER, stars);
    gl.enableVertexAttribArray(way);
    gl.enableVertexAttribArray(luck);
    gl.vertexAttribPointer(way, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(luck, 3, gl.FLOAT, false, 24, 12);
    gl.uniform2f(sparks.places.size, wide, high);
    gl.uniform1f(sparks.places.sharp, sharp);
    for (const { age, at, type, k, tone, x } of live) {
      const rises = age < 0;
      if (age < -RISE) continue;
      const [young, main, dying] = TONES[tone];
      const set = (name, value) => gl.uniform1f(sparks.places[name], value);
      gl.uniform2f(sparks.places.at, at[0], at[1]);
      gl.uniform2f(sparks.places.from, at[0] + (0.5 - x) * 70, high * 0.94);
      gl.uniform3fv(sparks.places.young, rises ? TONES.gold[0] : young);
      gl.uniform3fv(sparks.places.tone, rises ? TONES.gold[1] : main);
      gl.uniform3fv(sparks.places.dying, rises ? TONES.gold[2] : dying);
      set('rocket', Number(rises));
      set('age', rises ? age + RISE : age);
      set('speed', type.speed * k);
      set('drag', type.drag);
      set('fall', type.fall * k);
      set('life', rises ? RISE : type.life);
      set('tail', rises ? 0.4 : type.tail);
      set('dot_', type.dot_ * Math.max(0.8, Math.sqrt(k)));
      set('glitter', type.glitter);
      set('breeze', 7);
      gl.drawArrays(gl.POINTS, 0, rises ? TRAIL * 9 : type.stars * TRAIL);
    }
  };

  const step = (passed) => {
    clock += passed;
    queue = queue.filter((shell) => {
      if (shell.starts > clock) return true;
      shells.push(shell);
      return false;
    });
    shells = shells.filter((shell) => {
      const age = clock - shell.starts - RISE;
      if (age >= 0 && !shell.open) {
        shell.open = true;
        lit(shell.x * wide, shell.y * high, shell.tone, SHELLS[shell.kind].speed / 330);
      }
      return age < SHELLS[shell.kind].life + 1.2;
    });
  };

  let moving = 0;
  let last = 0;
  let next = 0;
  let side = 1;
  const frame = (now) => {
    step(Math.min(0.05, (now - last) / 1000));
    last = now;
    // Once the first show is over: one or two at a time, on one side and then on the other
    if (!queue.length && clock > next) {
      side = -side;
      const x = 0.5 + side * between(0.12, 0.38);
      const pick = Math.random();
      if (pick < 0.3) send(x, between(0.3, 0.42), 'willow', 'gold', 0, between(0.85, 1));
      else if (pick < 0.7)
        send(x, between(0.24, 0.48), 'round', pick < 0.5 ? 'ice' : 'white', 0, between(0.75, 1)); // prettier-ignore
      else {
        send(x, between(0.24, 0.4), 'small', 'white');
        send(x + side * 0.07, between(0.36, 0.5), 'small', 'ice', 0.24);
        send(x - side * 0.06, between(0.4, 0.52), 'small', 'gold', 0.5);
      }
      next = clock + between(2.4, 4);
    }
    draw();
    moving = requestAnimationFrame(frame);
  };
  const stop = () => {
    cancelAnimationFrame(moving);
    moving = 0;
  };
  return {
    /** The size of the canvas on the page, and how many of its own points it has for each. */
    fit(width, height, density) {
      [wide, high, sharp] = [width, height, density];
      canvas.width = Math.round(wide * sharp);
      canvas.height = Math.round(high * sharp);
      draw();
    },
    send,
    /** The turn of the year: three together, answers from both sides, and gold over the whole valley. */
    show() {
      const plan = [
        [0.25, 0.34, 'round', 'ice', 0, 1.05],
        [0.74, 0.3, 'round', 'white', 0.08, 1.1],
        [0.5, 0.47, 'willow', 'gold', 0.18, 1.2],
        [0.13, 0.42, 'small', 'gold', 0.9],
        [0.87, 0.36, 'small', 'ice', 1.05],
        [0.36, 0.28, 'small', 'white', 1.3],
        [0.64, 0.3, 'small', 'gold', 1.5],
        [0.2, 0.26, 'round', 'white', 1.9],
        [0.8, 0.4, 'round', 'ice', 2.05],
        [0.33, 0.34, 'willow', 'gold', 2.9, 1.1],
        [0.67, 0.32, 'willow', 'gold', 3, 1.1],
        [0.5, 0.45, 'round', 'white', 3.35, 1.25],
      ];
      for (const each of plan) send(...each);
      next = clock + 7.5;
    },
    play() {
      if (moving) return;
      last = performance.now();
      moving = requestAnimationFrame(frame);
    },
    stop,
    /** One picture of the show, `at` seconds after it began. */
    still(at = 2.25) {
      stop();
      shells = [];
      queue = [];
      clock = 0;
      this.show();
      step(at);
      draw();
    },
  };
};

// In a worker the canvas comes with the first message, and what the show has to do with the others.
if (!globalThis.document) {
  let show;
  globalThis.onmessage = async ({ data: { canvas, does, how } }) => {
    if (does) return show[does](...how);
    show = await fireworks(canvas, (...light) => postMessage(light));
    postMessage(Boolean(show));
  };
}
