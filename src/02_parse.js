/* ---------- Google Timeline parsing (all known export formats) ---------- */
TR.parse = (() => {
  const G = TR.geo;
  const tz = []; // [{t, off}] collected while parsing

  function tOff(str) {
    if (str == null) return null;
    if (typeof str === 'number') return str;
    const t = Date.parse(str);
    if (isNaN(t)) return null;
    const m = /([+-])(\d\d):?(\d\d)$/.exec(str);
    if (m) tz.push({ t, off: (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) });
    return t;
  }

  function normMode(s) {
    s = String(s || '').toLowerCase().replace(/_/g, ' ');
    if (/fly|flight|plane/.test(s)) return 'flight';
    if (/walk|hik|foot/.test(s)) return 'walk';
    if (/run/.test(s)) return 'run';
    if (/motor/.test(s)) return 'motorcycle';
    if (/cycl|bik/.test(s)) return 'cycle';
    if (/subway|metro|underground/.test(s)) return 'subway';
    if (/tram/.test(s)) return 'tram';
    if (/train|rail/.test(s)) return 'train';
    if (/bus/.test(s)) return 'bus';
    if (/ferry|boat|sail|kayak/.test(s)) return 'ferry';
    if (/vehicle|car|driv|taxi/.test(s)) return 'car';
    return 'other';
  }

  // Format A: on-device export (array of {startTime,endTime, visit|activity|timelinePath})
  function parseArray(arr, out) {
    for (const s of arr) {
      if (s == null || typeof s !== 'object') continue;
      if (s.latitudeE7 != null) { // records-like array
        const t = tOff(s.timestamp ?? (s.timestampMs && +s.timestampMs));
        const p = G.parsePt(s); if (p && t != null) out.pts.push({ t, ...p });
        continue;
      }
      const t0 = tOff(s.startTime), t1 = tOff(s.endTime);
      if (s.visit) {
        if (String(s.visit.hierarchyLevel ?? '0') !== '0') continue;
        const c = s.visit.topCandidate || {};
        const p = G.parsePt(c.placeLocation);
        if (p) out.segs.push({ kind: 'visit', t0, t1, ...p, sem: c.semanticType || '', pid: c.placeID || c.placeId || '' });
      } else if (s.activity) {
        const a = G.parsePt(s.activity.start), b = G.parsePt(s.activity.end);
        if (a && b) out.segs.push({ kind: 'move', t0, t1, a, b, mode: normMode(s.activity.topCandidate?.type), km: (+s.activity.distanceMeters || 0) / 1000 });
      } else if (Array.isArray(s.timelinePath)) {
        for (const q of s.timelinePath) {
          const p = G.parsePt(q.point);
          const t = q.time ? tOff(q.time) : t0 + (+q.durationMinutesOffsetFromStartTime || 0) * 60000;
          if (p && t != null) out.pts.push({ t, ...p });
        }
      }
    }
  }

  // Format B: newer iOS/Android export {semanticSegments, rawSignals}
  function parseSemantic(obj, out) {
    for (const s of obj.semanticSegments || []) {
      const t0 = tOff(s.startTime), t1 = tOff(s.endTime);
      if (s.startTimeTimezoneUtcOffsetMinutes != null && t0 != null) tz.push({ t: t0, off: +s.startTimeTimezoneUtcOffsetMinutes });
      if (s.visit) {
        if (String(s.visit.hierarchyLevel ?? 0) !== '0') continue;
        const c = s.visit.topCandidate || {};
        const p = G.parsePt(c.placeLocation);
        if (p) out.segs.push({ kind: 'visit', t0, t1, ...p, sem: c.semanticType || '', pid: c.placeId || '' });
      }
      if (s.activity) {
        const a = G.parsePt(s.activity.start), b = G.parsePt(s.activity.end);
        if (a && b) out.segs.push({ kind: 'move', t0, t1, a, b, mode: normMode(s.activity.topCandidate?.type), km: (+s.activity.distanceMeters || 0) / 1000 });
      }
      for (const q of s.timelinePath || []) {
        const p = G.parsePt(q.point), t = tOff(q.time);
        if (p && t != null) out.pts.push({ t, ...p });
      }
    }
    for (const r of obj.rawSignals || []) {
      const pos = r.position; if (!pos) continue;
      const p = G.parsePt(pos.LatLng || pos.latLng), t = tOff(pos.timestamp);
      if (p && t != null) out.pts.push({ t, ...p });
    }
  }

  // Format D: Takeout "Semantic Location History" monthly files
  function parseTimelineObjects(obj, out) {
    const dur = d => d ? [tOff(d.startTimestamp ?? (d.startTimestampMs && +d.startTimestampMs)), tOff(d.endTimestamp ?? (d.endTimestampMs && +d.endTimestampMs))] : [null, null];
    for (const o of obj.timelineObjects || []) {
      if (o.placeVisit) {
        const v = o.placeVisit, [t0, t1] = dur(v.duration), p = G.parsePt(v.location || (v.centerLatE7 && { latE7: v.centerLatE7, lngE7: v.centerLngE7 }));
        if (p && t0 != null) out.segs.push({ kind: 'visit', t0, t1, ...p, sem: v.location?.semanticType || '', name: v.location?.name || '', pid: v.location?.placeId || '' });
      } else if (o.activitySegment) {
        const a = o.activitySegment, [t0, t1] = dur(a.duration);
        const pa = G.parsePt(a.startLocation), pb = G.parsePt(a.endLocation);
        if (!pa || !pb || t0 == null) continue;
        const path = [];
        for (const q of a.simplifiedRawPath?.points || []) {
          const p = G.parsePt(q); const t = tOff(q.timestamp ?? (q.timestampMs && +q.timestampMs));
          if (p) path.push({ ...p, t });
        }
        if (!path.length) for (const q of a.waypointPath?.waypoints || []) { const p = G.parsePt(q); if (p) path.push({ ...p, t: null }); }
        out.segs.push({ kind: 'move', t0, t1, a: pa, b: pb, mode: normMode(a.activityType || a.waypointPath?.travelMode), km: (+a.distance || +a.waypointPath?.distanceMeters || 0) / 1000, path });
      }
    }
  }

  function parseJSON(json, out) {
    if (Array.isArray(json)) parseArray(json, out);
    else if (json && json.semanticSegments) parseSemantic(json, out);
    else if (json && json.timelineObjects) parseTimelineObjects(json, out);
    else if (json && Array.isArray(json.locations)) parseArray(json.locations, out);
    else throw new Error('Unrecognised file format');
  }

  // texts: array of JSON strings. Returns normalised dataset.
  function parseAll(texts) {
    tz.length = 0;
    const out = { segs: [], pts: [] };
    let ok = 0, errs = [];
    for (const { name, text } of texts) {
      try { parseJSON(JSON.parse(text), out); ok++; } catch (e) { errs.push(name + ': ' + e.message); }
    }
    if (!ok) throw new Error(errs.join('\n') || 'No timeline data');
    out.segs = out.segs.filter(s => s.t0 != null && s.t1 != null && s.t1 >= s.t0);
    out.segs.sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);
    // de-duplicate (multiple files may overlap)
    out.segs = out.segs.filter((s, i, A) => !i || !(A[i - 1].t0 === s.t0 && A[i - 1].t1 === s.t1 && A[i - 1].kind === s.kind));
    out.pts.sort((a, b) => a.t - b.t);
    tz.sort((a, b) => a.t - b.t);
    const tzl = tz.filter((z, i) => !i || z.off !== tz[i - 1].off);
    const all = [...out.segs.map(s => s.t0), ...out.pts.map(p => p.t)];
    let tMin = Infinity, tMax = -Infinity; for (const t of all) { if (t < tMin) tMin = t; if (t > tMax) tMax = t; }
    for (const s of out.segs) if (s.t1 > tMax) tMax = s.t1;
    return { segs: out.segs, pts: out.pts, tz: tzl, tMin, tMax, errors: errs };
  }

  return { parseAll, normMode };
})();

