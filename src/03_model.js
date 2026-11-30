/* ---------- track model: points, legs, chapters ---------- */
TR.MODES = ['stop', 'walk', 'run', 'cycle', 'motorcycle', 'car', 'bus', 'train', 'subway', 'tram', 'ferry', 'flight', 'other', 'gap'];
TR.MODE_INFO = {
  stop: { label: 'Stopped', color: '#ffffff', icon: '📍' },
  walk: { label: 'Walking', color: '#34c77b', icon: '🚶' },
  run: { label: 'Running', color: '#20c4a4', icon: '🏃' },
  cycle: { label: 'Cycling', color: '#a3d930', icon: '🚲' },
  motorcycle: { label: 'Motorcycle', color: '#ff8a3d', icon: '🏍️' },
  car: { label: 'Driving', color: '#ffb020', icon: '🚗' },
  bus: { label: 'Bus', color: '#ff6fb0', icon: '🚌' },
  train: { label: 'Train', color: '#4f8cff', icon: '🚆' },
  subway: { label: 'Subway', color: '#8a7bff', icon: '🚇' },
  tram: { label: 'Tram', color: '#39c2e8', icon: '🚋' },
  ferry: { label: 'Ferry', color: '#22b8cf', icon: '⛴️' },
  flight: { label: 'Flying', color: '#ffffff', icon: '✈️' },
  other: { label: 'Moving', color: '#ff5a4e', icon: '•' },
  gap: { label: 'No data', color: '#c9ced8', icon: '•' },
};

