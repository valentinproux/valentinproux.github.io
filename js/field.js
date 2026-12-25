/* One swarm of particles for the whole page. Each .stage[data-form] describes a
   formation; the swarm flies to whichever stage is nearest the middle of the screen.
   Positions live on the CPU as damped springs, WebGL only draws the points. */
(() => {
  const canvas = document.getElementById('field');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return;

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const N = innerWidth < 700 ? 6500 : 15000;
  const STRIDE = 5; // x, y, size, heat, alpha
  const TAU = Math.PI * 2;

  // ---------- GL ----------
  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, `
    attribute vec2 p; attribute vec3 q; uniform vec2 view; uniform float dpr; varying vec2 v;
    void main(){ gl_Position = vec4(p / view * vec2(2.,-2.) + vec2(-1.,1.), 0., 1.); gl_PointSize = q.x * dpr; v = q.yz; }`));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, `
    precision mediump float; uniform vec3 ink, hot; varying vec2 v;
    void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .36, d) * v.y; gl_FragColor = vec4(mix(ink, hot, v.x) * a, a); }`));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  const U = n => gl.getUniformLocation(prog, n);
  const uView = U('view'), uDpr = U('dpr'), uInk = U('ink'), uHot = U('hot');
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const buf = new Float32Array(N * STRIDE);
  gl.bufferData(gl.ARRAY_BUFFER, buf.byteLength, gl.DYNAMIC_DRAW);
  [['p', 2, 0], ['q', 3, 8]].forEach(([n, size, off]) => {
    const l = gl.getAttribLocation(prog, n);
    gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, STRIDE * 4, off);
  });
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  let W, H, dpr;
  const resize = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uView, W, H); gl.uniform1f(uDpr, dpr);
    for (const s of stages) s.points = null;
  };

  // ---------- particles ----------
  const X = new Float32Array(N), Y = new Float32Array(N), VX = new Float32Array(N), VY = new Float32Array(N);
  const SZ = new Float32Array(N), HT = new Float32Array(N), AL = new Float32Array(N);
  const PH = new Float32Array(N);   // progress along a path, for flowing formations
  const FLAG = new Uint8Array(N);
  const R1 = new Float32Array(N), R2 = new Float32Array(N), R3 = new Float32Array(N), GX = new Float32Array(N), GY = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    R1[i] = Math.random(); R2[i] = Math.random(); R3[i] = Math.random(); PH[i] = Math.random();
    const r = Math.sqrt(R1[i]), a = R2[i] * TAU; GX[i] = r * Math.cos(a); GY[i] = r * Math.sin(a); // uniform in a disc
  }
  const shuffled = n => { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // out: x, y (in stage pixels), size, heat, alpha, and jump = teleport instead of flying
  const o = { x: 0, y: 0, s: 2, h: 0, a: 1, jump: false };
  const bez = (a, b, t) => a + (b - a) * t * t * (3 - 2 * t);

  const scatter = k => { const s = Math.sin(k * 127.1 + 3.7) * 43758.5453; return s - Math.floor(s); }; // fixed, irregular

  // ---------- formations ----------
  const forms = {
    // the letters of the stage's own heading, sampled where the browser laid them out
    text: {
      prepare(st) {
        const c = document.createElement('canvas'), w = c.width = Math.ceil(W), h = c.height = Math.ceil(st.h) + 200;
        const g = c.getContext('2d', { willReadFrequently: true });
        for (const el of st.el.querySelectorAll('span')) {
          const cs = getComputedStyle(el), r = el.getBoundingClientRect();
          g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          if ('letterSpacing' in g) g.letterSpacing = cs.letterSpacing;
          g.textBaseline = 'alphabetic';
          const m = g.measureText(el.textContent), up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent;
          g.fillText(el.textContent, r.left, r.top - st.y + 100 + r.height / 2 + (up - down) / 2);
        }
        const px = g.getImageData(0, 0, w, h).data, pts = [];
        for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (px[(y * w + x) * 4 + 3] > 128) pts.push(x - st.x, y - 100);
        const n = pts.length / 2, order = shuffled(n);
        st.size = Math.max(1.8, Math.sqrt(n * 4 / N) * 1.12);
        st.points = new Float32Array(N * 2);
        for (let i = 0; i < N; i++) { const k = order[i % n] * 2; st.points[i * 2] = pts[k] + R1[i] * 2; st.points[i * 2 + 1] = pts[k + 1] + R2[i] * 2; }
      },
      at(i, st, t) {
        const x = st.points[i * 2], y = st.points[i * 2 + 1];
        // a slow swell crosses the letters
        const w = Math.sin(x * .006 + y * .004 - t * 1.1);
        o.x = x + Math.sin(t * .9 + R3[i] * TAU) * 1.1; o.y = y + w * 3;
        o.s = st.size * (.75 + R3[i] * .5); o.h = w > .9 && R2[i] < .5 ? 1 : 0; o.a = 1;
      }
    },

    // three steps of a career, each drawn as what it was about
    path: {
      prepare(st) {
        const q = Math.min(st.w / 3 * .62, st.h * .86), li = [...document.querySelectorAll('.steps li')].map(e => e.getBoundingClientRect());
        const row = li[0].top === li[2].top, x = k => row ? li[k].left + li[k].width / 2 - st.x : st.w * [.14, .48, .84][k]; // above its own card
        st.points = [[x(0), st.h * .62, q * .74], [x(1), st.h * .53, q * .88], [x(2), st.h * .47, q]];
      },
      at(i, st, t, dt) {
        const p = st.points, r3 = R3[i];
        if (r3 < .2) { // the thread between the steps
          let u = PH[i] + dt * (.05 + R1[i] * .06); if (u >= 1) { u -= 1; o.jump = true; } PH[i] = u;
          const k = u < .5 ? 0 : 1, v = u * 2 - k, a = p[k], b = p[k + 1], x0 = a[0] + a[2] * .5, x1 = b[0] - b[2] * .5;
          o.x = x0 + (x1 - x0) * v; o.y = bez(a[1], b[1], v) + GY[i] * (3 + 7 * u); o.s = 2.2; o.h = k; o.a = .75 * Math.min(1, v * 8, (1 - v) * 8); return;
        }
        const k = r3 < .4 ? 0 : r3 < .68 ? 1 : 2, [cx, cy, q] = p[k]; o.a = 1; o.s = 2.4; o.h = 0;
        if (k === 0) { // models: a cloud of points and the line that explains it
          const x = R1[i] - .5;
          if (R2[i] < .3) { o.x = cx + x * q; o.y = cy - x * q * .7 + GY[i] * 3; o.h = 1; }
          else { const c = i % 60, rx = scatter(c) - .5, ry = (scatter(c + 99) - .5) * .5; o.x = cx + rx * q + GX[i] * 4; o.y = cy - (rx * .7 + ry) * q + GY[i] * 4; }
        } else if (k === 1) { // a platform: four layers, filled one after the other
          const l = i % 4, x = R1[i] - .5, y = R2[i] - .5, lift = Math.sin(t * 1.2 - l * .8) * 3;
          o.x = cx + (x + y * .45) * q * .95; o.y = cy + (1.5 - l) * q * .24 + y * q * .17 + lift; o.h = l === 3 ? 1 : 0;
        } else { // an agent and the tools around it
          const c = i % 9;
          if (c < 4) { o.x = cx + GX[i] * q * .2; o.y = cy + GY[i] * q * .2; o.h = 1; }
          else if (c < 7) { const n = (i / 9 | 0) % 6, a = n / 6 * TAU + t * .25; o.x = cx + Math.cos(a) * q * .42 + GX[i] * q * .075; o.y = cy + Math.sin(a) * q * .42 + GY[i] * q * .075; }
          else { const n = (i / 9 | 0) % 6, a = n / 6 * TAU + t * .25, u = .2 + ((R1[i] + t * .4) % 1) * .17; o.x = cx + Math.cos(a) * q * u + GX[i]; o.y = cy + Math.sin(a) * q * u + GY[i]; o.s = 1.8; }
        }
      }
    },

    // Three views of the EDF system: its architecture, the first multi-agent version, one question answered
    agents: {
      // the architecture is laid out in CSS; the particles draw its frames and wires
      wires: ['q gate', 'gate agent', 'agent docs', 'agent table', 'agent read', 'agent calc', 'agent mem', 'agent trace', 'docs critic', 'table critic', 'read critic', 'calc critic', 'critic ans'],
      tour: [['q', 'A question arrives, in French'], ['gate', 'A request to change data is refused here, before any model call'], ['agent', 'The agent plans and writes typed tool calls'], ['docs', 'Full-text and vector search, merged by rank fusion'], ['table', 'Five stages to choose one table among hundreds'], ['read', 'The data is read, never written'], ['calc', 'Code does the maths in a sandbox, not the model'], ['mem', 'Results stay outside the context, the agent keeps pointers'], ['critic', 'Each number is compared with the data, or masked'], ['ans', 'The answer leaves with its chart and sources'], ['trace', 'The whole turn is recorded, to be evaluated']],
      from: { gate: 'q gate', agent: 'gate agent', docs: 'agent docs', table: 'agent table', read: 'agent read', calc: 'agent calc', mem: 'agent mem', critic: 'calc critic', ans: 'critic ans', trace: 'agent trace' },
      layout(st) {
        const box = {};
        st.boxes = [...st.el.querySelectorAll('.node')].map((el, k) => { const w = el.offsetWidth, h = el.offsetHeight; return box[el.dataset.n] = { el, k, w, h, x: el.offsetLeft - w / 2, y: el.offsetTop - h / 2 }; });
        st.links = this.wires.map(id => {
          const [a, b] = id.split(' ').map(n => box[n]), ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
          const side = Math.abs(bx - ax) > (a.w + b.w) / 2; // side by side, or one above the other
          return { id, side, x0: side ? ax + Math.sign(bx - ax) * a.w / 2 : ax, y0: side ? ay : ay + Math.sign(by - ay) * a.h / 2, x1: side ? bx - Math.sign(bx - ax) * b.w / 2 : bx, y1: side ? by : by - Math.sign(by - ay) * b.h / 2 };
        });
      },
      nodes: [[.5, .5], [.2, .12], [.5, .05], [.8, .12], [.9, .5], [.8, .86], [.5, .94], [.2, .86]],
      names: ['the orchestrator', 'the documentation agent', 'the data agent', 'the analysis agent', 'the chart agent', 'a planner', 'a planner', 'a planner'],
      walk: [0, 7, 0, 1, 0, 2, 6, 2, 0, 3, 5, 3, 0, 4, 0, 2, 0, 3, 4, 0],
      steps: ['Find the right table among hundreds', 'Read it, compute, draw the chart', 'Answer, with the source of each number'],
      bars: Array.from({ length: 28 }, (_, k) => .42 + .2 * Math.sin(k * .9) + .14 * Math.sin(k * .31 + 1)),
      prepare(st) { st.points = []; this.layout(st); this.mean = this.bars.reduce((a, b) => a + b) / this.bars.length; st.el.style.setProperty('--avg', (.92 - this.mean * 1.02) * 100 + '%'); },
      tick(st, dt) {
        const mode = st.state, last = [this.tour.length, 20, 3][mode];
        st.head = (st.head || 0) + dt * [.5, 2.4, .36][mode];
        if (st.head > last + [.6, 2.2, .8][mode] || st.was !== mode) { st.head = 0; st.was = mode; }
        if (still) st.head = mode ? last - .5 : 2;
        const n = Math.min(last - 1, st.head | 0);
        if (n === st.n && mode === st.mode) return;
        st.n = n; st.mode = mode; st.el.dataset.step = mode === 2 ? n : '';
        st.live = this.tour[n]?.[0]; st.wire = this.from[st.live];
        st.boxes.forEach(b => b.el.classList.toggle('on', mode === 0 && b.el.dataset.n === st.live));
        document.getElementById('calls').textContent = n + 1;
        document.getElementById('callsay').textContent = mode === 0 ? this.tour[n][1] : mode === 2 ? this.steps[n] : n === 19 ? 'The answer, after 20 model calls' : `Model call to ${this.names[this.walk[n]]}`;
      },
      at(i, st, t) {
        const r3 = R3[i];
        if (st.state === 0) {
          if (r3 < .42) { // frames
            const b = st.boxes[i % st.boxes.length], on = b.el.dataset.n === st.live, g = on ? 5 : 2;
            let d = (R1[i] + t * .02) % 1 * 2 * (b.w + b.h), x, y;
            if (d < b.w) { x = d; y = 0; } else if ((d -= b.w) < b.h) { x = b.w; y = d; } else if ((d -= b.h) < b.w) { x = b.w - d; y = b.h; } else { x = 0; y = b.h - (d - b.w); }
            o.x = b.x + x + GX[i] * g; o.y = b.y + y + GY[i] * g; o.s = on ? 3 : 2; o.h = on ? 1 : 0; o.a = on ? 1 : .8; return;
          }
          const l = st.links[i % st.links.length], on = l.id === st.wire, u = (R1[i] + t * (on ? .55 : .1)) % 1, e = u * u * (3 - 2 * u);
          o.x = l.x0 + (l.x1 - l.x0) * (l.side ? u : e); o.y = l.y0 + (l.y1 - l.y0) * (l.side ? e : u);
          const g = on ? 4.5 : 1.6; o.x += GX[i] * g; o.y += GY[i] * g; o.s = on ? 3.2 : 1.9; o.h = on ? 1 : 0; o.a = on ? 1 : .5; o.jump = u < .03; return;
        }
        if (st.state === 2) {
          if (st.n < 1) { // hundreds of tables, one is right
            const cols = 26, rows = 13, k = r3 > .93 && st.head > .45 ? 175 : i % (cols * rows), cw = st.w / cols, ch = st.h * .9 / rows, hit = k === 175, big = hit && st.head > .45, z = Math.min(cw, ch) * (big ? 2.6 : .62);
            o.x = (k % cols + .5) * cw + (R1[i] - .5) * z; o.y = st.h * .05 + ((k / cols | 0) + .5) * ch + (R2[i] - .5) * z;
            o.s = big ? 3.6 : 2; o.h = big ? 1 : 0; o.a = big ? 1 : st.head > .45 ? .35 : .8; return;
          }
          const B = this.bars, k = i % B.length, base = st.h * .92, bw = st.w * .84 / B.length, done = st.n === 2;
          if (done && r3 < .16) { o.x = R1[i] * st.w * .84; o.y = base - this.mean * st.h * 1.02 + GY[i] * 3; o.s = 3.4; o.h = 1; o.a = 1; return; }
          const grow = Math.min(1, Math.max(0, (st.head - 1) * 2.2 - k * .03));
          o.x = (k + .14 + R1[i] * .72) * bw; o.y = base - R2[i] * B[k] * st.h * 1.02 * grow; o.s = 2.5; o.h = 0; o.a = done ? .55 : .95; return;
        }
        const m = Math.min(st.w, st.h), nodes = this.nodes, cur = st.n | 0, live = this.walk[cur];
        if (r3 < .6) { // agents
          const k = i % nodes.length, r = (k ? .052 : .085) * m, sw = t * (k === live ? 1.6 : .25) + k, c = Math.cos(sw), s = Math.sin(sw), beat = k === live ? 1.3 : 1;
          o.x = nodes[k][0] * st.w + (GX[i] * c - GY[i] * s) * r * beat; o.y = nodes[k][1] * st.h + (GX[i] * s + GY[i] * c) * r * beat;
          o.s = 2.4; o.h = k === live ? 1 : 0; o.a = k === live ? 1 : .8; return;
        }
        // the thread the question leaves behind it, and the question itself
        const question = r3 > .96, hop = question ? Math.max(0, cur - 1) : i % 19, a = nodes[this.walk[hop]], b = nodes[this.walk[hop + 1]];
        const u = question ? Math.min(1, (st.head - cur) * 1.6) : (R1[i] + t * .05) % 1, bow = (hop % 2 ? 1 : -1) * .05 * (1 + hop % 3) * Math.sin(u * Math.PI), dx = b[0] - a[0], dy = b[1] - a[1];
        const e = question ? 9 : 1; o.x = (a[0] + dx * u - dy * bow) * st.w + GX[i] * e; o.y = (a[1] + dy * u + dx * bow) * st.h + GY[i] * e;
        o.s = question ? 3.4 : 1.9; o.h = question || hop < cur ? 1 : 0; o.a = question ? 1 : hop < cur ? .9 : .25; o.jump = !question && u < .02;
      }
    },

    // one dot per source (30), per dbt model (150), per daily user (100).
    // Before: sources and people adrift. After: everything flows through the models.
    platform: {
      prepare(st) {
        const p = st.points = [], pad = 8, cols = st.w > st.h * .9 ? 6 : 5, rows = 30 / cols;
        for (let k = 0; k < 30; k++) p.push([pad, (k + .5) / 30 * st.h]);
        for (let k = 0; k < 150; k++) p.push([st.w * (.36 + (k % 10) / 9 * .28), ((k / 10 | 0) + .5) / 15 * st.h]);
        for (let k = 0; k < 100; k++) p.push([st.w - pad - (k % 5) * Math.min(20, st.w * .035), ((k / 5 | 0) + .5) / 20 * st.h]);
        st.loose = Array.from({ length: 30 }, (_, k) => [st.w * .7 * ((k % cols) + .5 + (scatter(k) - .5) * .5) / cols, st.h * ((k / cols | 0) + .5 + (scatter(k + 50) - .5) * .5) / rows, .55 + scatter(k + 90) * .6]);
      },
      at(i, st, t, dt) {
        const p = st.points;
        if (st.state === 0) {
          if (R3[i] < .14) { const k = 180 + i % 100, r = Math.min(6, st.w / 75); o.x = p[k][0] + GX[i] * r; o.y = p[k][1] + GY[i] * r; o.s = 2.6; o.h = 1; o.a = .9; return; }
          const k = i % 30, l = st.loose[k], r = Math.min(st.w, st.h) * .062 * l[2], a = t * (k % 2 ? .3 : -.3) + k, c = Math.cos(a), s = Math.sin(a), x = GX[i], y = GY[i];
          // each silo has its own shape: disc, square or ring
          const sq = k % 3 === 1, ring = k % 3 === 2, m = Math.hypot(x, y) || 1, f = ring ? (.75 + .25 * m) / m : 1, sx = sq ? R1[i] * 1.8 - .9 : x * f, sy = sq ? R2[i] * 1.8 - .9 : y * f;
          o.x = l[0] + (sx * c - sy * s) * r + Math.sin(t * .4 + k) * 9; o.y = l[1] + (sx * s + sy * c) * r + Math.cos(t * .33 + k * 2) * 9; o.s = 2.2; o.h = 0; o.a = .85; return;
        }
        if (R3[i] < .5) {
          const k = i % 280, r = k < 30 ? Math.min(8, st.h / 70) : k < 180 ? Math.min(8, st.w / 60) : Math.min(6, st.w / 75);
          o.x = p[k][0] + GX[i] * r; o.y = p[k][1] + GY[i] * r; o.s = 2.6; o.h = k >= 180 ? 1 : 0; o.a = 1;
        } else {
          let u = PH[i] + dt * (.07 + R1[i] * .07);
          if (u >= 1) { u -= 1; o.jump = true; }
          PH[i] = u;
          const a = p[i % 30], b = p[30 + (i * 7) % 150], c = p[180 + (i * 13) % 100];
          if (u < .5) { o.x = a[0] + (b[0] - a[0]) * u * 2; o.y = bez(a[1], b[1], u * 2); }
          else { o.x = b[0] + (c[0] - b[0]) * (u * 2 - 1); o.y = bez(b[1], c[1], u * 2 - 1); }
          o.y += GY[i] * 2; o.s = 2; o.h = u > .5 ? 1 : 0; o.a = .6;
        }
      }
    },

    // 89 strategies jump for the bar; none gets there
    trials: {
      peak: Array.from({ length: 89 }, (_, k) => k === 52 ? .43 : .03 + .32 * ((k * .618034) % 1) ** 2.2),
      prepare(st) { st.points = []; },
      at(i, st, t) {
        const y = v => st.h * (1 - v * .93) - 8;
        if (R3[i] < .14) { o.x = R1[i] * st.w; o.y = y(.95) + GY[i] * 3; o.s = 2.8; o.h = 0; o.a = 1; return; }
        const k = i % 89, best = k === 52, r = best ? 11 : Math.max(2.6, Math.min(8, st.w / 89 * .46)), jump = still ? 1 : Math.abs(Math.sin(t * (1.1 + (k * .37 % 1) * .7) + k));
        o.x = (k + .5) / 89 * st.w + GX[i] * r; o.y = y(this.peak[k] * jump) + GY[i] * r; o.s = 2.5; o.h = best ? 1 : 0; o.a = 1;
      }
    },

    // 2 x 500 questions; a question lights up once it is solved
    questions: {
      solved: [[125, 158], [346, 351]],
      rank: [shuffled(500), shuffled(500)],
      prepare(st) {
        const gap = st.w * .04, w = (st.w - gap) / 2, cols = Math.max(20, Math.min(50, Math.round(Math.sqrt(500 * w / st.h)))), rows = Math.ceil(500 / cols);
        st.points = { gap, w, cols, cw: w / cols, ch: st.h / rows };
      },
      at(i, st, t) {
        const g = st.points, side = i & 1, k = (i >> 1) % 500, on = this.rank[side][k] < this.solved[st.state][side];
        const r = Math.min(g.cw, g.ch) * (on ? .36 : .13), sw = on ? t * .5 + k : 0, c = Math.cos(sw), s = Math.sin(sw);
        o.x = side * (g.w + g.gap) + (k % g.cols + .5) * g.cw + (GX[i] * c - GY[i] * s) * r;
        o.y = ((k / g.cols | 0) + .5) * g.ch + (GX[i] * s + GY[i] * c) * r;
        o.s = on ? Math.max(2.4, r * .85) : 2; o.h = on ? 1 : 0; o.a = on ? 1 : .55;
      }
    },

    // payments cross the model; the share that bends upwards is the alert rate
    fraud: {
      rate: [.191, .023], gate: .44,
      prepare(st) { st.points = []; },
      tick(st, dt) { if (st.was !== st.state) { st.flash = st.was === undefined ? 0 : 1; st.was = st.state; } st.flash = Math.max(0, st.flash - dt * .7); },
      at(i, st, t, dt) {
        const mx = st.w * this.gate, my = st.h * .56;
        if (R3[i] < .16) { // the model
          const r = Math.min(st.w, st.h) * .13 * (1 + st.flash * 1.1), q = .72 + .28 * R1[i];
          const a = R2[i] * TAU; o.x = mx + Math.cos(a + t * .5) * r * q; o.y = my + Math.sin(a + t * .5) * r * q;
          o.s = 2.8; o.h = st.flash > .15 ? 1 : 0; o.a = 1; return; // the new model swings in
        }
        let u = PH[i]; const before = u;
        u += dt * (.13 + R1[i] * .09);
        if (before < this.gate && u >= this.gate) FLAG[i] = Math.random() < this.rate[st.state] ? 1 : 0;
        if (u >= 1) { u = 0; FLAG[i] = 0; o.jump = true; }
        PH[i] = u;
        const lane = my + (R2[i] - .5) * st.h * .62, squeeze = Math.min(1, Math.abs(u - this.gate) / .3);
        o.x = u * st.w; o.y = my + (lane - my) * (.12 + .88 * squeeze * squeeze * (3 - 2 * squeeze));
        const bad = FLAG[i] && u >= this.gate;
        if (bad) o.y = bez(my, st.h * (.12 + R2[i] * .14), Math.min(1, (u - this.gate) / .32));
        o.s = bad ? 4 : 2.3; o.h = bad ? 1 : 0; o.a = (bad ? 1 : .72) * Math.min(1, u * 12, (1 - u) * 12);
      }
    }
  };

  // ---------- stages ----------
  const stages = [...document.querySelectorAll('.stage[data-form]')].map(el => ({ el, form: forms[el.dataset.form], state: 0, points: null, x: 0, y: 0, w: 1, h: 1 }));
  let active = null;
  const measure = s => { const r = s.el.getBoundingClientRect(); if (Math.abs(r.width - s.w) > 1 || Math.abs(r.height - s.h) > 1) s.points = null; s.x = r.left; s.w = r.width; s.h = r.height; return r.top; };

  // ---------- pointer ----------
  const mouse = { x: -1e4, y: -1e4, blast: 0 };
  if (!still) {
    addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { mouse.x = e.clientX; mouse.y = e.clientY; } }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { mouse.x = -1e4; });
    document.querySelectorAll('.stage[data-form=text]').forEach(el => el.addEventListener('pointerdown', e => {
      for (let i = 0; i < N; i++) { const dx = X[i] - e.clientX, dy = Y[i] - e.clientY, d = Math.hypot(dx, dy) + 20, f = 2600 / d * (.4 + R1[i]); VX[i] += dx / d * f; VY[i] += dy / d * f; }
    }));
  }

  // ---------- loop ----------
  const rgb = v => { const m = v.match(/[\d.]+/g).map(Number); return v.startsWith('color(') ? m.slice(0, 3) : m.slice(0, 3).map(c => c / 255); };
  const probe = document.createElement('i'); probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--ink);background:var(--hot)'; document.body.append(probe);
  const probeStyle = getComputedStyle(probe);
  let prev = 0, clock = 0, idle = false;

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - prev) / 1000 || .016); prev = now; clock += dt;
    if (canvas.clientWidth !== W || canvas.clientHeight !== H) resize();

    // nearest stage to the middle of the screen takes the swarm
    let best = null, bestD = Infinity;
    for (const s of stages) { const r = s.el.getBoundingClientRect(), d = Math.max(0, r.top - innerHeight * .6, innerHeight * .4 - r.bottom); if (d < bestD) { bestD = d; best = s; } }
    const oldY = best.y, top = measure(best); best.y = top;
    if (best !== active) { active = best; }
    else { const shift = top - oldY; if (shift) for (let i = 0; i < N; i++) Y[i] += shift; } // ride along with the scroll

    // nothing on screen: skip the work, clear once
    if (bestD > innerHeight * .75) { if (!idle) { gl.clear(gl.COLOR_BUFFER_BIT); idle = true; } return; }
    idle = false;
    step(best, dt);
    gl.uniform3fv(uInk, rgb(probeStyle.color)); gl.uniform3fv(uHot, rgb(probeStyle.backgroundColor));
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf);
    gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.POINTS, 0, N);
  }

  function step(st, dt) {
    if (!st.points) st.form.prepare(st);
    if (st.form.tick) st.form.tick(st, still ? 0 : dt);
    const t = still ? 0 : clock, k = dt * 60, damp = Math.pow(.8, k), ease = 1 - Math.pow(.88, k), R = 110;
    for (let i = 0; i < N; i++) {
      o.jump = false;
      st.form.at(i, st, t, still ? 0 : dt);
      const tx = o.x + st.x, ty = o.y + st.y;
      if (o.jump || still) { X[i] = tx; Y[i] = ty; VX[i] = VY[i] = 0; if (o.jump) AL[i] = 0; }
      else {
        const pull = (.022 + R3[i] * .05) * k;
        VX[i] += (tx - X[i]) * pull; VY[i] += (ty - Y[i]) * pull;
        const dx = X[i] - mouse.x, dy = Y[i] - mouse.y, d2 = dx * dx + dy * dy;
        if (d2 < R * R) { const d = Math.sqrt(d2) + 1, f = (1 - d / R) * 5 * k; VX[i] += dx / d * f; VY[i] += dy / d * f; }
        VX[i] *= damp; VY[i] *= damp; X[i] += VX[i] * k; Y[i] += VY[i] * k;
      }
      const e = still ? 1 : ease;
      SZ[i] += (o.s - SZ[i]) * e; HT[i] += (o.h - HT[i]) * e; AL[i] += (o.a - AL[i]) * e;
      const b = i * STRIDE; buf[b] = X[i]; buf[b + 1] = Y[i]; buf[b + 2] = SZ[i]; buf[b + 3] = HT[i]; buf[b + 4] = AL[i];
    }
  }

  window.field = { setState(el, s) { const st = stages.find(x => x.el === el); if (st) st.state = s; } };

  const start = () => {
    resize();
    for (let i = 0; i < N; i++) { X[i] = Math.random() * W; Y[i] = Math.random() * H; SZ[i] = 2.4; VX[i] = (R1[i] - .5) * 30; VY[i] = (R2[i] - .5) * 30; }
    document.documentElement.classList.add('field-on');
    requestAnimationFrame(frame);
  };
  // the letters must be sampled in the real typeface, but never wait long for it
  Promise.race([document.fonts.load('900 100px Gabarito', 'Valentin Proux'), new Promise(r => setTimeout(r, 1800))]).then(start, start);
  document.fonts.addEventListener?.('loadingdone', () => stages.forEach(s => { s.points = null; }));
})();
