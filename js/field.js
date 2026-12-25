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

    // October: a question bounces between eight agents. November: three calls in a row.
    agents: {
      nodes: [[.5, .5], [.2, .12], [.5, .05], [.8, .12], [.9, .5], [.8, .86], [.5, .94], [.2, .86]],
      walk: [0, 7, 0, 1, 0, 2, 6, 2, 0, 3, 5, 3, 0, 4, 0, 2, 0, 3, 4, 0],
      line: [[.18, .5], [.5, .5], [.82, .5]],
      prepare(st) { st.points = []; },
      tick(st, dt) {
        const last = st.state ? 3 : 20;
        st.head = (st.head || 0) + dt * 2.4;
        if (st.head > last + 2.2 || st.was !== st.state) { st.head = 0; st.was = st.state; }
        if (st.out) st.out.textContent = Math.min(last, 1 + (st.head | 0));
      },
      at(i, st, t) {
        const m = Math.min(st.w, st.h), one = st.state === 1, nodes = one ? this.line : this.nodes;
        const cur = Math.min(st.head | 0, (one ? 3 : 20) - 1), live = one ? cur : this.walk[cur];
        if (R3[i] < .62) { // discs
          const k = i % nodes.length, r = (one ? .115 : k ? .052 : .085) * m, sw = t * (k === live ? 1.6 : .25) + k;
          const c = Math.cos(sw), s = Math.sin(sw), beat = k === live ? 1.14 : 1;
          o.x = nodes[k][0] * st.w + (GX[i] * c - GY[i] * s) * r * beat; o.y = nodes[k][1] * st.h + (GX[i] * s + GY[i] * c) * r * beat;
          o.s = one ? 2.8 : 2.4; o.h = k === live ? 1 : 0; o.a = k === live ? 1 : .8;
        } else { // threads
          const hops = one ? 2 : 19, k = i % hops, a = nodes[one ? k : this.walk[k]], b = nodes[one ? k + 1 : this.walk[k + 1]];
          const u = (R1[i] + t * .05) % 1, bow = one ? 0 : (k % 2 ? 1 : -1) * .05 * (1 + k % 3) * Math.sin(u * Math.PI);
          const dx = b[0] - a[0], dy = b[1] - a[1];
          o.x = (a[0] + dx * u - dy * bow) * st.w; o.y = (a[1] + dy * u + dx * bow) * st.h + (R2[i] - .5) * (one ? 10 : 2);
          o.s = 1.9; o.h = k < cur ? 1 : 0; o.a = k < cur ? .9 : .4; o.jump = u < .02;
        }
      }
    },

    // one dot per source (30), per dbt model (150), per daily user (100)
    platform: {
      prepare(st) {
        const p = st.points = [], pad = 8;
        for (let k = 0; k < 30; k++) p.push([pad, (k + .5) / 30 * st.h]);
        for (let k = 0; k < 150; k++) p.push([st.w * (.36 + (k % 10) / 9 * .28), ((k / 10 | 0) + .5) / 15 * st.h]);
        for (let k = 0; k < 100; k++) p.push([st.w - pad - (k % 5) * Math.min(20, st.w * .035), ((k / 5 | 0) + .5) / 20 * st.h]);
      },
      at(i, st, t, dt) {
        const p = st.points;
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
          o.y += GY[i] * 2; o.s = 1.8; o.h = u > .5 ? 1 : 0; o.a = .5;
        }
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
      at(i, st, t, dt) {
        const mx = st.w * this.gate, my = st.h * .56;
        if (R3[i] < .16) { // the model
          const r = Math.min(st.w, st.h) * .13, c = Math.cos(t * .7), s = Math.sin(t * .7), q = .72 + .28 * R1[i];
          const a = R2[i] * TAU; o.x = mx + Math.cos(a + t * .5) * r * q; o.y = my + Math.sin(a + t * .5) * r * q;
          o.s = 2.8; o.h = 0; o.a = 1; return;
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
  const calls = document.getElementById('calls');
  stages.forEach(s => { if (s.form === forms.agents) s.out = calls; });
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
