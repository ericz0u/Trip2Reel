/* ---------- pacing: map video seconds <-> real time ---------- */
TR.pace = (() => {
  const U = TR.u;

  function legBBox(M, l) {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let i = l.i0; i <= l.i1; i++) { const x = M.X[i], y = M.Y[i]; if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; }
    return [a, c, b, d];
  }

  // groups: [{t, items:[photo]}] sorted by t
  function build(M, S, edits, groups) {
    const D = Math.max(5, +S.duration || 60);
    const g = S.pacing === 'time' ? 1 : +S.compress;
    const L = M.legs;
    const w = new Float64Array(L.length), f = new Float64Array(L.length);
    L.forEach((l, i) => {
      const e = edits[M.chapters[l.ch]?.key] || {};
      if (e.skip) return;
      const mult = e.pace ?? 1;
      if (S.pacing === 'distance') { w[i] = l.km * mult; return; }
      if (S.pacing === 'time') { w[i] = l.min * mult; return; }
      if (l.mode === 'flight') f[i] = S.flightSec * U.clamp(.75 + .3 * Math.log10(Math.max(l.km, 100) / 100), .75, 1.6) * Math.sqrt(mult);
      else if (l.mode === 'gap') f[i] = Math.min(1.2, S.flightSec * .4);
      else if (l.mode === 'stop') w[i] = S.linger * Math.min(l.min, 240) ** g * mult;
      else w[i] = Math.max(l.min, .5) ** g * mult;
    });
    const intro = +S.intro || 0, outro = +S.outro || 0;
    // photo holds
    const hold = gr => S.photoHold * Math.min(1 + .55 * (gr.items.length - 1), 4);
    const G = groups.filter(gr => gr.t >= M.t0 && gr.t <= M.t1 && !(edits[chapterAt(M, gr.t)?.key] || {}).skip);
    let F = intro + outro; for (const x of f) F += x; for (const gr of G) F += hold(gr);
    const k = F > .75 * D ? .75 * D / F : 1;
    let W = 0; for (const x of w) W += x;
    const R = D - F * k;
    if (W <= 0) { L.forEach((l, i) => { if (!f[i]) w[i] = 1; }); W = L.length || 1; }

    const spans = []; // {v0,v1,t0,t1,ease,leg,photo}
    let v = 0, gi = 0;
    const add = (dv, t0, t1, extra) => { spans.push({ v0: v, v1: v + dv, t0, t1, ...extra }); v += dv; };
    add(intro * k, M.t0, M.t0, { kind: 'intro' });
    const chV = M.chapters.map(() => [Infinity, -Infinity]);
    const events = [];
    L.forEach((l, i) => {
      const dur = f[i] ? f[i] * k : R * w[i] / W;
      const isFl = l.mode === 'flight' || l.mode === 'gap';
      const bb = isFl ? legBBox(M, l) : null;
      const cv = chV[l.ch]; cv[0] = Math.min(cv[0], v);
      let tc = l.t0;
      const span = l.t1 - l.t0 || 1;
      const last = i === L.length - 1;
      while (gi < G.length && (G[gi].t < l.t1 || (last && G[gi].t <= l.t1))) {
        const gr = G[gi++];
        if (gr.t < tc) { /* before this leg (range edge) */ }
        const tp = Math.max(gr.t, tc);
        add(dur * (tp - tc) / span, tc, tp, { leg: i, ease: isFl, bb, ch: l.ch });
        const h = hold(gr) * k, v0 = v;
        add(h, tp, tp, { leg: i, photo: gr, ch: l.ch });
        const n = gr.items.length;
        events.push({ v0, v1: v, group: gr, items: gr.items.map((p, j) => ({ p, vs: v0 + h * j / n, ve: v0 + h * (j + 1) / n })) });
        tc = tp;
      }
      add(dur * (l.t1 - tc) / span, tc, l.t1, { leg: i, ease: isFl && tc === l.t0, bb, ch: l.ch });
      cv[1] = Math.max(cv[1], v);
    });
    add(outro * k, M.t1, M.t1, { kind: 'outro' });
    const total = v;
    // rescale to exactly D (floating error)
    const sc = D / (total || 1);
    for (const s of spans) { s.v0 *= sc; s.v1 *= sc; }
    for (const e of events) { e.v0 *= sc; e.v1 *= sc; e.items.forEach(it => { it.vs *= sc; it.ve *= sc; }); }
    const V0 = Float64Array.from(spans.map(s => s.v0));
    const chapters = M.chapters.map((c, i) => ({ c, v0: chV[i][0] * sc, v1: chV[i][1] * sc }));

    function spanAt(vv) { return spans[Math.max(0, U.upper(V0, vv) - 1)]; }
    function realTime(vv) {
      vv = U.clamp(vv, 0, D);
      let i = Math.max(0, U.upper(V0, vv) - 1);
      while (i > 0 && spans[i].v1 - spans[i].v0 <= 0 && vv <= spans[i].v0) i--;
      const s = spans[i]; const dv = s.v1 - s.v0;
      if (dv <= 0) return s.t1;
      let u = U.clamp((vv - s.v0) / dv, 0, 1);
      if (s.ease) u = U.easeInOut(u);
      return s.t0 + (s.t1 - s.t0) * u;
    }
    const T0 = Float64Array.from(spans.map(s => s.t0));
    function videoTime(t) { // inverse (approximate for eased spans)
      let i = Math.max(0, U.upper(T0, t) - 1);
      while (i < spans.length - 1 && spans[i].t1 < t) i++;
      const s = spans[i];
      if (s.t1 === s.t0) return s.v0;
      return s.v0 + (s.v1 - s.v0) * U.clamp((t - s.t0) / (s.t1 - s.t0), 0, 1);
    }
    return { D, spans, events, chapters, realTime, videoTime, spanAt, introEnd: intro * k * sc, outroStart: D - outro * k * sc };
  }

  function chapterAt(M, t) {
    for (const c of M.chapters) if (t >= c.t0 && t <= c.t1) return c;
    return null;
  }

  return { build, chapterAt, legBBox };
})();