TR.model = (() => {
  const G = TR.geo, U = TR.u;

  const keyOf = (t, lat, lon) => t + '|' + lat.toFixed(5) + ',' + lon.toFixed(5);
  const GROUND = 450; // km/h: nothing on the ground goes faster

  // fixes: {del:{key:1}, move:{key:[lat,lon]}, keep:{key:1}, mode:[{t0,t1,mode}]}
  function build(data, from = -Infinity, to = Infinity, fixes = {}) {
    const fDel = fixes.del || {}, fMove = fixes.move || {}, fKeep = fixes.keep || {}, fMode = fixes.mode || [];
    const segs = data.segs.filter(s => s.t1 > from && s.t0 < to);
    const raw = data.pts;
    const rawT = raw.map(p => p.t);
    const out = [];
    const push = (t, lat, lon, m) => {
      if (t < from || t > to) return;
      const key = keyOf(t, lat, lon);
      if (fDel[key]) return;
      const mv = fMove[key];
      out.push(mv ? { t, lat: mv[0], lon: mv[1], m, key, moved: true } : { t, lat, lon, m, key });
    };
    let cur = from === -Infinity ? -Infinity : from;

    const rawBetween = (a, b, mode) => { // raw points with a < t < b
      let i = U.upper(rawT, a);
      for (; i < raw.length && raw[i].t < b; i++) push(raw[i].t, raw[i].lat, raw[i].lon, mode);
    };

    for (const s of segs) {
      let t0 = Math.max(s.t0, from), t1 = Math.min(s.t1, to);
      if (t1 <= cur) continue;
      rawBetween(cur, t0, 'other');
      if (t0 < cur) t0 = cur;
      if (s.kind === 'visit') {
        push(t0, s.lat, s.lon, 'stop'); push(t1, s.lat, s.lon, 'stop');
      } else if (s.mode === 'flight') {
        const n = 64;
        for (let i = 0; i <= n; i++) { const [la, lo] = G.gc(s.a.lat, s.a.lon, s.b.lat, s.b.lon, i / n); push(t0 + (t1 - t0) * i / n, la, lo, 'flight'); }
      } else {
        push(t0, s.a.lat, s.a.lon, s.mode);
        if (s.path && s.path.length) {
          // waypoints without time: spread by distance
          if (s.path.some(p => p.t == null)) {
            let tot = 0; const d = [0];
            for (let i = 1; i < s.path.length; i++) { tot += G.dist(s.path[i - 1].lat, s.path[i - 1].lon, s.path[i].lat, s.path[i].lon); d.push(tot); }
            s.path.forEach((p, i) => push(t0 + (t1 - t0) * (tot ? d[i] / tot : i / s.path.length), p.lat, p.lon, s.mode));
          } else s.path.forEach(p => { if (p.t > t0 && p.t < t1) push(p.t, p.lat, p.lon, s.mode); });
        } else rawBetween(t0, t1, s.mode);
        push(t1, s.b.lat, s.b.lon, s.mode);
      }
      cur = Math.max(cur, t1);
    }
    rawBetween(cur, to === Infinity ? Infinity : to + 1, 'other');

    out.sort((a, b) => a.t - b.t);
    // drop exact duplicates
    const P = [];
    for (const p of out) {
      const q = P[P.length - 1];
      if (q && q.t === p.t && Math.abs(q.lat - p.lat) < 1e-7 && Math.abs(q.lon - p.lon) < 1e-7) { if (p.m !== 'stop') q.m = p.m; continue; }
      if (q && p.t <= q.t) p.t = q.t + 1;
      P.push(p);
    }

    // drop points the rest of the track contradicts: an impossible jump away from where you were,
    // after which the readings carry on from the old place (bad activity start/end, GPS glitches)
    const feas = (a, b) => { const d = G.dist(a.lat, a.lon, b.lat, b.lon) / 1000, h = Math.max((b.t - a.t) / 36e5, 1 / 3600); return d < 3 || d / h <= GROUND; };
    const dropped = [];
    for (let pass = 0; pass < 2; pass++) {
      const keep = [];
      for (let i = 0; i < P.length; i++) {
        const p = P[i], a = keep[keep.length - 1];
        if (!a || p.m === 'flight' || a.m === 'flight' || fKeep[p.key] || feas(a, p)) { keep.push(p); continue; }
        let outlier = false;
        for (let j = i + 1; j < Math.min(P.length, i + 12); j++) {
          const q = P[j];
          if (q.m === 'flight' || q.t - p.t > 6 * 36e5) break;
          if (G.dist(a.lat, a.lon, q.lat, q.lon) < G.dist(p.lat, p.lon, q.lat, q.lon) && feas(a, q)) { outlier = true; break; }
        }
        if (outlier) dropped.push(p); else keep.push(p);
      }
      P.length = 0; P.push(...keep);
    }

    // insert great-circle arcs for big unexplained jumps (missing data / unlabelled flights)
    const Q = [];
    for (let i = 0; i < P.length; i++) {
      const p = P[i], q = P[i - 1];
      if (q && p.m !== 'flight') {
        const d = G.dist(q.lat, q.lon, p.lat, p.lon), h = (p.t - q.t) / 36e5;
        if (d > 150e3 && d / 1000 / Math.max(h, 1e-3) > 250 && !(q.m === 'train' && p.m === 'train')) {
          const n = 48, jm = d / 1000 / Math.max(h, 1e-3) > 1100 ? 'gap' : 'flight';
          for (let k = 1; k < n; k++) { const [la, lo] = G.gc(q.lat, q.lon, p.lat, p.lon, k / n); Q.push({ t: q.t + (p.t - q.t) * k / n, lat: la, lon: lo, m: jm, jump: true }); }
          p.m = p.m === 'stop' ? 'stop' : p.m;
          Q.push({ ...p, arrive: jm });
          continue;
        }
      }
      Q.push(p);
    }

    const n = Q.length;
    const T = new Float64Array(n), X = new Float64Array(n), Y = new Float64Array(n), LAT = new Float64Array(n), LON = new Float64Array(n), KM = new Float64Array(n);
    const PM = new Uint8Array(n); // mode of pair (k,k+1)
    let px = null;
    for (let i = 0; i < n; i++) {
      const p = Q[i]; T[i] = p.t; LAT[i] = p.lat; LON[i] = p.lon;
      let x = G.lon2x(p.lon);
      if (px != null) x += Math.round(px - x);
      X[i] = px = x; Y[i] = G.lat2y(p.lat);
      if (i) KM[i] = KM[i - 1] + G.dist(LAT[i - 1], LON[i - 1], p.lat, p.lon) / 1000;
    }
    // recentre so the bulk of the track sits in [0,1)
    if (n) { const sh = Math.floor(X[n >> 1]); if (sh) for (let i = 0; i < n; i++) X[i] -= sh; }

    for (let k = 0; k < n - 1; k++) {
      const a = Q[k], b = Q[k + 1];
      const d = G.dist(a.lat, a.lon, b.lat, b.lon), dt = b.t - a.t;
      let m;
      if (b.m === 'gap' || (a.m === 'gap' && b.arrive === 'gap')) m = 'gap';
      else if (b.m === 'flight' || (a.m === 'flight' && b.arrive)) m = 'flight';
      else if ((a.m === 'stop' && b.m === 'stop' && d < 80) || (d < 100 && dt > 10 * 60000)) m = 'stop';
      else m = b.m !== 'stop' ? b.m : a.m !== 'stop' ? a.m : 'other';
      if (a.m === 'flight' && b.m === 'flight') m = 'flight';
      PM[k] = TR.MODES.indexOf(m);
    }
    if (n) PM[n - 1] = n > 1 ? PM[n - 2] : 0;

    // legs = runs of identical pair modes
    const runs = () => {
      const L = [];
      for (let k = 0; k < n - 1;) {
        let j = k; while (j + 1 < n - 1 && PM[j + 1] === PM[k]) j++;
        const mode = TR.MODES[PM[k]];
        L.push({ i0: k, i1: j + 1, mode, jump: !!Q[k + 1].jump, t0: T[k], t1: T[j + 1], km: KM[j + 1] - KM[k], min: (T[j + 1] - T[k]) / 60000 });
        k = j + 1;
      }
      return L;
    };
    let legs = runs();
    // "walking" at train speed: Google mislabelled it
    let relabeled = 0;
    for (const l of legs) {
      if (!['walk', 'run', 'cycle'].includes(l.mode) || l.km < 3) continue;
      const kmh = l.km / Math.max(l.min / 60, 1e-3);
      if (kmh > 35) { const m = TR.MODES.indexOf(kmh >= 120 ? 'train' : 'other'); for (let k = l.i0; k < l.i1; k++) PM[k] = m; relabeled++; }
    }
    // the user's own corrections win
    for (const f of fMode) { const m = TR.MODES.indexOf(f.mode); if (m < 0) continue; for (let k = 0; k < n - 1; k++) if (T[k] >= f.t0 && T[k + 1] <= f.t1) PM[k] = m; }
    if (relabeled || fMode.length) legs = runs();

    // things worth a second look: no-data jumps and impossible ground speeds
    const issues = [];
    for (const l of legs) if (l.mode === 'gap') issues.push({ t0: l.t0, t1: l.t1, kind: 'gap', km: l.km });
    for (let k = 0; k < n - 1; k++) {
      const m = TR.MODES[PM[k]]; if (m === 'flight' || m === 'gap' || m === 'stop') continue;
      const km = KM[k + 1] - KM[k], h = Math.max((T[k + 1] - T[k]) / 36e5, 1 / 3600);
      if (km > 20 && km / h > GROUND) issues.push({ t0: T[k], t1: T[k + 1], kind: 'fast', km });
    }
    for (const d of dropped) issues.push({ t0: d.t, t1: d.t, kind: 'dropped', key: d.key, lat: d.lat, lon: d.lon });
    issues.sort((a, b) => a.t0 - b.t0);

    // chapters: split at flights and long ground journeys
    const chapters = [];
    const isBreak = l => l.mode === 'flight';
    let curCh = null;
    for (const l of legs) {
      const br = isBreak(l);
      if (br) {
        const last = chapters[chapters.length - 1];
        if (last && last.transit && last === curCh) { last.legs.push(l); }
        else { curCh = { transit: true, legs: [l] }; chapters.push(curCh); }
      } else {
        if (!curCh || curCh.transit) { curCh = { transit: false, legs: [] }; chapters.push(curCh); }
        curCh.legs.push(l);
      }
    }
    // fold short layovers (< 5h between flights) into the surrounding transit chapter
    for (let i = 1; i < chapters.length - 1; i++) {
      const c = chapters[i], a = chapters[i - 1], b = chapters[i + 1];
      if (!c.transit && a.transit && b.transit && c.legs[c.legs.length - 1].t1 - c.legs[0].t0 < 5 * 36e5) {
        a.legs.push(...c.legs, ...b.legs); chapters.splice(i, 2); i--;
      }
    }
    chapters.forEach((c, idx) => {
      const L = c.legs; c.i0 = L[0].i0; c.i1 = L[L.length - 1].i1;
      c.t0 = T[c.i0]; c.t1 = T[c.i1]; c.km = KM[c.i1] - KM[c.i0];
      c.key = (c.transit ? 'T' : 'A') + Math.round(c.t0 / 60000);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = c.i0; i <= c.i1; i++) { if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; }
      c.bbox = [x0, y0, x1, y1];
      // representative location = place with most time spent
      let best = null, bt = -1;
      for (const l of L) if (l.mode === 'stop' && l.t1 - l.t0 > bt) { bt = l.t1 - l.t0; best = l.i0; }
      if (best == null) best = (c.i0 + c.i1) >> 1;
      c.rep = { lat: LAT[best], lon: LON[best] };
      const modes = {}; L.forEach(l => { if (l.mode !== 'stop') modes[l.mode] = (modes[l.mode] || 0) + l.km; });
      c.mainMode = Object.entries(modes).sort((a, b) => b[1] - a[1])[0]?.[0] || 'stop';
      c.idx = idx;
      L.forEach(l => l.ch = idx);
    });

    const stops = legs.filter(l => l.mode === 'stop' && l.min >= 5).map(l => ({
      t0: l.t0, t1: l.t1, lat: LAT[l.i0], lon: LON[l.i0], ch: l.ch, min: l.min,
    }));
    // attach semantic info / names to stops
    const visits = segs.filter(s => s.kind === 'visit');
    let vi = 0;
    for (const s of stops) {
      while (vi < visits.length && visits[vi].t1 < s.t0) vi++;
      const v = visits[vi];
      if (v && v.t0 <= s.t1) { s.sem = v.sem; s.name = v.name || ''; }
    }

    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (let i = 0; i < n; i++) { if (X[i] < bx0) bx0 = X[i]; if (X[i] > bx1) bx1 = X[i]; if (Y[i] < by0) by0 = Y[i]; if (Y[i] > by1) by1 = Y[i]; }

    // culling chunks for the trail renderer
    const CH = 32, chunks = [];
    for (let s = 0; s < n; s += CH) {
      const e = Math.min(n - 1, s + CH);
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
      for (let i = s; i <= e; i++) { if (X[i] < a) a = X[i]; if (X[i] > b) b = X[i]; if (Y[i] < c) c = Y[i]; if (Y[i] > d) d = Y[i]; }
      chunks.push([a, c, b, d]);
    }

    return {
      n, T, X, Y, LAT, LON, KM, PM, legs, chapters, stops, chunks, CH, KEY: Q.map(q => q.jump ? null : q.key), issues, dropped,
      bbox: [bx0, by0, bx1, by1], t0: n ? T[0] : 0, t1: n ? T[n - 1] : 0,
      flights: legs.filter(l => l.mode === 'flight').length,
    };
  }

  // position at real time t
  function posAt(M, t) {
    const { T, X, Y, n } = M;
    if (!n) return { x: .5, y: .5, k: 0, f: 0 };
    if (t <= T[0]) return { x: X[0], y: Y[0], k: 0, f: 0 };
    if (t >= T[n - 1]) return { x: X[n - 1], y: Y[n - 1], k: n - 1, f: 0 };
    const k = U.upper(T, t) - 1, f = (t - T[k]) / (T[k + 1] - T[k] || 1);
    return { x: X[k] + (X[k + 1] - X[k]) * f, y: Y[k] + (Y[k + 1] - Y[k]) * f, k, f };
  }

  return { build, posAt };
})();