/* ---------- time zone helpers ---------- */
TR.time = {
  tzList: [],
  offAt(t) { // minutes east of UTC in effect at t
    const L = TR.time.tzList;
    if (!L.length) return -new Date(t).getTimezoneOffset();
    let lo = 0, hi = L.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (L[m].t > t) hi = m; else lo = m + 1; }
    return L[Math.max(0, lo - 1)].off;
  },
  local(t) { // Date whose UTC fields read as local wall time
    return new Date(t + TR.time.offAt(t) * 60000);
  },
  dayKey(t) { return TR.time.local(t).toISOString().slice(0, 10); },
  fmtDate(t, opt = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) {
    return TR.time.local(t).toLocaleDateString('en-US', { ...opt, timeZone: 'UTC' });
  },
  fmtTime(t) { return TR.time.local(t).toISOString().slice(11, 16); },
  // naive wall-clock (ms as if UTC) -> real UTC ms using timeline time zones
  resolveNaive(naive) {
    const offs = [...new Set(TR.time.tzList.map(z => z.off))];
    if (!offs.length) offs.push(-new Date(naive).getTimezoneOffset());
    for (const o of offs) { const t = naive - o * 60000; if (TR.time.offAt(t) === o) return t; }
    return naive - TR.time.offAt(naive) * 60000;
  },
};