/* ---------- camera path ---------- */
TR.camera = (() => {
  const U = TR.u, G = TR.geo;
  const CR = 30; // samples per video second

  function gauss(arr, sigmaSamples) {
    if (sigmaSamples < .5) return arr;
    const r = Math.ceil(sigmaSamples * 3), K = [];
    let ks = 0; for (let i = -r; i <= r; i++) { const k = Math.exp(-(i * i) / (2 * sigmaSamples * sigmaSamples)); K.push(k); ks += k; }
    const n = arr.length, out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = -r; j <= r; j++) { const idx = i + j < 0 ? 0 : i + j >= n ? n - 1 : i + j; s += arr[idx] * K[j + r]; }
      out[i] = s / ks;
    }
    return out;
  }

  // zones: [{x,y,rw (world radius), maxZoom}]
  function build(M, P, S, zones, aspect) {
    const pr = +S.labelScale || 1;
    const Wr = aspect >= 1 ? 1080 * aspect : 1080, Hr = aspect >= 1 ? 1080 : 1080 / aspect;
    const fit = (w, h, fill) => Math.log2(Math.min(Wr * fill / (Math.max(w, 1e-9) * 256 * pr), Hr * fill / (Math.max(h, 1e-9) * 256 * pr)));
    const N = Math.ceil(P.D * CR) + 1;
    const cx = new Float64Array(N), cy = new Float64Array(N), cz = new Float64Array(N), capped = new Uint8Array(N);
    const B = M.bbox, maxZ = +S.followZoom || 15;
    const wholeZ = U.clamp(fit(B[2] - B[0], B[3] - B[1], .82), 1, 15.5);
    const wcx = (B[0] + B[2]) / 2, wcy = (B[1] + B[3]) / 2;
    const pos = v => TR.model.posAt(M, P.realTime(v));
    const inZone = p => { for (const z of zones) { const dx = p.x - z.x, dy = p.y - z.y; if (dx * dx + dy * dy < z.rw * z.rw * 1.44) return z; } return null; };
    const style = S.style;

    for (let i = 0; i < N; i++) {
      const v = i / CR;
      let X, Y, Z;
      if (style === 'fixed' || v < P.introEnd || v > P.outroStart) { X = wcx; Y = wcy; Z = wholeZ; }
      else if (style === 'area') {
        const sp = P.spanAt(v);
        let bb = sp.bb;
        if (!bb) { const c = M.chapters[sp.ch]; bb = c ? c.bbox : B; }
        X = (bb[0] + bb[2]) / 2; Y = (bb[1] + bb[3]) / 2;
        Z = U.clamp(fit(bb[2] - bb[0], bb[3] - bb[1], .8), 1, Math.min(maxZ, 16));
      } else {
        const p = pos(v), Wn = +S.lookWindow || 1.2;
        let a = p.x, b = p.x, c = p.y, d = p.y;
        for (let dv = -Wn; dv <= Wn + 1e-9; dv += .1) { const q = pos(v + dv); if (q.x < a) a = q.x; if (q.x > b) b = q.x; if (q.y < c) c = q.y; if (q.y > d) d = q.y; }
        const sp = P.spanAt(v);
        if (sp.bb) { a = Math.min(a, sp.bb[0]); c = Math.min(c, sp.bb[1]); b = Math.max(b, sp.bb[2]); d = Math.max(d, sp.bb[3]); }
        X = (p.x + (a + b) / 2) / 2; Y = (p.y + (c + d) / 2) / 2;
        const hw = Math.max(X - a, b - X), hh = Math.max(Y - c, d - Y);
        Z = Math.min(maxZ, fit(hw * 2, hh * 2, .78));
      }
      // privacy: never zoom in on a protected area
      if (zones.length && style !== 'fixed') {
        const z = inZone(pos(v)) || inZone(pos(v - .6)) || inZone(pos(v + .6));
        if (z && Z > z.maxZoom) { Z = z.maxZoom; X = z.x; Y = z.y; capped[i] = 1; }
      }
      cx[i] = X; cy[i] = Y; cz[i] = Math.max(.5, Z);
    }
    const sm = style === 'follow' ? [.22, .75] : style === 'area' ? [.6, .6] : [0, 0];
    const SX = gauss(cx, sm[0] * CR), SY = gauss(cy, sm[0] * CR), SZ = gauss(cz, sm[1] * CR);
    // after smoothing, make sure zoom never exceeds a privacy cap where it mattered
    for (let i = 0; i < N; i++) if (capped[i] && SZ[i] > cz[i]) SZ[i] = cz[i];
    function at(v) {
      const f = U.clamp(v * CR, 0, N - 1), i = Math.floor(f), j = Math.min(N - 1, i + 1), u = f - i;
      return { x: SX[i] + (SX[j] - SX[i]) * u, y: SY[i] + (SY[j] - SY[i]) * u, z: SZ[i] + (SZ[j] - SZ[i]) * u };
    }
    return { at, pr, Wr, Hr };
  }
  return { build };
})();
