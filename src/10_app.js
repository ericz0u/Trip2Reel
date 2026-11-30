/* ---------- studio UI ---------- */
TR.app = (() => {
  const $ = s => document.querySelector(s), U = TR.u, esc = U.esc;
  const PHOTO_POS = [['auto', 'Automatic: away from the route'], ['r', 'Right'], ['l', 'Left'], ['t', 'Top'], ['b', 'Bottom'], ['tr', 'Top right'], ['tl', 'Top left'], ['br', 'Bottom right'], ['bl', 'Bottom left']];
  const DEF = {
    res: '1920x1080', orient: 'landscape', aspect: '16:9', size: 1080, customW: 2.39, customH: 1, fps: 30, duration: 90, quality: 'high',
    from: '', to: '',
    style: 'follow', followZoom: 14.5, labelScale: 1, lookWindow: 1.2,
    pacing: 'smart', flightSec: 3, linger: .35, compress: .6,
    mapStyle: 'esri_street', cartoKey: '', mapFade: 0, trail: 'full', tailSec: 8, trailWidth: 1, colorByMode: true, trailColor: '#ff5a4e',
    marker: 'icon', markerSize: 1, avatarShape: 'circle', avatarRing: true, avatarBadge: true, avatarPlane: false, avatarData: '', stopDots: false,
    title: 'My travels', subtitle: '', intro: 2.5, outro: 3,
    hudDate: true, hudTime: true, hudMode: true, hudKm: true, hudAreas: true,
    photoHold: 2.6, photoSize: 1, photoStyle: 'polaroid', photoPos: 'auto', photoMakeRoom: true, keepPins: true, photoGroupMin: 20, photoShift: 0, photoGps: true,
    zoneStyle: 'none',
  };
  const st = { data: null, M: null, P: null, cam: null, scene: null, S: { ...DEF }, edits: {}, zones: [], names: {}, v: 0, playing: false, dirty: true, tlZoom: 1, open: new Set(), pendingFit: null, fixes: { del: {}, move: {}, keep: {}, mode: [] } };
  try { const sv = JSON.parse(localStorage.getItem('tripreel.v1') || '{}'); Object.assign(st.S, sv.S || {}); st.edits = sv.edits || {}; st.zones = sv.zones || []; st.names = sv.names || {}; if (sv.fixes) Object.assign(st.fixes, sv.fixes); } catch (e) { }
  // output shape: orientation × aspect ratio × resolution -> pixel size (st.S.res)
  const RATIOS = { '16:9': 16 / 9, '3:2': 1.5, '4:3': 4 / 3, '5:4': 1.25, '2:1': 2, '21:9': 21 / 9, '1:1': 1 };
  function deriveRes() {
    const S = st.S;
    let r = S.aspect === 'custom' ? Math.max(+S.customW || 1, .01) / Math.max(+S.customH || 1, .01) : RATIOS[S.aspect] || 16 / 9;
    if (S.aspect !== 'custom') r = S.orient === 'portrait' ? 1 / r : r;
    r = U.clamp(r, 1 / 6, 6);
    const even = x => Math.max(2, Math.round(x / 2) * 2);
    let short = +S.size || 1080, W = r >= 1 ? short * r : short, H = r >= 1 ? short : short / r;
    const cap = 3840 / Math.max(W, H); // keep within what browsers can encode
    if (cap < 1) { W *= cap; H *= cap; }
    S.res = even(W) + 'x' + even(H);
    const el = document.getElementById('res-out');
    if (el) {
      const [w, h] = S.res.split('x').map(Number), num = x => String(+(+x).toFixed(2));
      let nice;
      if (S.aspect === 'custom') nice = num(S.customW) + ':' + num(S.customH);
      else { const [a, b] = S.aspect.split(':'); nice = S.orient === 'portrait' ? b + ':' + a : a + ':' + b; }
      el.textContent = `Output: ${w.toLocaleString()} × ${h.toLocaleString()} px · ${nice}` + (cap < 1 ? ' (scaled to fit 4K)' : '');
    }
  }
  let hadShape = false;
  try { hadShape = !!((JSON.parse(localStorage.getItem('tripreel.v1') || '{}').S || {}).aspect); } catch (e) { }
  if (st.S.res && !hadShape) {
    // settings saved before orientation existed: work out the shape from the old size
    const [w, h] = st.S.res.split('x').map(Number), r = Math.max(w, h) / Math.min(w, h);
    st.S.orient = h > w ? 'portrait' : 'landscape';
    st.S.size = [720, 1080, 1440, 2160].reduce((a, b) => Math.abs(b - Math.min(w, h)) < Math.abs(a - Math.min(w, h)) ? b : a);
    const hit = Object.entries(RATIOS).find(([, v]) => Math.abs(v - r) < .01);
    if (hit) st.S.aspect = hit[0]; else { st.S.aspect = 'custom'; st.S.customW = w; st.S.customH = h; }
  }
  deriveRes();
  if (!TR.tiles.P[st.S.mapStyle] || (TR.tiles.P[st.S.mapStyle].needsKey && !st.S.cartoKey)) st.S.mapStyle = 'esri_street';
  TR.tiles.setKey(st.S.cartoKey.trim());
  let saveT = null;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem('tripreel.v1', JSON.stringify({ S: st.S, edits: st.edits, zones: st.zones, names: st.names, fixes: st.fixes })); } catch (e) { } }, 400); };
  const busy = t => { $('#busy').textContent = t || ''; };
  const AREA_COL = ['#ff8f6b', '#f2c14e', '#7bd389', '#5ec2e0', '#a78bfa', '#f78fb3', '#9ad0c2', '#ffd29d'];
  const aspect = () => { const [w, h] = st.S.res.split('x').map(Number); return w / h; };

  /* ----- controls ----- */
  const sec = v => U.fmtDur(+v).replace(/\.\d$/, '');
  const styleSvg = k => ({
    follow: '<svg viewBox="0 0 44 30"><rect width="44" height="30" rx="4" fill="#2b3340"/><path d="M4 24c8-4 10-12 18-12s10-8 18-9" stroke="#7bd389" stroke-width="2.5" fill="none"/><circle cx="22" cy="12" r="4" fill="#fff"/><rect x="12" y="4" width="20" height="16" rx="2" fill="none" stroke="#ff5a4e" stroke-width="1.5"/></svg>',
    area: '<svg viewBox="0 0 44 30"><rect width="44" height="30" rx="4" fill="#2b3340"/><path d="M6 22c6-3 8-10 14-9s8 6 14 2" stroke="#7bd389" stroke-width="2.5" fill="none"/><rect x="3" y="5" width="36" height="21" rx="2" fill="none" stroke="#ff5a4e" stroke-width="1.5"/></svg>',
    landscape: '<svg viewBox="0 0 44 30"><rect x="6" y="7" width="32" height="18" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    portrait: '<svg viewBox="0 0 44 30"><rect x="15" y="2" width="14" height="26" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    fixed: '<svg viewBox="0 0 44 30"><rect width="44" height="30" rx="4" fill="#2b3340"/><path d="M4 24c4-3 6-8 10-8M14 16c8-10 18-10 26-6" stroke="#fff" stroke-width="2" stroke-dasharray="3 3" fill="none"/><rect x="1.5" y="1.5" width="41" height="27" rx="3" fill="none" stroke="#ff5a4e" stroke-width="1.5"/></svg>',
  })[k];
  const VIDEO = [
    { g: 'Output' },
    { t: 'seg', k: 'orient', lv: 'cam', cls: 'two', o: [['landscape', 'Landscape'], ['portrait', 'Portrait']], show: S => S.aspect !== '1:1' },
    { k: 'aspect', l: 'Aspect ratio', t: 'select', lv: 'cam', o: [['16:9', '16:9 · YouTube, TV (9:16 for Reels, Shorts, TikTok)'], ['3:2', '3:2 · photo'], ['4:3', '4:3 · classic'], ['5:4', '5:4 · (4:5 for Instagram feed)'], ['2:1', '2:1 · wide'], ['21:9', '21:9 · cinema'], ['1:1', '1:1 · square'], ['custom', 'Custom…']] },
    { t: 'pair', k: 'customW', k2: 'customH', l: 'Width : height', lv: 'cam', show: S => S.aspect === 'custom' },
    { k: 'size', l: 'Resolution', t: 'select', lv: 'cam', o: [[720, '720p'], [1080, '1080p (Full HD)'], [1440, '1440p'], [2160, '4K']] },
    { t: 'html', h: '<div class="hint" id="res-out"></div>' },
    { k: 'fps', l: 'Frame rate', t: 'select', lv: 'draw', o: [[24, '24 fps (film)'], [25, '25 fps'], [30, '30 fps'], [50, '50 fps'], [60, '60 fps (smooth)']] },
    { k: 'duration', l: 'Video length', t: 'range', min: 10, max: 600, step: 5, f: sec, lv: 'pace' },
    { k: 'quality', l: 'Quality', t: 'select', lv: 'draw', o: [['std', 'Standard (smaller file)'], ['high', 'High'], ['max', 'Maximum']] },
    { g: 'Dates' },
    { k: 'from', l: 'From', t: 'date', lv: 'model' },
    { k: 'to', l: 'To', t: 'date', lv: 'model' },
    { g: 'Camera' },
    { t: 'seg', k: 'style', lv: 'cam', o: [['follow', 'Follow up close'], ['area', 'Frame each place'], ['fixed', 'Fixed map']] },
    { k: 'followZoom', l: 'How close', t: 'range', min: 9, max: 17.5, step: .25, f: v => ({ 9: 'Region', 11: 'City', 13: 'District', 15: 'Streets', 17: 'Buildings' })[Math.round(v / 2) * 2 - 1] || ('zoom ' + v), lv: 'cam', show: S => S.style !== 'fixed' },
    { k: 'lookWindow', l: 'Camera calmness', t: 'range', min: .5, max: 3, step: .1, f: v => (+v).toFixed(1), lv: 'cam', show: S => S.style === 'follow' },
    { k: 'labelScale', l: 'Map text size', t: 'range', min: .7, max: 2, step: .05, f: v => Math.round(v * 100) + '%', lv: 'cam' },
    { g: 'Pacing' },
    { k: 'pacing', l: 'Time is shared', t: 'select', lv: 'pace', o: [['smart', 'Smart: quick flights, slow local'], ['time', 'By real time'], ['distance', 'By distance (classic)']] },
    { k: 'flightSec', l: 'Seconds per flight', t: 'range', min: 1, max: 10, step: .5, f: v => (+v).toFixed(1) + 's', lv: 'pace', show: S => S.pacing === 'smart' },
    { k: 'linger', l: 'Linger at stops', t: 'range', min: 0, max: 1, step: .05, f: v => Math.round(v * 100) + '%', lv: 'pace', show: S => S.pacing === 'smart' },
    { k: 'compress', l: 'Even out trips', t: 'range', min: .3, max: 1, step: .05, f: v => v >= .95 ? 'off' : Math.round((1 - v) * 143) + '%', lv: 'pace', show: S => S.pacing === 'smart' },
    { t: 'html', h: '<div class="hint">“Even out trips” stops a five-hour drive from swallowing the video: long legs still get more time than short walks, just not five times more.</div>', show: S => S.pacing === 'smart' },
    { g: 'Map & route' },
    { k: 'mapStyle', l: 'Map style', t: 'select', lv: 'draw', o: Object.entries(TR.tiles.P).filter(([, p]) => !p.hidden).map(([k, p]) => [k, p.name]) },
    { k: 'cartoKey', l: 'CARTO key', t: 'text', lv: 'draw', ph: 'Paste your free key', show: S => TR.tiles.P[S.mapStyle]?.needsKey },
    { t: 'html', h: '<div class="hint">CARTO styles need a free key (no account needed). Request one at <a href="https://carto.com/basemaps/apikey/" target="_blank" rel="noopener" style="color:var(--acc2)">carto.com/basemaps/apikey</a> and paste it above. Without it the map shows an “API key required” watermark.</div>', show: S => TR.tiles.P[S.mapStyle]?.needsKey },
    { k: 'mapFade', l: 'Soften map', t: 'range', min: 0, max: .6, step: .05, f: v => Math.round(v * 100) + '%', lv: 'draw' },
    { k: 'trail', l: 'Route', t: 'select', lv: 'draw', o: [['full', 'Whole route stays'], ['fade', 'Older route fades'], ['tail', 'Short tail only']] },
    { k: 'tailSec', l: 'Tail length', t: 'range', min: 2, max: 30, step: 1, f: v => v + 's', lv: 'draw', show: S => S.trail !== 'full' },
    { k: 'trailWidth', l: 'Line width', t: 'range', min: .5, max: 3, step: .1, f: v => (+v).toFixed(1) + '×', lv: 'draw' },
    { k: 'colorByMode', l: 'Colour by transport', t: 'check', lv: 'draw' },
    { t: 'html', h: '<div class="legend">' + ['walk', 'cycle', 'car', 'bus', 'train', 'subway', 'ferry'].map(m => `<span><i style="background:${TR.MODE_INFO[m].color}"></i>${TR.MODE_INFO[m].label}</span>`).join('') + '<span><i style="background:repeating-linear-gradient(90deg,#fff 0 4px,transparent 4px 7px)"></i>Flight</span></div>', show: S => S.colorByMode },
    { k: 'trailColor', l: 'Route colour', t: 'color', lv: 'draw', show: S => !S.colorByMode },
    { k: 'marker', l: 'Marker', t: 'select', lv: 'draw', o: [['icon', 'Transport icon'], ['dot', 'Simple dot'], ['avatar', 'My picture (avatar)']] },
    { t: 'html', h: '<div class="avup"><img id="av-prev" alt=""><div><label class="btn sm">Choose a picture…<input type="file" id="f-avatar" accept="image/*,.heic,.heif" hidden></label><div class="hint" id="av-hint">A selfie, logo, or a sticker with a see-through background.</div></div></div>', show: S => S.marker === 'avatar' },
    { k: 'avatarShape', l: 'Shape', t: 'select', lv: 'draw', o: [['circle', 'Circle'], ['square', 'Rounded square'], ['free', 'As is (for see-through stickers)']], show: S => S.marker === 'avatar' },
    { k: 'avatarRing', l: 'Ring colour shows the transport', t: 'check', lv: 'draw', show: S => S.marker === 'avatar' && S.avatarShape !== 'free' },
    { k: 'avatarBadge', l: 'Small transport badge', t: 'check', lv: 'draw', show: S => S.marker === 'avatar' },
    { k: 'avatarPlane', l: 'Show a plane instead while flying', t: 'check', lv: 'draw', show: S => S.marker === 'avatar' },
    { k: 'markerSize', l: 'Marker size', t: 'range', min: .5, max: 3, step: .05, f: v => Math.round(v * 100) + '%', lv: 'draw' },
    { k: 'stopDots', l: 'Dots at stops', t: 'check', lv: 'draw' },
    { g: 'Titles & overlays' },
    { k: 'title', l: 'Opening title', t: 'text', lv: 'draw' },
    { k: 'subtitle', l: 'Subtitle', t: 'text', lv: 'draw', ph: 'Dates (automatic)' },
    { k: 'intro', l: 'Intro', t: 'range', min: 0, max: 6, step: .5, f: v => v + 's', lv: 'pace' },
    { k: 'outro', l: 'Ending overview', t: 'range', min: 0, max: 8, step: .5, f: v => v + 's', lv: 'pace' },
    { k: 'hudDate', l: 'Show date', t: 'check', lv: 'draw' },
    { k: 'hudTime', l: 'Show time of day', t: 'check', lv: 'draw' },
    { k: 'hudMode', l: 'Show transport', t: 'check', lv: 'draw' },
    { k: 'hudKm', l: 'Distance counter', t: 'check', lv: 'draw' },
    { k: 'hudAreas', l: 'Place titles', t: 'check', lv: 'draw' },
  ];
  const PHOTO = [
    { g: 'How photos appear' },
    { k: 'photoHold', l: 'Time on screen', t: 'range', min: 1, max: 6, step: .1, f: v => (+v).toFixed(1) + 's', lv: 'pace' },
    { k: 'photoStyle', l: 'Style', t: 'select', lv: 'draw', o: [['polaroid', 'Polaroid pinned to the map'], ['clean', 'Clean card pinned to the map'], ['center', 'Large, centred']] },
    { k: 'photoPos', l: 'Position', t: 'select', lv: 'draw', o: [['auto', 'Automatic: away from the route'], ['r', 'Right'], ['l', 'Left'], ['t', 'Top'], ['b', 'Bottom'], ['tr', 'Top right'], ['tl', 'Top left'], ['br', 'Bottom right'], ['bl', 'Bottom left']], show: S => S.photoStyle !== 'center' },
    { k: 'photoMakeRoom', l: 'Slide the map aside so the route stays visible', t: 'check', lv: 'draw', show: S => S.photoStyle !== 'center' },
    { t: 'html', h: '<div class="hint">Tip: pause on a photo in the preview and drag it anywhere. Photos taken close together stack up; dragging moves just the top one, so you can pull a stack apart. Each photo’s position can also be set in the list below.</div>', show: S => S.photoStyle !== 'center' },
    { k: 'photoSize', l: 'Size', t: 'range', min: .6, max: 1.8, step: .05, f: v => Math.round(v * 100) + '%', lv: 'draw' },
    { k: 'keepPins', l: 'Leave photo pins on map', t: 'check', lv: 'draw' },
    { k: 'photoGroupMin', l: 'Stack photos within', t: 'range', min: 0, max: 120, step: 1, f: v => +v ? v + ' min' : 'Never', lv: 'pace' },
    { k: 'photoGps', l: 'Use photo GPS when present', t: 'check', lv: 'pace' },
    { k: 'photoShift', l: 'Camera clock fix', t: 'range', min: -14, max: 14, step: .5, f: v => (v > 0 ? '+' : '') + v + ' h', lv: 'pace' },
  ];
  const PRIV = [
    { g: 'Look' },
    { k: 'zoneStyle', l: 'Inside a zone', t: 'select', lv: 'draw', o: [['none', 'Route simply disappears'], ['soft', 'Soft haze over the area']] },
  ];

  function buildControls(el, spec) {
    el.innerHTML = spec.map((c, i) => {
      const id = 'c-' + (c.k || 'h' + i) + '-' + i;
      const vis = `data-ci="${i}"`;
      if (c.g) return `<div class="grp" ${vis}>${esc(c.g)}</div>`;
      if (c.t === 'html') return `<div ${vis}>${c.h}</div>`;
      const v = st.S[c.k];
      if (c.t === 'pair') return `<div class="row" ${vis}><label for="${id}">${esc(c.l)}</label><div class="rng"><input type="number" id="${id}" data-k="${c.k}" min="0.1" step="any" value="${esc(v)}" aria-label="Width"><span>:</span><input type="number" data-k="${c.k2}" min="0.1" step="any" value="${esc(st.S[c.k2])}" aria-label="Height"></div></div>`;
      if (c.t === 'seg') return `<div class="seg ${c.cls || ''}" ${vis}>${c.o.map(([k, l]) => `<button data-seg="${c.k}" data-v="${k}" class="${v === k ? 'on' : ''}">${styleSvg(k)}${esc(l)}</button>`).join('')}</div>`;
      if (c.t === 'check') return `<label class="chk" ${vis}><input type="checkbox" id="${id}" data-k="${c.k}" ${v ? 'checked' : ''}>${esc(c.l)}</label>`;
      let inp;
      if (c.t === 'select') inp = `<select id="${id}" data-k="${c.k}">${c.o.map(([k, l]) => `<option value="${k}" ${String(v) === String(k) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
      else if (c.t === 'range') inp = `<div class="rng"><input type="range" id="${id}" data-k="${c.k}" min="${c.min}" max="${c.max}" step="${c.step}" value="${v}"><span class="val">${esc(c.f(v))}</span></div>`;
      else inp = `<input type="${c.t}" id="${id}" data-k="${c.k}" value="${esc(v)}" placeholder="${esc(c.ph || '')}">`;
      return `<div class="row" ${vis}><label for="${id}">${esc(c.l)}</label>${inp}</div>`;
    }).join('');
    const vis = () => spec.forEach((c, i) => { const n = el.querySelector(`[data-ci="${i}"]`); if (n && c.show) n.style.display = c.show(st.S) ? '' : 'none'; });
    vis();
    el.addEventListener('input', e => {
      const k = e.target.dataset.k; if (!k) return;
      const c = spec.find(x => x.k === k || x.k2 === k);
      let val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (['size', 'customW', 'customH'].includes(k)) { val = +val; if (!(val > 0)) return; }
      if (c.t === 'range') { val = +val; e.target.nextElementSibling.textContent = c.f(val); }
      if (k === 'fps') val = +val;
      st.S[k] = val; vis(); save();
      if (k === 'cartoKey') TR.tiles.setKey(String(val).trim());
      if (k === 'customW' || k === 'customH') {
        st.S.orient = st.S.customH > st.S.customW ? 'portrait' : 'landscape';
        el.querySelectorAll('[data-seg="orient"]').forEach(x => x.classList.toggle('on', x.dataset.v === st.S.orient));
      }
      if (['aspect', 'size', 'customW', 'customH'].includes(k)) { deriveRes(); vis(); }
      changed(c.lv, e.type);
    });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-seg]'); if (!b) return;
      const k = b.dataset.seg;
      if (k === 'orient' && st.S.aspect === 'custom' && b.dataset.v !== st.S.orient) {
        // flipping a custom ratio swaps its two numbers
        [st.S.customW, st.S.customH] = [st.S.customH, st.S.customW];
        const iw = el.querySelector('[data-k="customW"]'), ih = el.querySelector('[data-k="customH"]');
        if (iw) { iw.value = st.S.customW; ih.value = st.S.customH; }
      }
      st.S[k] = b.dataset.v;
      el.querySelectorAll(`[data-seg="${k}"]`).forEach(x => x.classList.toggle('on', x === b));
      if (k === 'orient') deriveRes();
      vis(); save(); changed('cam');
    });
  }

  let rebuildT = null;
  function changed(lv) {
    if (!st.data) return;
    clearTimeout(rebuildT);
    const run = () => { if (lv === 'model') rebuildModel(); else if (lv === 'pace') rebuildPace(); else if (lv === 'cam') rebuildCam(); st.dirty = true; };
    if (lv === 'draw') { st.dirty = true; return; }
    rebuildT = setTimeout(run, lv === 'model' ? 250 : 80);
  }

  /* ----- pipeline ----- */
  const dayStart = s => s ? Date.parse(s + 'T00:00:00Z') : null;
  function rebuildModel() {
    const d = st.data;
    let from = dayStart(st.S.from), to = dayStart(st.S.to);
    // interpret dates in the trip's local time
    if (from != null) from -= TR.time.offAt(from) * 60000;
    if (to != null) to = to + 864e5 - 1 - TR.time.offAt(to) * 60000;
    st.M = TR.model.build(d, from ?? -Infinity, to ?? Infinity, st.fixes);
    rebuildPace();
    updateMeta();
  }
  function zonesWorld() {
    const M = st.M, ref = M && M.n ? M.X[M.n >> 1] : .5;
    const frac = { light: 1 / 3, med: 1 / 7, strong: 1 / 14 };
    return st.zones.map(z => {
      let x = TR.geo.lon2x(z.lon); x += Math.round(ref - x);
      const rw = TR.geo.m2world(z.r, z.lat);
      const maxZoom = Math.log2(1080 * (frac[z.level] || frac.med) / (2 * rw * 256 * (+st.S.labelScale || 1)));
      return { x, y: TR.geo.lat2y(z.lat), rw, maxZoom, id: z.id };
    });
  }
  function rebuildPace() {
    const M = st.M; if (!M) return;
    st.zw = zonesWorld();
    TR.photos.locate(M, st.S, st.zw);
    const groups = TR.photos.groups(st.S);
    st.P = TR.pace.build(M, st.S, st.edits, groups);
    rebuildCam();
    renderAreas(); renderPhotos(); renderTimeline(); refreshMusic(false);
  }
  function rebuildCam() {
    if (!st.P) return;
    st.zw = zonesWorld();
    st.cam = TR.camera.build(st.M, st.P, st.S, st.zw, aspect());
    st.scene = {
      M: st.M, P: st.P, S: st.S, cam: st.cam, zones: st.zw,
      getBitmap: TR.photos.getBitmap, chapterName, subtitle, avatar: st.avatar,
    };
    st.v = Math.min(st.v, st.P.D);
    st.dirty = true;
  }

  function geoKey(p) { return p.lat.toFixed(2) + ',' + p.lon.toFixed(2); }
  function chapterName(c) {
    const e = st.edits[c.key];
    if (e && e.name) return e.name;
    if (c.transit) {
      const nx = st.M.chapters[c.idx + 1];
      const nn = nx && ((st.edits[nx.key] || {}).name || st.names[geoKey(nx.rep)]);
      if (c.mainMode !== 'flight') return nn ? 'On to ' + nn : '';
      return nn ? 'Flight to ' + nn : '';
    }
    return st.names[geoKey(c.rep)] || '';
  }
  const displayName = (c, i) => chapterName(c) || (c.transit ? (c.mainMode === 'flight' ? 'Flight' : 'Long journey') : 'Place ' + (i + 1));
  function subtitle() {
    if (st.S.subtitle) return st.S.subtitle;
    const M = st.M; if (!M || !M.n) return '';
    const a = TR.time.fmtDate(M.t0, { month: 'long', day: 'numeric', year: 'numeric' }), b = TR.time.fmtDate(M.t1, { month: 'long', day: 'numeric', year: 'numeric' });
    return a === b ? a : a.replace(/, \d{4}$/, m => a.slice(-4) === b.slice(-4) ? '' : m) + ' – ' + b;
  }

  function updateMeta() {
    const M = st.M;
    if (!M || !M.n) { $('#meta').textContent = 'No movement in the selected dates'; return; }
    const days = Math.max(1, Math.round((M.t1 - M.t0) / 864e5));
    $('#meta').textContent = `${TR.time.fmtDate(M.t0, { month: 'short', day: 'numeric', year: 'numeric' })} – ${TR.time.fmtDate(M.t1, { month: 'short', day: 'numeric', year: 'numeric' })} · ${days} days · ${U.fmtKm(M.KM[M.n - 1])} · ${M.flights} flight${M.flights === 1 ? '' : 's'} · ${M.chapters.filter(c => !c.transit).length} places`;
  }

  /* ----- loading ----- */
  async function loadTimeline(files) {
    const texts = [], photoFiles = [];
    busy('Reading timeline…');
    try {
      for (const f of files) {
        if (/\.zip$/i.test(f.name)) {
          const z = await JSZip.loadAsync(f);
          const ents = Object.values(z.files).filter(e => !e.dir && /\.json$/i.test(e.name) && !/__MACOSX/.test(e.name));
          if (!ents.length) { photoFiles.push(f); continue; }
          for (const e of ents) texts.push({ name: e.name, text: await e.async('string') });
        } else if (/\.json$/i.test(f.name) || f.type === 'application/json') texts.push({ name: f.name, text: await f.text() });
        else photoFiles.push(f);
      }
      if (texts.length) {
        const data = TR.parse.parseAll(texts);
        TR.time.tzList = data.tz;
        st.data = data;
        $('#drop').hidden = true;
        $('#b-export').disabled = false; $('#b-fix').disabled = false;
        // date pickers bounds
        document.querySelectorAll('[data-k="from"],[data-k="to"]').forEach(i => { i.min = TR.time.dayKey(data.tMin); i.max = TR.time.dayKey(data.tMax); });
        if (st.S.from && st.S.from > TR.time.dayKey(data.tMax)) st.S.from = '';
        if (st.S.to && st.S.to < TR.time.dayKey(data.tMin)) st.S.to = '';
        st.v = 0;
        rebuildModel();
      }
      busy('');
      if (photoFiles.length) await importPhotos(photoFiles);
    } catch (e) { busy(''); alertBox('Could not read that file: ' + e.message); }
  }
  function alertBox(msg) { $('#rt').innerHTML = `<span class="bad">${esc(msg)}</span>`; }

  async function importPhotos(files) {
    $('#ph-status').textContent = 'Reading photos…';
    document.querySelector('[data-tab="photos"]').click();
    const r = await TR.photos.importFiles(files, (d, n, name) => { $('#ph-status').textContent = `Reading photos… ${d} / ${n}`; busy(`Photos ${d}/${n}`); });
    busy('');
    $('#ph-status').innerHTML = `${r.added} photo${r.added === 1 ? '' : 's'} added.` + (r.errors.length ? ` <span class="warn">${r.errors.length} could not be read.</span>` : '') + (r.errors.length ? `<details><summary>Details</summary>${r.errors.slice(0, 30).map(esc).join('<br>')}</details>` : '')
      + (r.errors.some(e => /hei[cf]/i.test(e)) ? '<div class="hint">If iPhone photos won’t open, export them from Photos as JPEG, or set Camera → Formats → Most Compatible for future shots. Sending me one failing photo helps too.</div>' : '');
    if (st.M) rebuildPace(); else renderPhotos();
  }

  /* ----- Places pane ----- */
  const realIssues = () => st.M ? st.M.issues.filter(x => x.kind !== 'dropped') : [];
  const dayIssues = dk => realIssues().filter(x => TR.time.dayKey(x.t0) === dk);
  function renderAreas() {
    const P = st.P, el = $('#areas'); if (!P) return;
    const iss = realIssues(), auto = st.M.issues.length - iss.length;
    $('#issues').innerHTML = (iss.length ? `<div class="note"><b>${iss.length} spot${iss.length > 1 ? 's' : ''} in your timeline look wrong</b> (impossible speeds or missing data). <button class="btn sm" data-fixissue="0">Review</button></div>` : '')
      + (auto ? `<div class="hint">${auto} glitchy GPS point${auto > 1 ? 's were' : ' was'} removed automatically. You can put them back with Fix route.</div>` : '');
    const cur = curChapter();
    let ai = 0;
    el.innerHTML = P.chapters.map((x, i) => {
      const c = x.c, e = st.edits[c.key] || {};
      const col = c.transit ? '#59606e' : AREA_COL[(ai++) % AREA_COL.length];
      x.col = col;
      const photos = TR.photos.list.filter(p => p.enabled && p.inRange && p.t >= c.t0 && p.t <= c.t1);
      const d0 = TR.time.fmtDate(c.t0, { month: 'short', day: 'numeric' }), d1 = TR.time.fmtDate(c.t1, { month: 'short', day: 'numeric' });
      const open = st.open.has(c.key);
      const pace = e.skip ? 'skip' : String(e.pace ?? 1);
      return `<div class="area ${c.transit ? 'transit' : ''} ${e.skip ? 'skip' : ''} ${open ? 'open' : ''} ${cur === i ? 'cur' : ''}" data-i="${i}">
        <div class="ah" data-toggle="${i}"><div class="sw" style="background:${col}"></div>
          <div><div class="nm">${esc(displayName(c, ai - 1))}</div><div class="sub">${d0 === d1 ? d0 : d0 + ' – ' + d1} · ${U.fmtKm(c.km)}${photos.length ? ' · ' + photos.length + ' photo' + (photos.length > 1 ? 's' : '') : ''}</div></div>
          <div class="sec">${(x.v1 - x.v0).toFixed(1)}s<br><span style="color:var(--dim)">${sec(x.v0)}</span></div></div>
        ${open ? `<div class="ab">
          <div class="row"><label>Name</label><input type="text" data-name="${c.key}" value="${esc(e.name || '')}" placeholder="${esc(displayName(c, ai - 1))}"></div>
          <div class="row"><label>Pace</label><select data-pace="${c.key}">${[['skip', 'Skip this part'], ['0.25', 'Much faster'], ['0.5', 'Faster'], ['1', 'Normal'], ['1.5', 'Slower'], ['2', 'Much slower'], ['3', 'Very slow']].map(([k, l]) => `<option value="${k}" ${pace === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <button class="btn sm" data-song="${i}">Add a song for this ${c.transit ? 'journey' : 'place'}</button>
          ${photos.length ? `<div class="thumbs">${photos.slice(0, 24).map(p => `<img src="${p.thumbUrl}" alt="" data-seekt="${p.t}" title="${esc(p.name)}">`).join('')}</div>` : ''}
          ${c.transit ? '' : daysHtml(c)}
        </div>` : ''}
      </div>`;
    }).join('');
  }
  function daysHtml(c) {
    const days = new Map();
    for (const l of c.legs) {
      const k = TR.time.dayKey(Math.max(l.t0, c.t0));
      if (!days.has(k)) days.set(k, { t: Math.max(l.t0, c.t0), km: 0, stops: 0, modes: {} });
      const d = days.get(k);
      if (l.mode === 'stop') { if (l.min >= 20) d.stops++; } else { d.km += l.km; d.modes[l.mode] = (d.modes[l.mode] || 0) + l.km; }
    }
    return [...days.values()].map(d => {
      const ph = TR.photos.list.filter(p => p.enabled && p.inRange && TR.time.dayKey(p.t) === TR.time.dayKey(d.t));
      const modes = Object.entries(d.modes).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => TR.MODE_INFO[m].label.toLowerCase()).join(', ');
      const dk = TR.time.dayKey(d.t), iss = dayIssues(dk).length;
      return `<div class="day" data-seekt="${d.t}"><div class="dn">${TR.time.fmtDate(d.t, { weekday: 'short', month: 'short', day: 'numeric' })}${iss ? ` <span class="warn" title="Something here looks wrong">⚠ check route</span>` : ''}<button class="btn sm fixbtn" data-fixday="${dk}">Fix route</button></div>
        <div class="ds">${U.fmtKm(d.km)}${modes ? ' · ' + modes : ''}${d.stops ? ' · ' + d.stops + ' stop' + (d.stops > 1 ? 's' : '') : ''}</div>
        ${ph.length ? `<div class="thumbs">${ph.slice(0, 12).map(p => `<img src="${p.thumbUrl}" alt="" data-seekt="${p.t}">`).join('')}</div>` : ''}</div>`;
    }).join('');
  }
  function curChapter() {
    const P = st.P; if (!P) return -1;
    for (let i = 0; i < P.chapters.length; i++) if (st.v >= P.chapters[i].v0 && st.v < P.chapters[i].v1) return i;
    return -1;
  }

  /* ----- Photos pane ----- */
  function renderPhotos() {
    const L = TR.photos.list, el = $('#photos');
    if (!L.length) { el.innerHTML = ''; return; }
    const placed = L.filter(p => p.inRange), other = L.filter(p => !p.inRange);
    const row = p => `<div class="ph ${p.enabled ? '' : 'off'}" data-pid="${p.id}"><img src="${p.thumbUrl}" alt="" ${p.inRange ? `data-seekt="${p.t}"` : ''}>
      <div><div class="pn">${p.t != null ? TR.time.fmtDate(p.t, { month: 'short', day: 'numeric' }) + ' ' + TR.time.fmtTime(p.t) : 'No date'} · ${esc(p.name)}</div>
      <div class="pn ${/unreliable|none/.test(p.src) ? 'warn' : ''}">${esc(p.src)}${p.gps ? ' · GPS' : ''}${p.private ? ' · in privacy zone' : ''}</div>
      <input type="text" data-cap="${p.id}" value="${esc(p.caption)}" placeholder="Caption (optional)">
      ${p.inRange ? `<select data-ppos="${p.id}" style="min-height:30px;padding:3px 6px;font-size:13px;margin-top:4px" aria-label="Position">${p.pos ? '<option value="custom" selected>Where I dragged it</option>' : ''}${PHOTO_POS.map(([k, l]) => `<option value="${k}" ${!p.pos && (p.place || 'auto') === k ? 'selected' : ''}>${k === 'auto' ? 'Position: as set above' : l}</option>`).join('')}</select>` : ''}</div>
      <div><input type="checkbox" data-en="${p.id}" ${p.enabled ? 'checked' : ''} title="Show in video"><br><button class="x" data-rm="${p.id}" aria-label="Remove photo">×</button></div></div>`;
    el.innerHTML = `<div class="grp">On the timeline (${placed.length})</div>${placed.map(row).join('') || '<div class="hint">None yet.</div>'}` +
      (other.length ? `<div class="grp">Not placed (${other.length})</div><div class="hint">These were taken outside the selected dates, or have no date. Try the camera clock fix if they're off by hours.</div>${other.map(row).join('')}` : '');
  }

  /* ----- Music pane ----- */
  function refreshMusic(full = true) {
    const P = st.P, el = $('#clips');
    const D = P ? P.D : st.S.duration;
    $('#yt-note').hidden = !TR.audio.clips.some(c => c.kind === 'yt');
    const opts = P ? P.chapters.map((x, i) => `<option value="${i}">${esc(displayName(x.c, i))} (${sec(x.v0)}–${sec(x.v1)})</option>`).join('') : '';
    if (full !== false || !el.children.length || el.children.length !== TR.audio.clips.length) {
      el.innerHTML = TR.audio.clips.map(c => `<div class="clip" data-id="${c.id}">
        <div class="cn"><span>${esc(c.name)}</span><span class="badge">${c.kind === 'yt' ? 'YouTube · preview only' : 'Audio file'}</span><button class="x" data-del="${c.id}" aria-label="Remove song">×</button></div>
        ${c.error ? `<div class="hint bad">${esc(c.error)}</div>` : ''}
        <div class="row"><label>Plays from</label><div class="rng"><input type="number" step="0.1" min="0" max="${D}" data-f="start" value="${c.start.toFixed(1)}"><span>to</span><input type="number" step="0.1" min="0" max="${D}" data-f="end" value="${c.end.toFixed(1)}"></div></div>
        <div class="row"><label>Song starts at</label><input type="number" step="0.5" min="0" data-f="offset" value="${c.offset}"></div>
        <div class="row"><label>Volume</label><div class="rng"><input type="range" min="0" max="1.5" step=".05" data-f="vol" value="${c.vol}"><span class="val">${Math.round(c.vol * 100)}%</span></div></div>
        <div class="row"><label>Fade in / out</label><div class="rng"><input type="number" step="0.5" min="0" data-f="fadeIn" value="${c.fadeIn}"><input type="number" step="0.5" min="0" data-f="fadeOut" value="${c.fadeOut}"></div></div>
        <label class="chk"><input type="checkbox" data-f="loop" ${c.loop ? 'checked' : ''}>Loop if the song is shorter</label>
        <div class="row"><label>Fit to</label><select data-fit="${c.id}"><option value="">Choose a place…</option><option value="all">Whole video</option>${opts}</select></div>
      </div>`).join('') || '<div class="hint">No songs yet.</div>';
    } else {
      // update numbers in place (during drags)
      for (const c of TR.audio.clips) {
        const n = el.querySelector(`[data-id="${c.id}"]`); if (!n) continue;
        n.querySelector('[data-f="start"]').value = c.start.toFixed(1); n.querySelector('[data-f="end"]').value = c.end.toFixed(1); n.querySelector('[data-f="offset"]').value = (+c.offset).toFixed(1);
      }
    }
    renderMusicTrack();
  }

  async function addAudio(files) {
    const D = st.P ? st.P.D : +st.S.duration;
    for (const f of files) {
      const fit = st.pendingFit;
      const start = fit ? fit.v0 : st.v, end = fit ? fit.v1 : D;
      busy('Decoding ' + f.name + '…');
      try { await TR.audio.addFile(f, start, Math.max(start + 1, end)); }
      catch (e) { alertBox('Could not decode ' + f.name + ': ' + e.message); }
    }
    st.pendingFit = null; busy('');
    document.querySelector('[data-tab="music"]').click();
    refreshMusic(); restartAudio();
  }

  /* ----- Privacy pane ----- */
  function renderZones() {
    $('#zones').innerHTML = st.zones.map((z, i) => `<div class="zone" data-zid="${z.id}">
      <div class="cn" style="display:flex;align-items:center;gap:8px"><b style="flex:1">Zone ${i + 1}</b><button class="x" data-zdel="${z.id}" aria-label="Delete zone">×</button></div>
      <div class="row"><label>Radius</label><div class="rng"><input type="range" min="200" max="15000" step="100" data-zr="${z.id}" value="${z.r}"><span class="val">${z.r >= 1000 ? (z.r / 1000).toFixed(1) + ' km' : z.r + ' m'}</span></div></div>
      <div class="row"><label>Keep camera</label><select data-zl="${z.id}"><option value="light" ${z.level === 'light' ? 'selected' : ''}>A little zoomed out</option><option value="med" ${z.level === 'med' ? 'selected' : ''}>Well zoomed out</option><option value="strong" ${z.level === 'strong' ? 'selected' : ''}>Far out (city level)</option></select></div>
    </div>`).join('') || '<div class="hint" style="margin-top:12px">No zones yet.</div>';
  }
  function suggestHome() {
    const M = st.M; if (!M) return;
    let best = null;
    const homes = M.stops.filter(s => /home/i.test(s.sem || ''));
    const pool = homes.length ? homes : M.stops.filter(s => { const a = TR.time.local(s.t0).getUTCHours(), b = (s.t1 - s.t0) / 36e5; return b > 5 && (a >= 18 || a <= 3); });
    const cl = [];
    for (const s of pool) {
      let c = cl.find(c => TR.geo.dist(c.lat, c.lon, s.lat, s.lon) < 400);
      if (!c) cl.push(c = { lat: s.lat, lon: s.lon, w: 0 });
      c.w += s.t1 - s.t0;
    }
    best = cl.sort((a, b) => b.w - a.w)[0];
    if (!best) { $('#zones').insertAdjacentHTML('afterbegin', '<div class="hint warn">Couldn\'t find a home in this timeline. Add a zone on the map instead.</div>'); return; }
    const r = 1500, ang = Math.random() * Math.PI * 2, off = r * (.25 + Math.random() * .3);
    const lat = best.lat + off * Math.cos(ang) / 111320, lon = best.lon + off * Math.sin(ang) / (111320 * Math.cos(best.lat * Math.PI / 180));
    st.zones.push({ id: U.uid(), lat, lon, r, level: 'med' });
    save(); renderZones(); rebuildPace();
    $('#zones').insertAdjacentHTML('afterbegin', `<div class="hint">Added a zone around your ${homes.length ? 'Home' : 'most frequent overnight spot'}, deliberately off-centre.</div>`);
  }

  /* ----- timeline ----- */
  const pps = () => st.tlZoom * Math.max(200, $('#tl-scroll').clientWidth - 4) / (st.P ? st.P.D : 60);
  function renderTimeline() {
    const P = st.P; if (!P) return;
    const k = pps(), W = P.D * k;
    $('#tl-inner').style.width = W + 'px';
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const stp = steps.find(s => s * k >= 64) || 600;
    let r = '';
    for (let t = 0; t <= P.D + 1e-6; t += stp) r += `<i style="left:${t * k}px"></i><span style="left:${t * k}px">${sec(t)}</span>`;
    $('#ruler').innerHTML = r;
    let ai = 0;
    $('#tr-areas').innerHTML = P.chapters.map((x, i) => {
      const c = x.c, e = st.edits[c.key] || {};
      const col = c.transit ? '#59606e' : AREA_COL[(ai++) % AREA_COL.length];
      const w = Math.max(2, (x.v1 - x.v0) * k - 2);
      return `<div class="blk ${c.transit ? 'transit' : ''} ${e.skip ? 'skip' : ''}" data-area="${i}" style="left:${x.v0 * k + 1}px;width:${w}px;background:${col}" title="${esc(displayName(c, ai - 1))}">${w > 30 ? esc(c.transit ? (c.mainMode === 'flight' ? '✈' : '→') : displayName(c, ai - 1)) : ''}</div>`;
    }).join('');
    $('#tr-photos').innerHTML = P.events.map(e => `<img class="pt" src="${e.items[0].p.thumbUrl}" style="left:${e.v0 * k}px" data-seek="${e.v0 + .05}" alt="">`).join('');
    renderMusicTrack(); updatePlayhead();
  }
  function renderMusicTrack() {
    if (!st.P) return;
    const k = pps();
    const lanes = [-1, -1];
    const sorted = [...TR.audio.clips].sort((a, b) => a.start - b.start);
    for (const c of sorted) { c.lane = c.start >= lanes[0] - .01 ? 0 : 1; lanes[c.lane] = Math.max(lanes[c.lane], c.end); }
    $('#tr-music').innerHTML = TR.audio.clips.map(c => `<div class="mclip ${c.kind === 'yt' ? 'yt' : ''} lane${c.lane} ${st.selClip === c.id ? 'sel' : ''}" data-clip="${c.id}" style="left:${c.start * k}px;width:${Math.max(14, (c.end - c.start) * k)}px" title="${esc(c.name)}">${esc(c.name)}<small>${sec(c.start)}–${sec(c.end)}</small></div>`).join('');
  }
  function updatePlayhead() {
    if (!st.P) return;
    const k = pps();
    $('#playhead').style.left = (st.v * k) + 'px';
    $('#tc').textContent = U.fmtDur(st.v) + ' / ' + U.fmtDur(st.P.D);
    if (st.playing) {
      const sc = $('#tl-scroll'), x = st.v * k;
      if (x > sc.scrollLeft + sc.clientWidth - 40 || x < sc.scrollLeft) sc.scrollLeft = x - 60;
    }
    const t = st.P.realTime(st.v), ci = curChapter();
    const nm = ci >= 0 ? displayName(st.P.chapters[ci].c, ci) : '';
    $('#rt').textContent = (st.M.n ? TR.time.fmtDate(t) + ' · ' + TR.time.fmtTime(t) : '') + (nm ? ' · ' + nm : '');
    if (ci !== st.lastCi) { st.lastCi = ci; document.querySelectorAll('.area').forEach(a => a.classList.toggle('cur', +a.dataset.i === ci)); }
  }
  function seek(v) {
    if (!st.P) return;
    st.v = U.clamp(v, 0, st.P.D); st.dirty = true; updatePlayhead();
    if (st.playing) restartAudio();
  }
  const restartAudio = () => { if (st.playing) TR.audio.play(st.v); };
  function play() {
    if (!st.P) return;
    if (st.v >= st.P.D - .05) st.v = 0;
    st.playing = true; TR.audio.play(st.v);
    $('#i-play').innerHTML = '<path d="M3 2h3.5v12H3zM9.5 2H13v12H9.5z"/>'; $('#b-play').setAttribute('aria-label', 'Pause');
  }
  function pause() {
    st.playing = false; TR.audio.stop();
    $('#i-play').innerHTML = '<path d="M3 1.5v13l11-6.5z"/>'; $('#b-play').setAttribute('aria-label', 'Play');
  }

  /* ----- preview render loop ----- */
  const cv = $('#pv'), ctx = cv.getContext('2d');
  function sizeCanvas() {
    const box = $('#view'), bw = box.clientWidth - 32, bh = box.clientHeight - 32, a = aspect();
    let w = bw, h = bw / a; if (h > bh) { h = bh; w = bh * a; }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const [ow] = st.S.res.split('x').map(Number);
    const W = Math.round(Math.min(w * dpr, ow, 1920)), H = Math.round(W / a);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    cv.style.width = Math.round(w) + 'px'; cv.style.height = Math.round(h) + 'px';
  }
  let last = performance.now();
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(.1, (now - last) / 1000); last = now;
    if (st.exporting) return;
    if (st.playing && st.P) {
      st.v += dt;
      if (st.v >= st.P.D) { st.v = st.P.D; pause(); }
      st.dirty = true; updatePlayhead();
    }
    if (st.dirty && st.scene) {
      st.dirty = false; sizeCanvas();
      TR.render.frame(ctx, cv.width, cv.height, st.v, st.scene, { load: true });
    }
  }
  TR.tiles.onLoad = () => { st.dirty = true; };
  setInterval(() => { if (TR.tiles.errors > 12 && !TR.tiles.loaded && st.S.mapStyle !== 'blank') busy('Map tiles are not loading — check your internet connection, or pick "Plain (offline)" map style'); }, 3000);
  TR.photos.onLoad = () => { st.dirty = true; };

  /* ----- geocoding (opt-in) ----- */
  async function geocode() {
    const M = st.M; if (!M) return;
    const todo = M.chapters.filter(c => !c.transit && !st.names[geoKey(c.rep)]);
    const uniq = [...new Map(todo.map(c => [geoKey(c.rep), c])).values()];
    const b = $('#b-geocode'); b.disabled = true;
    let i = 0;
    for (const c of uniq) {
      b.textContent = `Looking up place names… ${++i} / ${uniq.length}`;
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=en&lat=${c.rep.lat.toFixed(3)}&lon=${c.rep.lon.toFixed(3)}`);
        const j = await r.json(), a = j.address || {};
        const n = a.city || a.town || a.village || a.municipality || a.county || a.state_district || a.state || a.country;
        if (n) st.names[geoKey(c.rep)] = n.replace(/ (City|Prefecture|-shi)$/, '');
      } catch (e) { b.textContent = 'Lookup failed — check your connection'; break; }
      renderAreas(); renderTimeline();
      await U.sleep(1100); // OpenStreetMap's fair-use limit
    }
    save(); b.disabled = false; b.textContent = 'Name places automatically (uses OpenStreetMap)';
    renderAreas(); renderTimeline(); refreshMusic(); st.dirty = true;
  }

  /* ----- export ----- */
  function exportSettings() {
    let [W, H] = st.S.res.split('x').map(Number); W -= W % 2; H -= H % 2;
    const fps = +st.S.fps, D = st.P.D;
    const q = { std: .09, high: .18, max: .28 }[st.S.quality] || .18;
    const bitrate = Math.round(U.clamp(W * H * fps * q, 3e6, 120e6));
    return { W, H, fps, D, bitrate };
  }
  function openExport() {
    if (!st.P) return;
    pause();
    const o = exportSettings();
    $('#ex-sum').innerHTML = [[`${o.W}×${o.H}`, 'resolution'], [o.fps + ' fps', Math.round(o.D * o.fps).toLocaleString() + ' frames'], [sec(o.D), 'length'], ['~' + Math.round(o.bitrate * o.D / 8 / 1e6) + ' MB', (o.bitrate / 1e6).toFixed(0) + ' Mbit/s']].map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('');
    const w = [];
    if (!TR.exporter.supported()) w.push('<div class="note bad">This browser can\'t encode video. Open Trip Reel in a current Chrome or Edge.</div>');
    if (TR.audio.clips.some(c => c.kind === 'yt')) w.push('<div class="note"><b>YouTube songs will be silent in the file.</b> They only play in the preview. Swap them for uploaded audio files to include them.</div>');
    const files = TR.audio.clips.filter(c => c.kind === 'file'), inside = files.filter(c => c.start < o.D - .05 && c.end > c.start);
    if (!files.length) w.push('<div class="note"><b>No sound:</b> no audio files are on the music track, so the video will be silent. Songs aren’t remembered between sessions, so add them again if you reopened the app.</div>');
    else if (!inside.length) w.push(`<div class="note bad"><b>No sound:</b> your ${files.length > 1 ? 'songs start' : 'song starts'} after the video ends (${sec(o.D)}). Move ${files.length > 1 ? 'them' : 'it'} on the Music timeline.</div>`);
    else w.push(`<div class="hint" id="ex-sound">Sound: ${inside.length} song${inside.length > 1 ? 's' : ''} · checking your browser’s audio encoder…</div>`);
    if (TR.tiles.P[st.S.mapStyle]?.needsKey && !st.S.cartoKey) w.push('<div class="note"><b>No CARTO key:</b> the map will carry an “API key required” watermark. Pick an Esri style or add a free key in the Video tab.</div>');
    if (st.S.mapStyle !== 'blank') w.push('<div class="hint">Map tiles download while rendering, so keep this tab open and online. Rendering runs faster than real time on most computers.</div>');
    $('#ex-warn').innerHTML = w.join('');
    $('#ex-run').hidden = true; $('#ex-done').hidden = true; $('#ex-go').hidden = false; $('#ex-cancel').hidden = true;
    $('#ex-disk').hidden = !window.showSaveFilePicker;
    $('#dlg-export').showModal();
    if (inside.length) TR.exporter.audioCandidates().then(c => {
      const el = $('#ex-sound'); if (!el) return;
      el.innerHTML = c.length ? `Sound: ${inside.length} song${inside.length > 1 ? 's' : ''}, encoded as ${c.map(x => x.name).join(' (or ')}${c.length > 1 ? ')' : ''}.` : '<span class="bad">Your browser can’t encode sound, so the video would be silent. Use Chrome or Edge, or download the soundtrack after exporting.</span>';
    });
  }
  async function runExport(toDisk) {
    const o = exportSettings();
    let fileHandle = null;
    if (toDisk) {
      try { fileHandle = await window.showSaveFilePicker({ suggestedName: 'trip-reel.mp4', types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] }); }
      catch (e) { return; }
    }
    const signal = { aborted: false };
    st.cancel = () => { signal.aborted = true; };
    $('#ex-run').hidden = false; $('#ex-done').hidden = true; $('#ex-go').hidden = true; $('#ex-disk').hidden = true; $('#ex-cancel').hidden = false;
    const pc = $('#ex-prev'), pctx = pc.getContext('2d');
    pc.height = Math.round(pc.width * o.H / o.W);
    st.exporting = true;
    try {
      const res = await TR.exporter.run({ ...o, fileHandle }, st.scene, p => {
        $('#ex-phase').textContent = p.phase + (p.N > 1 ? ` ${p.i.toLocaleString()} / ${p.N.toLocaleString()}` : '');
        $('#ex-bar').style.width = (100 * p.i / Math.max(1, p.N)) + '%';
        if (p.eta != null) $('#ex-eta').textContent = 'About ' + (p.eta > 90 ? Math.round(p.eta / 60) + ' min' : Math.round(p.eta) + ' s') + ' left';
        if (p.canvas) pctx.drawImage(p.canvas, 0, 0, pc.width, pc.height);
      }, signal);
      $('#ex-cancel').hidden = true; $('#ex-go').hidden = false; $('#ex-go').textContent = 'Render again';
      $('#ex-disk').hidden = !window.showSaveFilePicker;
      const warn = (res.warnings || []).map(w => `<div class="note bad">${esc(w)}</div>`).join('')
        + (res.audio && res.audio !== 'none' && res.audio !== 'failed' ? `<div class="hint">Sound: included (${esc(res.audio)}).</div>` : '')
        + (res.soundtrack ? '<button class="btn sm" id="ex-wav">Download the soundtrack (.wav)</button>' : '');
      st.lastSoundtrack = res.soundtrack;
      if (res.cancelled) { $('#ex-done').innerHTML = '<div class="hint">Cancelled.</div>'; }
      else if (res.savedToDisk) { $('#ex-done').innerHTML = `<div class="note"><b>Saved.</b> Your video is in the folder you chose (${esc(res.codec)}).</div>` + warn; }
      else {
        const url = URL.createObjectURL(res.blob);
        $('#ex-done').innerHTML = `<div class="note"><b>Done — ${(res.blob.size / 1e6).toFixed(1)} MB.</b> If the download didn't start, <a href="${url}" download="trip-reel.mp4" style="color:var(--acc2)">click here to save trip-reel.mp4</a>.</div>` + warn;
        const a = document.createElement('a'); a.href = url; a.download = 'trip-reel.mp4'; document.body.appendChild(a); a.click(); a.remove();
      }
      $('#ex-done').hidden = false;
    } catch (e) {
      $('#ex-done').innerHTML = `<div class="note bad">Export failed: ${esc(e.message || e)}</div>`; $('#ex-done').hidden = false;
      $('#ex-cancel').hidden = true; $('#ex-go').hidden = false;
    }
    st.exporting = false; st.dirty = true;
  }

  /* ----- privacy map dialog ----- */
  const zm = { x: .5, y: .5, z: 3, drag: null };
  function openZoneMap() {
    const M = st.M; if (!M) return;
    const zw = st.zw && st.zw[0];
    if (zw) { zm.x = zw.x; zm.y = zw.y; zm.z = 12; }
    else { // centre on the place with most stops
      const c = M.chapters.filter(c => !c.transit).sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0))[0];
      if (c) { zm.x = TR.geo.lon2x(c.rep.lon) + Math.round(M.X[0] - TR.geo.lon2x(c.rep.lon)); zm.y = TR.geo.lat2y(c.rep.lat); zm.z = 11; }
    }
    $('#dlg-map').showModal();
    drawZoneMap();
  }
  function drawZoneMap() {
    const c = $('#zmap'), dpr = Math.min(2, devicePixelRatio || 1);
    const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d'), pr = dpr;
    TR.tiles.draw(g, W, H, zm, pr, st.S.mapStyle);
    const M = st.M, S = 256 * pr * 2 ** zm.z;
    g.strokeStyle = '#ff5a4e'; g.lineWidth = 2.5 * dpr; g.lineJoin = g.lineCap = 'round'; g.beginPath();
    let pen = false, lx = 0, ly = 0;
    for (let i = 0; i < M.n; i++) {
      const x = (M.X[i] - zm.x) * S + W / 2, y = (M.Y[i] - zm.y) * S + H / 2;
      if (TR.MODES[M.PM[i]] === 'flight' || TR.MODES[M.PM[i]] === 'gap') { pen = false; continue; }
      if (!pen) { g.moveTo(x, y); pen = true; } else if (Math.abs(x - lx) + Math.abs(y - ly) > 1.5) g.lineTo(x, y); else continue;
      lx = x; ly = y;
    }
    g.stroke();
    for (const z of zonesWorld()) {
      const x = (z.x + Math.round(zm.x - z.x) - zm.x) * S + W / 2, y = (z.y - zm.y) * S + H / 2, r = z.rw * S;
      g.fillStyle = 'rgba(255,90,78,.18)'; g.strokeStyle = '#ff5a4e'; g.lineWidth = 2 * dpr; g.setLineDash([8 * dpr, 6 * dpr]);
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 6 * dpr, 0, 7); g.fill();
    }
  }
  function zoneMapEvents() {
    const c = $('#zmap');
    const toWorld = e => { const r = c.getBoundingClientRect(), dpr = c.width / r.width, S = 256 * dpr * 2 ** zm.z; return { x: zm.x + ((e.clientX - r.left) * dpr - c.width / 2) / S, y: zm.y + ((e.clientY - r.top) * dpr - c.height / 2) / S, S, dpr }; };
    const hit = w => { for (const [i, z] of zonesWorld().entries()) { const dx = (w.x - (z.x + Math.round(w.x - z.x))) * w.S, dy = (w.y - z.y) * w.S; if (Math.hypot(dx, dy) < Math.max(z.rw * w.S, 14 * w.dpr)) return i; } return -1; };
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId);
      const w = toWorld(e), zi = hit(w);
      zm.drag = { sx: e.clientX, sy: e.clientY, x: zm.x, y: zm.y, zi, moved: false, w };
    });
    c.addEventListener('pointermove', e => {
      const d = zm.drag; if (!d) return;
      const r = c.getBoundingClientRect(), dpr = c.width / r.width, S = 256 * dpr * 2 ** zm.z;
      const dx = (e.clientX - d.sx) * dpr / S, dy = (e.clientY - d.sy) * dpr / S;
      if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3) d.moved = true;
      if (d.zi >= 0) { const w = toWorld(e), z = st.zones[d.zi]; z.lat = TR.geo.y2lat(w.y); z.lon = ((TR.geo.x2lon(w.x) + 540) % 360) - 180; }
      else { zm.x = d.x - dx; zm.y = d.y - dy; }
      drawZoneMap();
    });
    c.addEventListener('pointerup', e => {
      const d = zm.drag; zm.drag = null; if (!d) return;
      if (!d.moved && d.zi < 0) {
        const w = toWorld(e);
        st.zones.push({ id: U.uid(), lat: TR.geo.y2lat(w.y), lon: ((TR.geo.x2lon(w.x) + 540) % 360) - 180, r: 1500, level: 'med' });
      }
      if (d.zi >= 0 || !d.moved) { save(); renderZones(); rebuildPace(); }
      drawZoneMap();
    });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      const w = toWorld(e), nz = U.clamp(zm.z - e.deltaY * .0025, 1, 18);
      const f = 2 ** (nz - zm.z); zm.x = w.x - (w.x - zm.x) / f; zm.y = w.y - (w.y - zm.y) / f; zm.z = nz;
      drawZoneMap();
    }, { passive: false });
    TR.tiles.onLoad = () => { st.dirty = true; if ($('#dlg-map').open) requestAnimationFrame(drawZoneMap); };
  }

  /* ----- avatar marker ----- */
  async function setAvatarFromBlob(blob, name) {
    let bmp;
    try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
    catch (e) {
      if (typeof HeicTo === 'undefined') throw e;
      bmp = await HeicTo({ blob, type: 'bitmap' });
    }
    // keep a small square-ish copy (transparency kept) so it can be remembered between sessions
    const s = Math.min(1, 384 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
    st.S.avatarData = c.toDataURL('image/png');
    if (st.S.avatarData.length > 400000) st.S.avatarData = c.toDataURL('image/webp', .9);
    await loadAvatar();
    st.S.marker = 'avatar'; const sel = document.querySelector('[data-k="marker"]'); if (sel) { sel.value = 'avatar'; sel.dispatchEvent(new Event('input', { bubbles: true })); }
    save();
  }
  async function loadAvatar() {
    if (!st.S.avatarData) { st.avatar = null; return; }
    try {
      const b = await (await fetch(st.S.avatarData)).blob();
      st.avatar = await createImageBitmap(b);
      const im = $('#av-prev'); if (im) im.src = st.S.avatarData;
      if (st.scene) st.scene.avatar = st.avatar;
      st.dirty = true;
    } catch (e) { st.avatar = null; }
  }

  /* ----- route fixer ----- */
  const fx = { day: null, x: .5, y: .5, z: 10, sel: new Set(), drag: null, hl: -1 };
  const dayRange = dk => { const a = Date.parse(dk + 'T00:00:00Z'); return [a - TR.time.offAt(a) * 60000, a + 864e5 - TR.time.offAt(a + 864e5) * 60000]; };
  const keyT = k => +k.split('|')[0];
  const keyLL = k => k.split('|')[1].split(',').map(Number);
  function fxDays() { // days that have any track points, in order
    const M = st.M, out = []; let last = null;
    for (let i = 0; i < M.n; i += 1) { const dk = TR.time.dayKey(M.T[i]); if (dk !== last) { out.push(dk); last = dk; } }
    return [...new Set(out)];
  }
  function fxIdx() {
    const M = st.M, [a, b] = dayRange(fx.day);
    let i0 = Math.max(0, TR.u.upper(M.T, a) - 1), i1 = Math.min(M.n - 1, TR.u.upper(M.T, b));
    return [i0, i1];
  }
  function openFixer(dk, fit = true) {
    if (!st.M || !st.M.n) return;
    if (st.playing) pause();
    fx.day = dk; fx.sel.clear();
    if (!$('#dlg-fix').open) $('#dlg-fix').showModal();
    if (fit) fxFit(...fxIdx());
    renderFixer();
  }
  function fxFit(i0, i1) {
    const M = st.M, c = $('#fxmap');
    let a = Infinity, b = -Infinity, cc = Infinity, d = -Infinity;
    for (let i = i0; i <= i1; i++) { const m = TR.MODES[M.PM[i]]; if (i > i0 && (m === 'flight' || m === 'gap') && i1 - i0 > 4) continue; a = Math.min(a, M.X[i]); b = Math.max(b, M.X[i]); cc = Math.min(cc, M.Y[i]); d = Math.max(d, M.Y[i]); }
    if (!isFinite(a)) return;
    const dpr = Math.min(2, devicePixelRatio || 1), W = c.clientWidth * dpr || 900, H = c.clientHeight * dpr || 600;
    fx.x = (a + b) / 2; fx.y = (cc + d) / 2;
    fx.z = U.clamp(Math.log2(Math.min(W * .85 / (Math.max(b - a, 1e-7) * 256 * dpr), H * .85 / (Math.max(d - cc, 1e-7) * 256 * dpr))), 2, 17);
  }
  function applyFixes(keepView = true) {
    save(); rebuildModel();
    if ($('#dlg-fix').open) { if (!keepView) fxFit(...fxIdx()); renderFixer(); }
  }
  function renderFixer() {
    const M = st.M, [i0, i1] = fxIdx(), [ta, tb] = dayRange(fx.day);
    $('#fx-title').textContent = 'Fix route · ' + TR.time.fmtDate(ta + 1, { weekday: 'long', month: 'long', day: 'numeric' });
    // journeys (legs) touching this day
    fx.legs = M.legs.filter(l => l.t1 >= ta && l.t0 <= tb && l.mode !== 'stop' && (l.min >= 1 || l.km > 20));
    const opts = TR.MODES.filter(m => m !== 'stop' && m !== 'gap');
    $('#fx-legs').innerHTML = fx.legs.map((l, i) => {
      const kmh = l.km / Math.max(l.min / 60, 1e-3);
      const odd = (['walk', 'run'].includes(l.mode) && kmh > 12 && l.km > 1) || (l.mode !== 'flight' && l.mode !== 'gap' && kmh > 450 && l.km > 20) || l.mode === 'gap';
      return `<div class="fl ${fx.hl === i ? 'hi' : ''}" data-leg="${i}"><span class="sw" style="background:${l.mode === 'gap' ? '#999' : TR.MODE_INFO[l.mode].color}"></span>
        <div>${TR.time.fmtTime(l.t0)}–${TR.time.fmtTime(l.t1)}<small>${U.fmtKm(l.km)} · ${Math.round(kmh)} km/h${odd ? ' · <span class="warn">⚠ looks wrong</span>' : ''}</small></div>
        <select data-lmode="${i}" aria-label="Transport">${l.mode === 'gap' ? '<option value="gap" selected>No data (jump)</option>' : ''}${opts.map(m => `<option value="${m}" ${l.mode === m ? 'selected' : ''}>${TR.MODE_INFO[m].label}</option>`).join('')}</select></div>`;
    }).join('') || '<div class="hint">No movement recorded this day.</div>';
    // problems
    const iss = dayIssues(fx.day);
    $('#fx-iss').innerHTML = iss.length ? `<div class="grp">Looks wrong</div>` + iss.map(x => `<div class="hint warn">${TR.time.fmtTime(x.t0)} · ${x.kind === 'gap' ? `jump of ${U.fmtKm(x.km)} with no data in between. If you didn't really travel then, remove the stray points; if you did, set the journey's transport.` : `${U.fmtKm(x.km)} in ${Math.max(1, Math.round((x.t1 - x.t0) / 60000))} min is too fast for the ground. One of the two points is probably wrong: select it and remove it.`}</div>`).join('') : '';
    // removed points
    const autoR = M.issues.filter(x => x.kind === 'dropped' && x.t0 >= ta && x.t0 <= tb);
    const userR = Object.keys(st.fixes.del).filter(k => keyT(k) >= ta && keyT(k) <= tb);
    $('#fx-rem').innerHTML = (autoR.length ? `<div class="rm"><span>${autoR.length} removed automatically (glitches)</span><button class="btn sm" data-putback="auto">Put back</button></div>` : '')
      + (userR.length ? `<div class="rm"><span>${userR.length} removed by you</span><button class="btn sm" data-putback="user">Put back</button></div>` : '')
      + (!autoR.length && !userR.length ? '<div class="hint">None.</div>' : '');
    fxSelUI();
    drawFixer();
  }
  function fxSelUI() {
    const n = fx.sel.size;
    $('#fx-sel').innerHTML = n ? `<b>${n} point${n > 1 ? 's' : ''} selected</b><button class="btn sm" id="fx-del">Remove</button><button class="btn sm" id="fx-clear">Clear</button>` : '<span class="hint" style="margin:0">Select points on the map to remove or move them.</span>';
  }
  function fxProj() {
    const c = $('#fxmap'), dpr = Math.min(2, devicePixelRatio || 1);
    const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const S = 256 * dpr * 2 ** fx.z;
    return { c, W, H, dpr, S, sx: x => (x - fx.x) * S + W / 2, sy: y => (y - fx.y) * S + H / 2 };
  }
  function drawFixer() {
    const M = st.M, pj = fxProj(), { c, W, H, dpr, sx, sy } = pj, g = c.getContext('2d');
    TR.tiles.draw(g, W, H, { x: fx.x, y: fx.y, z: fx.z }, dpr, st.S.mapStyle);
    g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(0, 0, W, H);
    const [i0, i1] = fxIdx(), [ta, tb] = dayRange(fx.day);
    const hlLeg = fx.legs && fx.legs[fx.hl];
    g.lineCap = g.lineJoin = 'round';
    for (let k = i0; k < i1; k++) {
      const m = TR.MODES[M.PM[k]]; if (m === 'stop') continue;
      const dashed = m === 'flight' || m === 'gap', hi = hlLeg && k >= hlLeg.i0 && k < hlLeg.i1;
      g.setLineDash(dashed ? [6 * dpr, 6 * dpr] : []);
      g.strokeStyle = 'rgba(20,24,32,.55)'; g.lineWidth = (hi ? 9 : 6) * dpr;
      g.beginPath(); g.moveTo(sx(M.X[k]), sy(M.Y[k])); g.lineTo(sx(M.X[k + 1]), sy(M.Y[k + 1])); g.stroke();
      g.strokeStyle = dashed ? '#333' : TR.MODE_INFO[m].color; g.lineWidth = (hi ? 6 : 3.5) * dpr; g.stroke();
    }
    g.setLineDash([]);
    // removed points (crosses)
    const cross = (x, y, col) => { const r = 5 * dpr; g.strokeStyle = col; g.lineWidth = 2.5 * dpr; g.beginPath(); g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke(); };
    fx.removed = [];
    for (const x of M.issues) if (x.kind === 'dropped' && x.t0 >= ta && x.t0 <= tb) { let wx = TR.geo.lon2x(x.lon); wx += Math.round(fx.x - wx); fx.removed.push({ key: x.key, auto: true, x: wx, y: TR.geo.lat2y(x.lat) }); }
    for (const k of Object.keys(st.fixes.del)) { const t = keyT(k); if (t < ta || t > tb) continue; const [la, lo] = keyLL(k); let wx = TR.geo.lon2x(lo); wx += Math.round(fx.x - wx); fx.removed.push({ key: k, auto: false, x: wx, y: TR.geo.lat2y(la) }); }
    for (const r of fx.removed) cross(sx(r.x), sy(r.y), r.auto ? 'rgba(90,90,90,.75)' : 'rgba(200,40,40,.75)');
    // editable points
    for (let i = i0; i <= i1; i++) {
      if (!M.KEY[i]) continue;
      let x = sx(M.X[i]), y = sy(M.Y[i]);
      if (fx.drag && fx.drag.key === M.KEY[i] && fx.drag.cur) { x = sx(fx.drag.cur.x); y = sy(fx.drag.cur.y); }
      if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
      const sel = fx.sel.has(M.KEY[i]);
      g.fillStyle = sel ? '#ff5a4e' : '#fff'; g.strokeStyle = 'rgba(20,24,32,.85)'; g.lineWidth = 1.5 * dpr;
      g.beginPath(); g.arc(x, y, (sel ? 6 : 4) * dpr, 0, 7); g.fill(); g.stroke();
    }
    if (fx.drag && fx.drag.box) {
      const b = fx.drag.box; g.strokeStyle = '#ff5a4e'; g.lineWidth = 1.5 * dpr; g.setLineDash([5 * dpr, 4 * dpr]);
      g.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.setLineDash([]);
      g.fillStyle = 'rgba(255,90,78,.08)'; g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    }
  }
  function fxDelete() {
    if (!fx.sel.size) return;
    for (const k of fx.sel) { st.fixes.del[k] = 1; delete st.fixes.move[k]; }
    fx.sel.clear(); applyFixes();
  }
  function fixerEvents() {
    const c = $('#fxmap');
    const at = e => { const r = c.getBoundingClientRect(), dpr = c.width / r.width; return { px: (e.clientX - r.left) * dpr, py: (e.clientY - r.top) * dpr, dpr }; };
    const hitPoint = p => {
      const M = st.M, pj = fxProj(), [i0, i1] = fxIdx(); let best = null, bd = 10 * p.dpr;
      for (let i = i0; i <= i1; i++) { if (!M.KEY[i]) continue; const d = Math.hypot(pj.sx(M.X[i]) - p.px, pj.sy(M.Y[i]) - p.py); if (d < bd) { bd = d; best = M.KEY[i]; } }
      return best;
    };
    const hitRemoved = p => { const pj = fxProj(); return (fx.removed || []).find(r => Math.hypot(pj.sx(r.x) - p.px, pj.sy(r.y) - p.py) < 9 * p.dpr); };
    c.addEventListener('pointerdown', e => {
      c.setPointerCapture(e.pointerId);
      const p = at(e), k = hitPoint(p);
      if (k) {
        if (e.shiftKey || e.metaKey || e.ctrlKey) { fx.sel.has(k) ? fx.sel.delete(k) : fx.sel.add(k); fx.drag = { none: true }; }
        else { if (!fx.sel.has(k)) { fx.sel.clear(); fx.sel.add(k); } fx.drag = { key: k, sx: e.clientX, sy: e.clientY }; }
        fxSelUI(); drawFixer(); return;
      }
      const r = hitRemoved(p);
      if (r) { if (r.auto) st.fixes.keep[r.key] = 1; else delete st.fixes.del[r.key]; fx.drag = { none: true }; applyFixes(); return; }
      if (e.shiftKey) fx.drag = { box: { x0: p.px, y0: p.py, x1: p.px, y1: p.py } };
      else fx.drag = { pan: true, sx: e.clientX, sy: e.clientY, x: fx.x, y: fx.y, moved: false };
    });
    c.addEventListener('pointermove', e => {
      const d = fx.drag; if (!d || d.none) return;
      const p = at(e), S = 256 * p.dpr * 2 ** fx.z;
      if (d.box) { d.box.x1 = p.px; d.box.y1 = p.py; }
      else if (d.pan) { fx.x = d.x - (e.clientX - d.sx) * p.dpr / S; fx.y = d.y - (e.clientY - d.sy) * p.dpr / S; d.moved = d.moved || Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3; }
      else if (d.key) { if (Math.abs(e.clientX - d.sx) + Math.abs(e.clientY - d.sy) > 3) d.cur = { x: fx.x + (p.px - c.width / 2) / S, y: fx.y + (p.py - c.height / 2) / S }; }
      drawFixer();
    });
    c.addEventListener('pointerup', () => {
      const d = fx.drag; fx.drag = null; if (!d) return;
      if (d.box) {
        const M = st.M, pj = fxProj(), [i0, i1] = fxIdx(), b = d.box;
        const [xa, xb] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1)], [ya, yb] = [Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
        for (let i = i0; i <= i1; i++) { if (!M.KEY[i]) continue; const x = pj.sx(M.X[i]), y = pj.sy(M.Y[i]); if (x >= xa && x <= xb && y >= ya && y <= yb) fx.sel.add(M.KEY[i]); }
        fxSelUI(); drawFixer();
      } else if (d.key && d.cur) {
        let lon = TR.geo.x2lon(d.cur.x); lon = ((lon + 540) % 360) - 180;
        st.fixes.move[d.key] = [TR.geo.y2lat(d.cur.y), lon]; applyFixes();
      } else if (d.pan && !d.moved) { fx.sel.clear(); fxSelUI(); drawFixer(); }
      else drawFixer();
    });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      const p = at(e), S = 256 * p.dpr * 2 ** fx.z, wx = fx.x + (p.px - c.width / 2) / S, wy = fx.y + (p.py - c.height / 2) / S;
      const nz = U.clamp(fx.z - e.deltaY * .0025, 1, 19), f = 2 ** (nz - fx.z);
      fx.x = wx - (wx - fx.x) / f; fx.y = wy - (wy - fx.y) / f; fx.z = nz; drawFixer();
    }, { passive: false });
    $('#fx-sel').addEventListener('click', e => { if (e.target.id === 'fx-del') fxDelete(); if (e.target.id === 'fx-clear') { fx.sel.clear(); fxSelUI(); drawFixer(); } });
    $('#fx-legs').addEventListener('change', e => {
      const i = e.target.dataset.lmode; if (i == null) return;
      const l = fx.legs[+i];
      st.fixes.mode = st.fixes.mode.filter(f => !(f.t0 >= l.t0 && f.t1 <= l.t1));
      st.fixes.mode.push({ t0: l.t0, t1: l.t1, mode: e.target.value });
      applyFixes();
    });
    $('#fx-legs').addEventListener('mouseover', e => { const r = e.target.closest('[data-leg]'); const i = r ? +r.dataset.leg : -1; if (i !== fx.hl) { fx.hl = i; drawFixer(); } });
    $('#fx-legs').addEventListener('mouseleave', () => { fx.hl = -1; drawFixer(); });
    $('#fx-legs').addEventListener('click', e => { const r = e.target.closest('[data-leg]'); if (!r || e.target.closest('select')) return; const l = fx.legs[+r.dataset.leg]; fxFit(l.i0, l.i1); drawFixer(); });
    $('#fx-rem').addEventListener('click', e => {
      const w = e.target.dataset.putback; if (!w) return;
      const [ta, tb] = dayRange(fx.day);
      if (w === 'auto') for (const x of st.M.issues) { if (x.kind === 'dropped' && x.t0 >= ta && x.t0 <= tb) st.fixes.keep[x.key] = 1; }
      else for (const k of Object.keys(st.fixes.del)) if (keyT(k) >= ta && keyT(k) <= tb) delete st.fixes.del[k];
      applyFixes();
    });
    $('#fx-reset').addEventListener('click', () => {
      const [ta, tb] = dayRange(fx.day), inDay = k => keyT(k) >= ta && keyT(k) <= tb;
      for (const o of [st.fixes.del, st.fixes.move, st.fixes.keep]) for (const k of Object.keys(o)) if (inDay(k)) delete o[k];
      st.fixes.mode = st.fixes.mode.filter(f => f.t1 < ta || f.t0 > tb);
      fx.sel.clear(); applyFixes();
    });
    const step = dir => { const D = fxDays(), i = D.indexOf(fx.day); const j = i < 0 ? 0 : U.clamp(i + dir, 0, D.length - 1); openFixer(D[j]); };
    $('#fx-prev').addEventListener('click', () => step(-1));
    $('#fx-next').addEventListener('click', () => step(1));
    $('#fx-nextiss').addEventListener('click', () => {
      const [, tb] = dayRange(fx.day), nx = realIssues().find(x => x.t0 > tb) || realIssues()[0];
      if (nx) { openFixer(TR.time.dayKey(nx.t0), false); const k = U.upper(st.M.T, nx.t0) - 1; fxFit(Math.max(0, k - 3), Math.min(st.M.n - 1, k + 4)); drawFixer(); }
    });
    window.addEventListener('keydown', e => { if ($('#dlg-fix').open && (e.key === 'Delete' || e.key === 'Backspace') && !e.target.closest('input,select')) { e.preventDefault(); fxDelete(); } });
    $('#dlg-fix').addEventListener('close', () => { seek(st.v); });
    $('#b-fix').addEventListener('click', () => { if (st.P) openFixer(TR.time.dayKey(st.P.realTime(st.v))); });
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-fixday]'); if (b) { e.stopPropagation(); openFixer(b.dataset.fixday); return; }
      const f = e.target.closest('[data-fixissue]'); if (f) { const x = realIssues()[0]; if (x) { openFixer(TR.time.dayKey(x.t0), false); const k = U.upper(st.M.T, x.t0) - 1; fxFit(Math.max(0, k - 3), Math.min(st.M.n - 1, k + 4)); drawFixer(); } }
    }, true);
    const prevOnLoad = TR.tiles.onLoad;
    TR.tiles.onLoad = () => { prevOnLoad && prevOnLoad(); if ($('#dlg-fix').open && !fx.raf) fx.raf = requestAnimationFrame(() => { fx.raf = 0; drawFixer(); }); };
  }

  /* ----- events ----- */
  function bind() {
    document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
      document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.id === 'p-' + b.dataset.tab));
    }));
    const onTl = e => { loadTimeline([...e.target.files]); e.target.value = ''; };
    $('#f-timeline').addEventListener('change', onTl); $('#f-timeline2').addEventListener('change', onTl);
    $('#f-photos').addEventListener('change', e => { importPhotos([...e.target.files]); e.target.value = ''; });
    const onAud = e => { addAudio([...e.target.files]); e.target.value = ''; };
    $('#f-audio').addEventListener('change', onAud); $('#f-audio2').addEventListener('change', onAud);
    $('#b-yt').addEventListener('click', () => {
      const D = st.P ? st.P.D : +st.S.duration, fit = st.pendingFit;
      try { TR.audio.addYouTube($('#yt-url').value.trim(), fit ? fit.v0 : st.v, fit ? fit.v1 : D); $('#yt-url').value = ''; st.pendingFit = null; refreshMusic(); }
      catch (e) { alertBox(e.message); }
    });
    $('#m-vol').addEventListener('input', e => { TR.audio.state.master = +e.target.value; $('#m-vol-v').textContent = Math.round(e.target.value * 100) + '%'; restartAudio(); });
    $('#b-play').addEventListener('click', () => st.playing ? pause() : play());
    $('#b-export').addEventListener('click', openExport);
    $('#ex-go').addEventListener('click', () => runExport(false));
    $('#ex-disk').addEventListener('click', () => runExport(true));
    $('#ex-cancel').addEventListener('click', () => st.cancel && st.cancel());
    $('#ex-done').addEventListener('click', e => {
      if (e.target.id !== 'ex-wav' || !st.lastSoundtrack) return;
      const url = URL.createObjectURL(st.lastSoundtrack()), a = document.createElement('a');
      a.href = url; a.download = 'trip-reel-soundtrack.wav'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { if (st.exporting) return; b.closest('dialog').close(); }));
    $('#dlg-export').addEventListener('cancel', e => { if (st.exporting) e.preventDefault(); });
    $('#b-geocode').addEventListener('click', geocode);
    $('#b-zone-map').addEventListener('click', openZoneMap);
    $('#b-zone-home').addEventListener('click', suggestHome);
    $('#tz-in').addEventListener('click', () => { st.tlZoom = Math.min(40, st.tlZoom * 1.6); renderTimeline(); });
    $('#tz-out').addEventListener('click', () => { st.tlZoom = Math.max(1, st.tlZoom / 1.6); renderTimeline(); });
    window.addEventListener('resize', () => { st.dirty = true; renderTimeline(); });

    // seek by clicking data-seek / data-seekt anywhere
    document.addEventListener('click', e => {
      const s = e.target.closest('[data-seek],[data-seekt]');
      if (s && st.P) { seek(s.dataset.seek != null ? +s.dataset.seek : st.P.videoTime(+s.dataset.seekt)); return; }
    });
    // places pane
    $('#areas').addEventListener('click', e => {
      const t = e.target.closest('[data-toggle]');
      if (t && !e.target.closest('input,select,button')) {
        const x = st.P.chapters[+t.dataset.toggle];
        st.open.has(x.c.key) ? st.open.delete(x.c.key) : st.open.add(x.c.key);
        seek(x.v0 + .01); renderAreas(); return;
      }
      const sg = e.target.closest('[data-song]');
      if (sg) { const x = st.P.chapters[+sg.dataset.song]; st.pendingFit = { v0: x.v0, v1: x.v1 }; $('#f-audio').click(); }
    });
    $('#areas').addEventListener('change', e => {
      const k = e.target.dataset.name || e.target.dataset.pace; if (!k) return;
      const ed = st.edits[k] || (st.edits[k] = {});
      if (e.target.dataset.name != null) { ed.name = e.target.value.trim(); renderTimeline(); refreshMusic(); st.dirty = true; renderAreas(); }
      else { const v = e.target.value; ed.skip = v === 'skip'; ed.pace = v === 'skip' ? 1 : +v; rebuildPace(); }
      save();
    });
    // photos pane
    $('#photos').addEventListener('change', e => {
      const id = e.target.dataset.cap || e.target.dataset.en || e.target.dataset.ppos; if (!id) return;
      const p = TR.photos.list.find(p => p.id === id); if (!p) return;
      if (e.target.dataset.ppos) {
        if (e.target.value === 'custom') return;
        const ev = st.P.events.find(ev => ev.items.some(it => it.p === p));
        delete p.pos; p.place = e.target.value;
        st.dirty = true; renderPhotos();
        if (ev) seek(ev.items.find(it => it.p === p).ve - .1);
      }
      else if (e.target.dataset.cap) { p.caption = e.target.value; st.dirty = true; }
      else { p.enabled = e.target.checked; rebuildPace(); }
    });
    $('#photos').addEventListener('click', e => { const id = e.target.dataset.rm; if (id) { TR.photos.remove(id); rebuildPace(); renderPhotos(); } });
    // music pane
    $('#clips').addEventListener('input', e => {
      const n = e.target.closest('[data-id]'); const f = e.target.dataset.f; if (!n || !f) return;
      const c = TR.audio.clips.find(c => c.id === n.dataset.id);
      if (f === 'loop') c.loop = e.target.checked;
      else { c[f] = Math.max(0, +e.target.value || 0); if (f === 'vol') e.target.nextElementSibling.textContent = Math.round(c.vol * 100) + '%'; }
      if (c.end < c.start + .2) c.end = c.start + .2;
      renderMusicTrack(); restartAudio();
    });
    $('#clips').addEventListener('change', e => {
      const id = e.target.dataset.fit; if (!id || !e.target.value) return;
      const c = TR.audio.clips.find(c => c.id === id);
      if (e.target.value === 'all') { c.start = 0; c.end = st.P.D; } else { const x = st.P.chapters[+e.target.value]; c.start = x.v0; c.end = x.v1; }
      refreshMusic(); restartAudio();
    });
    $('#clips').addEventListener('click', e => { const id = e.target.dataset.del; if (id) { TR.audio.remove(id); refreshMusic(); restartAudio(); } });
    // privacy pane
    $('#zones').addEventListener('input', e => {
      const id = e.target.dataset.zr; if (!id) return;
      const z = st.zones.find(z => z.id === id); z.r = +e.target.value;
      e.target.nextElementSibling.textContent = z.r >= 1000 ? (z.r / 1000).toFixed(1) + ' km' : z.r + ' m';
      save(); clearTimeout(st.zt); st.zt = setTimeout(rebuildPace, 150);
    });
    $('#zones').addEventListener('change', e => { const id = e.target.dataset.zl; if (!id) return; st.zones.find(z => z.id === id).level = e.target.value; save(); rebuildPace(); });
    $('#zones').addEventListener('click', e => { const id = e.target.dataset.zdel; if (!id) return; st.zones = st.zones.filter(z => z.id !== id); save(); renderZones(); rebuildPace(); });

    // timeline: scrub + music drags
    const scroll = $('#tl-scroll');
    const vAt = e => { const r = $('#tl-inner').getBoundingClientRect(); return (e.clientX - r.left) / pps(); };
    let drag = null;
    scroll.addEventListener('pointerdown', e => {
      if (!st.P) return;
      const clip = e.target.closest('.mclip');
      if (clip) {
        const c = TR.audio.clips.find(c => c.id === clip.dataset.clip), r = clip.getBoundingClientRect(), x = e.clientX - r.left;
        drag = { c, mode: x < 8 ? 'l' : x > r.width - 8 ? 'r' : 'm', x0: e.clientX, o: { start: c.start, end: c.end, offset: +c.offset }, moved: false };
        st.selClip = c.id;
      } else if (e.target.closest('.blk')) { const x = st.P.chapters[+e.target.closest('.blk').dataset.area]; seek(x.v0 + .01); drag = { scrub: true }; }
      else if (e.target.closest('.pt')) return;
      else { drag = { scrub: true }; seek(vAt(e)); }
      scroll.setPointerCapture(e.pointerId);
    });
    const snap = v => {
      const k = pps(), cands = [0, st.P.D, st.v, ...st.P.chapters.flatMap(x => [x.v0, x.v1])];
      for (const c of cands) if (Math.abs(c - v) * k < 7) return c;
      return v;
    };
    scroll.addEventListener('pointermove', e => {
      if (!drag) return;
      if (drag.scrub) { seek(vAt(e)); return; }
      const { c, o } = drag, dv = (e.clientX - drag.x0) / pps(), D = st.P.D;
      if (Math.abs(e.clientX - drag.x0) > 2) drag.moved = true;
      if (drag.mode === 'm') { const len = o.end - o.start; c.start = U.clamp(snap(o.start + dv), 0, D - len); c.end = c.start + len; }
      else if (drag.mode === 'l') { c.start = U.clamp(snap(o.start + dv), Math.max(0, o.start - o.offset), c.end - .3); c.offset = Math.max(0, o.offset + (c.start - o.start)); }
      else { let maxE = D; if (!c.loop && c.songDur) maxE = Math.min(D, c.start + c.songDur - c.offset); c.end = U.clamp(snap(o.end + dv), c.start + .3, maxE); }
      renderMusicTrack(); refreshMusic(false);
    });
    scroll.addEventListener('pointerup', () => {
      if (drag && drag.c) {
        if (!drag.moved) { document.querySelector('[data-tab="music"]').click(); const n = document.querySelector(`.clip[data-id="${drag.c.id}"]`); n && n.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
        renderMusicTrack(); restartAudio();
      }
      drag = null;
    });

    // drag & drop anywhere
    const drop = $('#drop');
    window.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('hot'); });
    window.addEventListener('dragleave', e => { if (!e.relatedTarget) drop.classList.remove('hot'); });
    window.addEventListener('drop', e => {
      e.preventDefault(); drop.classList.remove('hot');
      const files = [...e.dataTransfer.files]; if (!files.length) return;
      const audio = files.filter(f => /^audio\//.test(f.type) || /\.(mp3|m4a|wav|ogg|flac)$/i.test(f.name));
      const rest = files.filter(f => !audio.includes(f));
      if (audio.length) addAudio(audio);
      if (rest.some(f => /\.json$/i.test(f.name) || /\.zip$/i.test(f.name))) loadTimeline(rest);
      else if (rest.length) importPhotos(rest);
    });
    // keyboard
    window.addEventListener('keydown', e => {
      if (e.target.closest('input,select,textarea') || !st.P) return;
      if (e.code === 'Space') { e.preventDefault(); st.playing ? pause() : play(); }
      else if (e.code === 'ArrowRight') seek(st.v + (e.shiftKey ? 5 : 1));
      else if (e.code === 'ArrowLeft') seek(st.v - (e.shiftKey ? 5 : 1));
      else if (e.code === 'Home') seek(0);
    });
    zoneMapEvents();
    fixerEvents();
    document.addEventListener('change', async e => {
      if (e.target.id !== 'f-avatar' || !e.target.files[0]) return;
      const f = e.target.files[0]; e.target.value = '';
      try { await setAvatarFromBlob(f, f.name); $('#av-hint').textContent = 'Looking good. Change the size with “Marker size”.'; }
      catch (err) { $('#av-hint').innerHTML = '<span class="bad">Couldn’t open that picture.</span>'; }
    });

    // drag a photo card in the preview to place it
    const toCanvas = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
    const cardAt = p => { const cs = (st.scene && st.scene._cards) || []; for (let i = cs.length - 1; i >= 0; i--) { const c = cs[i]; if (p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h) return c; } return null; };
    let pdrag = null;
    cv.addEventListener('pointerdown', e => {
      const p = toCanvas(e), c = cardAt(p); if (!c) return;
      if (st.playing) pause();
      cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing';
      pdrag = { c, dx: p.x - (c.x + c.w / 2), dy: p.y - (c.y + c.h / 2), moved: false };
    });
    cv.addEventListener('pointermove', e => {
      const p = toCanvas(e);
      if (!pdrag) { cv.style.cursor = cardAt(p) ? 'grab' : ''; return; }
      pdrag.moved = true;
      const fx = U.clamp((p.x - pdrag.dx) / cv.width, 0, 1), fy = U.clamp((p.y - pdrag.dy) / cv.height, 0, 1);
      // move only the photo on top, so a stack can be pulled apart
      pdrag.c.it.p.pos = { fx, fy }; delete pdrag.c.it.p.place;
      st.dirty = true;
    });
    const endDrag = () => { if (!pdrag) return; cv.style.cursor = 'grab'; if (pdrag.moved) renderPhotos(); pdrag = null; };
    cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);
  }

  function init() {
    buildControls($('#ctl-video'), VIDEO);
    buildControls($('#ctl-photos'), PHOTO);
    buildControls($('#ctl-privacy'), PRIV);
    deriveRes();
    loadAvatar();
    bind(); renderZones(); refreshMusic();
    if (location.protocol === 'file:') $('#yt-url').placeholder = 'Paste a YouTube link (needs the launcher)';
    requestAnimationFrame(loop);
  }

  return { init, refreshMusic, st, loadTimeline, importPhotos, seek };
})();
TR.app.init();
