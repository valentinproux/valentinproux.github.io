(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.documentElement.classList.add('js');

  // ---------- ground colour follows the section on screen ----------
  const theme = $('meta[name=theme-color]');
  const grounds = { signal: '#ff5a36', petrol: '#0b3338', lilac: '#cbbeff', white: '#ffffff', yellow: '#ffd23e', pink: '#ffc4d9', night: '#17131f', sky: '#a9d8ff' };
  const areas = [['#contact', $('#contact')], ['#open-source', $('#open-source')], ['#projects', $('#projects')], ['#research', $('#research')], ['#work', $('#work')], ['#path', $('#path')]];
  const look = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    document.body.dataset.ground = e.target.dataset.ground; theme.content = grounds[e.target.dataset.ground];
    const here = areas.find(([, el]) => el === e.target || el.compareDocumentPosition(e.target) & Node.DOCUMENT_POSITION_FOLLOWING);
    $$('.dock a').forEach(a => { const on = here && a.getAttribute('href') === here[0]; on ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'); });
  }), { rootMargin: '-50% 0px -50% 0px' });
  $$('main>section[data-ground],footer[data-ground]').forEach(s => look.observe(s));

  // the menu steps aside while reading down, and comes back on the way up
  const dock = $('.dock'); let lastY = scrollY;
  addEventListener('scroll', () => {
    const y = scrollY, end = y + innerHeight > document.documentElement.scrollHeight - 200;
    if (Math.abs(y - lastY) < 6) return;
    dock.classList.toggle('away', y > lastY && y > innerHeight * .5 && !end); lastY = y;
  }, { passive: true });

  // ---------- before / after switches ----------
  $$('.viz').forEach(viz => {
    const stage = $('.stage', viz), buttons = $$('.seg button', viz);
    if (!buttons.length) return;
    let touched = false;
    const set = s => {
      viz.dataset.state = s; window.field?.setState(stage, s);
      buttons.forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.s === s)));
      $$('b[data-a]', viz).forEach(b => count(b, s ? b.dataset.b : b.dataset.a));
    };
    buttons.forEach(b => b.addEventListener('click', () => { touched = true; set(+b.dataset.s); }));
    set(0);
    if (stage.dataset.form === 'agents') return; // three views to choose from
    // show the first state, then the change, once
    const io = new IntersectionObserver(([e]) => { if (!e.isIntersecting) return; io.disconnect(); setTimeout(() => { if (!touched) set(1); }, 5500); }, { threshold: .6 });
    io.observe(stage);
  });
  function count(el, to) {
    const a = parseFloat(el.textContent), b = parseFloat(to), t0 = performance.now(), id = el._run = {};
    if (still || a === b) { el.textContent = to; return; }
    (function go(t) { if (el._run !== id) return; const u = Math.min(1, Math.max(0, (t - t0) / 900)), e = 1 - (1 - u) ** 3; el.textContent = u < 1 ? (a + (b - a) * e).toFixed(1) + '%' : to; if (u < 1) requestAnimationFrame(go); })(t0);
  }

  // ---------- luck simulator ----------
  // Independent noise strategies; statistics follow quantskeptic's docs/METHODS.md:
  // PSR = Phi((SR - SR*) sqrt(T-1) / sqrt(1 - skew SR + (kurt-1)/4 SR^2)), DSR = PSR at SR* = E[max of N].
  const erf = x => { const t = 1 / (1 + .3275911 * Math.abs(x)), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x); return x < 0 ? -y : y; };
  const Phi = z => .5 * (1 + erf(z / Math.SQRT2));
  const PhiInv = p => { let a = -9, b = 9; for (let i = 0; i < 60; i++) { const m = (a + b) / 2; Phi(m) < p ? a = m : b = m; } return (a + b) / 2; };
  const expectedMax = (n, varSR) => n < 2 ? 0 : Math.sqrt(varSR) * ((1 - .5772156649) * PhiInv(1 - 1 / n) + .5772156649 * PhiInv(1 - 1 / (n * Math.E)));
  const psr = (m, bench) => Phi((m.sr - bench) * Math.sqrt(m.n - 1) / Math.sqrt(1 - m.skew * m.sr + (m.kurt - 1) / 4 * m.sr * m.sr));
  const moments = (r, a, b) => {
    const n = b - a; let mean = 0, m2 = 0, m3 = 0, m4 = 0;
    for (let i = a; i < b; i++) mean += r[i]; mean /= n;
    for (let i = a; i < b; i++) { const d = r[i] - mean, q = d * d; m2 += q; m3 += q * d; m4 += q * q; }
    const v = m2 / n; return { n, sr: mean / Math.sqrt(m2 / (n - 1)), skew: m3 / n / v ** 1.5, kurt: m4 / n / v ** 2 };
  };
  window.luckStats = { psr, expectedMax, moments };
  const IS = 1000, OOS = 500, MAX = 1000, KEEP = 10; // one point drawn every 10 days
  const cv = $('#luck'), g = cv.getContext('2d'), slider = $('#tries');
  let market = null, drawn = 1, best = 0;
  function newMarket() {
    const curves = [], stats = [];
    for (let k = 0; k < MAX; k++) {
      const r = new Float32Array(IS + OOS), c = new Float32Array((IS + OOS) / KEEP + 1); let s = 0;
      for (let i = 0; i < r.length; i += 2) { const u = Math.sqrt(-2 * Math.log(1 - Math.random())), a = Math.random() * 6.283185307; r[i] = u * Math.cos(a); r[i + 1] = u * Math.sin(a); }
      for (let i = 0; i < r.length; i++) { s += r[i]; if ((i + 1) % KEEP === 0) c[(i + 1) / KEEP] = s; }
      curves.push(c); stats.push({ a: moments(r, 0, IS), b: moments(r, IS, IS + OOS).sr });
    }
    market = { curves, stats };
  }
  const nTries = () => Math.round(10 ** (slider.value / 100 * 3));
  const YEAR = Math.sqrt(252), pct = x => x > .995 ? '> 99%' : Math.round(x * 100) + '%', signed = x => (x < 0 ? '−' : '') + Math.abs(x).toFixed(2);
  function evaluate() {
    const n = nTries(); best = 0; let m = 0, v = 0;
    for (let k = 0; k < n; k++) { const s = market.stats[k].a.sr; if (s > market.stats[best].a.sr) best = k; m += s; }
    m /= n; for (let k = 0; k < n; k++) v += (market.stats[k].a.sr - m) ** 2; v /= Math.max(1, n - 1);
    const b = market.stats[best];
    $('#triesOut').textContent = n.toLocaleString('en');
    slider.setAttribute('aria-valuetext', n + ' strategies');
    $('#srIn').textContent = signed(b.a.sr * YEAR); $('#srOut').textContent = signed(b.b * YEAR);
    $('#psr').textContent = pct(psr(b.a, 0)); $('#dsr').textContent = pct(psr(b.a, expectedMax(n, v)));
  }
  function paint() {
    const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
    const cs = getComputedStyle(cv), ink = '#1c1600', hot = '#c4183f', n = nTries(), P = (IS + OOS) / KEEP, upto = Math.max(1, Math.round(P * drawn));
    const x = i => i / P * w, span = Math.max(125, market.curves[best].reduce((a, v) => Math.max(a, Math.abs(v)), 0) * 1.12), y = v => h * .5 - v / span * h * .5, cut = x(IS / KEEP);
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(28,22,0,.09)'; g.fillRect(cut, 0, w - cut, h);
    g.strokeStyle = ink; g.lineWidth = 1; g.globalAlpha = Math.max(.07, Math.min(.5, 14 / n));
    g.beginPath();
    for (let k = 0; k < n; k++) { if (k === best) continue; const c = market.curves[k]; g.moveTo(0, y(0)); for (let i = 1; i <= upto; i++) g.lineTo(x(i), y(c[i])); if (k % 60 === 59) { g.stroke(); g.beginPath(); } }
    g.stroke(); g.globalAlpha = 1;
    const c = market.curves[best]; g.strokeStyle = hot; g.lineWidth = w < 600 ? 3.5 : 5; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(0, y(0)); for (let i = 1; i <= upto; i++) g.lineTo(x(i), y(c[i])); g.stroke();
    g.fillStyle = hot; g.beginPath(); g.arc(x(upto) - (upto === P ? 9 : 0), y(c[upto]), 9, 0, 7); g.fill();
    g.fillStyle = ink; g.font = `600 ${w < 600 ? 14 : 17}px ${cs.fontFamily}`; g.textBaseline = 'top';
    g.fillText('Backtest', 0, 4); g.fillText('Real trading', cut + 12, 4);
  }
  let anim = 0;
  function play() {
    cancelAnimationFrame(anim); evaluate();
    if (still) { drawn = 1; paint(); return; }
    const t0 = performance.now();
    (function go(t) { const u = Math.min(1, Math.max(0, (t - t0) / 2600)); drawn = u; paint(); if (u < 1) anim = requestAnimationFrame(go); })(t0);
  }
  slider.addEventListener('input', () => { if (!market) newMarket(); cancelAnimationFrame(anim); drawn = 1; evaluate(); anim = requestAnimationFrame(paint); });
  $('#reroll').addEventListener('click', () => { newMarket(); play(); });
  once(cv, () => { newMarket(); play(); }, .3);
  addEventListener('resize', () => { if (market && drawn === 1) paint(); });

  function once(el, fn, threshold) { const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); fn(); } }, { threshold }); io.observe(el); }

  // ---------- races, in real time ----------
  function race(root, draw, end) {
    let id = 0;
    const run = () => { const me = ++id, t0 = performance.now(); (function go(t) { if (me !== id) return; const s = Math.max(0, (t - t0) / 1000); draw(s); if (s < end) requestAnimationFrame(go); })(t0); };
    $('button', root).addEventListener('click', run); draw(0); once(root, run, .55);
    addEventListener('resize', () => draw(Infinity === end ? 0 : end));
  }
  const llm = $('#race-llm'), lanes = $$('.lane', llm), RATE = [635, 33];
  race(llm, s => lanes.forEach((lane, k) => {
    const n = Math.min(1000, Math.floor(s * RATE[k])), c = $('canvas', lane), w = c.clientWidth, h = c.clientHeight, d = Math.min(devicePixelRatio || 1, 2), q = c.getContext('2d');
    c.width = w * d; c.height = h * d; q.scale(d, d);
    const cols = Math.ceil(Math.sqrt(1000 * w / h)), rows = Math.ceil(1000 / cols), cw = w / cols, ch = h / rows;
    for (let i = 0; i < 1000; i++) { q.fillStyle = i < n ? (n === 1000 ? '#d5300a' : '#06223a') : 'rgba(6,34,58,.13)'; q.fillRect((i % cols) * cw, (i / cols | 0) * ch, cw - 1.5, ch - 1.5); }
    $('b', lane).textContent = n.toLocaleString('en');
  }), 1000 / 33 + .1);
  const rag = $('#race-rag'), bars = $$('.lane', rag), MS = [33, 5600];
  race(rag, s => bars.forEach((lane, k) => {
    const ms = Math.min(MS[k], s * 1000), u = $('u', lane);
    u.style.width = ms / MS[k] * 100 + '%'; lane.classList.toggle('done', ms === MS[k]);
    $('b', lane).textContent = ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' s';
  }), 5.7);

  // ---------- case-study sheets, one address each ----------
  const sheets = $$('dialog.sheet');
  const sync = () => {
    const id = decodeURIComponent(location.hash.slice(1)), want = sheets.find(d => d.id === id);
    sheets.forEach(d => { if (d !== want && d.open) d.close(); });
    if (want && !want.open) { want.showModal(); want.scrollTop = 0; }
  };
  sheets.forEach(d => {
    d.addEventListener('close', () => { if (location.hash === '#' + d.id) history.replaceState(null, '', location.pathname + location.search); });
    d.addEventListener('click', e => { if (e.target === d && e.clientX < d.getBoundingClientRect().left) d.close(); });
  });
  $$('a[href^="#"]').forEach(a => { const d = sheets.find(s => '#' + s.id === a.getAttribute('href')); if (d) a.addEventListener('click', e => { e.preventDefault(); history.pushState(null, '', '#' + d.id); sync(); }); });
  if (location.hash === '#experience') location.replace('#path'); // address used by the previous version
  addEventListener('hashchange', sync); addEventListener('popstate', sync); sync();
})();
