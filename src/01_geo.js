/* ---------- geo helpers ---------- */
const TR = {};
TR.geo = (() => {
  const D2R = Math.PI / 180, R = 6371008.8;
  const lon2x = lon => (lon + 180) / 360;
  const x2lon = x => x * 360 - 180;
  const lat2y = lat => {
    lat = Math.max(-85.0511, Math.min(85.0511, lat));
    const s = Math.sin(lat * D2R);
    return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  };
  const y2lat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / D2R;
  function dist(lat1, lon1, lat2, lon2) {
    const dLat = (lat2 - lat1) * D2R, dLon = (lon2 - lon1) * D2R;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  // great-circle interpolation, f in [0,1]
  function gc(lat1, lon1, lat2, lon2, f) {
    const p1 = lat1 * D2R, l1 = lon1 * D2R, p2 = lat2 * D2R, l2 = lon2 * D2R;
    const d = dist(lat1, lon1, lat2, lon2) / R;
    if (d < 1e-9) return [lat1, lon1];
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    return [Math.atan2(z, Math.sqrt(x * x + y * y)) / D2R, Math.atan2(y, x) / D2R];
  }
  // "geo:48.85,2.35" | "48.85°, 2.35°" | {latitudeE7,longitudeE7}
  function parsePt(v) {
    if (v == null) return null;
    if (typeof v === 'string') {
      const m = v.replace('geo:', '').match(/(-?\d+(?:\.\d+)?)\D+?(-?\d+(?:\.\d+)?)/);
      return m ? { lat: +m[1], lon: +m[2] } : null;
    }
    if (typeof v === 'object') {
      if (v.latLng) return parsePt(v.latLng);
      if (v.LatLng) return parsePt(v.LatLng);
      const la = v.latitudeE7 ?? v.latE7, lo = v.longitudeE7 ?? v.lngE7;
      if (la != null && lo != null) return { lat: la / 1e7, lon: lo / 1e7 };
      if (v.latitude != null) return { lat: +v.latitude, lon: +v.longitude };
    }
    return null;
  }
  // metres -> world units (0..1) at latitude
  const m2world = (m, lat) => m / (40075016.686 * Math.cos(lat * D2R));
  return { lon2x, x2lon, lat2y, y2lat, dist, gc, parsePt, m2world, D2R };
})();

/* ---------- small utils ---------- */
TR.u = {
  clamp: (v, a, b) => v < a ? a : v > b ? b : v,
  lerp: (a, b, t) => a + (b - a) * t,
  smooth: t => t * t * (3 - 2 * t),
  easeInOut: t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2,
  // first index i with arr[i] > v
  upper(arr, v, lo = 0, hi = arr.length) {
    while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] > v) hi = m; else lo = m + 1; }
    return lo;
  },
  esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  fmtDur(sec) {
    sec = Math.max(0, sec); const m = Math.floor(sec / 60), s = sec - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  },
  fmtMin(min) {
    if (min < 60) return Math.round(min) + ' min';
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    if (h < 48) return h + 'h' + (m ? ' ' + m + 'm' : '');
    return Math.round(h / 24) + ' days';
  },
  fmtKm: km => km < 10 ? km.toFixed(1) + ' km' : Math.round(km).toLocaleString('en-US') + ' km',
  uid: () => Math.random().toString(36).slice(2, 9),
  sleep: ms => new Promise(r => setTimeout(r, ms)),
};
