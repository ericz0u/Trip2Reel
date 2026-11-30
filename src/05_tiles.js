/* ---------- raster tile cache + drawing ---------- */
TR.tiles = (() => {
  const CARTO = '© OpenStreetMap contributors © CARTO';
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  const EATTR = 'Map © Esri, HERE, Garmin, © OpenStreetMap contributors';
  const carto = (style, name, bg, dark) => ({ name: name + ' (CARTO, free key)', url: 'https://basemaps.cartocdn.com/rastertiles/' + style + '/{z}/{x}/{y}{r}.png?key={key}', max: 20, retina: true, attr: CARTO, bg, dark, needsKey: true });
  const P = {
    esri_street: { name: 'Street map (Esri)', url: ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}', max: 19, attr: EATTR, bg: '#f3f1ea', dark: false },
    esri_topo: { name: 'Topographic (Esri)', url: ESRI + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', max: 19, attr: EATTR, bg: '#eef0e6', dark: false },
    esri_light: { name: 'Light grey (Esri)', url: ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', max: 16, attr: 'Map © Esri, HERE, Garmin, © OpenStreetMap contributors', bg: '#e8e8e8', dark: false, overlay: 'esri_light_ref' },
    esri_dark: { name: 'Dark grey (Esri)', url: ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', max: 16, attr: 'Map © Esri, HERE, Garmin, © OpenStreetMap contributors', bg: '#262626', dark: true, overlay: 'esri_dark_ref' },
    satellite: { name: 'Satellite (Esri)', url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', max: 19, attr: 'Imagery © Esri, Maxar, Earthstar Geographics', bg: '#1b2a33', dark: true },
    satellite_labels: { name: 'Satellite with labels (Esri)', url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', max: 19, attr: 'Imagery © Esri, Maxar, Earthstar Geographics', bg: '#1b2a33', dark: true, overlay: 'esri_places' },
    voyager: carto('voyager', 'Voyager', '#f2efe9', false),
    voyager_nolabels: carto('voyager_nolabels', 'Voyager, no labels', '#f2efe9', false),
    positron: carto('light_all', 'Positron', '#fafaf8', false),
    dark: carto('dark_all', 'Dark Matter', '#0e0e10', true),
    blank: { name: 'Plain (offline)', url: '', max: 22, attr: '', bg: '#dfe6ec', dark: false },
    // label overlays (not listed in the menu)
    esri_light_ref: { hidden: true, url: ESRI + 'Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', max: 16 },
    esri_dark_ref: { hidden: true, url: ESRI + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', max: 16 },
    esri_places: { hidden: true, url: ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', max: 19 },
  };
  let key = '';
  const cache = new Map(); // key -> {img, st: 0 loading 1 ok 2 err, used}
  let onLoad = null, inflight = 0, errors = 0, loaded = 0;
  const MAX = 1400;

  function url(p, z, x, y, retina) {
    const s = p.sub ? p.sub[(x + y) % p.sub.length] : '';
    return p.url.replace('{s}', s).replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{r}', retina ? '@2x' : '').replace('{key}', encodeURIComponent(key));
  }
  function get(pid, z, x, y, retina, load = true) {
    const key = pid + (retina ? '@' : '/') + z + '/' + x + '/' + y;
    let e = cache.get(key);
    if (e) { e.used = performance.now(); return e; }
    if (!load) return null;
    const p = P[pid];
    e = { img: new Image(), st: 0, used: performance.now(), key };
    e.img.crossOrigin = 'anonymous';
    e.img.decoding = 'async';
    e.p = new Promise(res => {
      e.img.onload = () => { e.st = 1; inflight--; loaded++; res(); onLoad && onLoad(); };
      e.img.onerror = () => { e.st = 2; inflight--; errors++; res(); };
    });
    inflight++;
    e.img.src = url(p, z, x, y, retina);
    cache.set(key, e);
    if (cache.size > MAX) evict();
    return e;
  }
  function evict() {
    const arr = [...cache.values()].filter(e => e.st !== 0).sort((a, b) => a.used - b.used);
    for (let i = 0; i < arr.length && cache.size > MAX * .8; i++) cache.delete(arr[i].key);
  }

  // compute visible tiles for camera; returns plan used by draw/ensure
  function plan(pid, W, H, cam, pr) {
    const p = P[pid];
    if (!p.url) return { p, tiles: [] };
    const retina = p.retina && pr >= 1.35;
    const img = retina ? 512 : 256;
    let tz = Math.round(cam.z + Math.log2(256 * pr / img));
    tz = Math.max(0, Math.min(p.max, tz));
    const n = 2 ** tz, S = 256 * pr * 2 ** cam.z, ts = S / n;
    const x0 = cam.x * n - W / 2 / ts, y0 = cam.y * n - H / 2 / ts;
    const tiles = [];
    for (let ty = Math.floor(y0); ty < y0 + H / ts; ty++) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(x0); tx < x0 + W / ts; tx++) {
        tiles.push({ z: tz, x: ((tx % n) + n) % n, y: ty, dx: (tx - x0) * ts, dy: (ty - y0) * ts, ts });
      }
    }
    return { p, pid, tiles, retina };
  }

  function draw(ctx, W, H, cam, pr, pid, load = true) {
    const p = P[pid] || P.esri_street;
    ctx.fillStyle = p.bg; ctx.fillRect(0, 0, W, H);
    if (!p.url) { drawGraticule(ctx, W, H, cam, pr); return 1; }
    let cover = layer(ctx, W, H, cam, pr, pid, load);
    if (p.overlay) cover = Math.min(cover, layer(ctx, W, H, cam, pr, p.overlay, load));
    return cover;
  }
  function layer(ctx, W, H, cam, pr, pid, load) {
    const pl = plan(pid, W, H, cam, pr);
    let missing = 0;
    pl.tiles.sort((a, b) => Math.hypot(a.dx + a.ts / 2 - W / 2, a.dy + a.ts / 2 - H / 2) - Math.hypot(b.dx + b.ts / 2 - W / 2, b.dy + b.ts / 2 - H / 2));
    for (const t of pl.tiles) {
      const e = get(pid, t.z, t.x, t.y, pl.retina, load);
      const ov = .5; // overlap to hide seams
      if (e && e.st === 1) { ctx.drawImage(e.img, t.dx - ov, t.dy - ov, t.ts + ov * 2, t.ts + ov * 2); continue; }
      if (e && e.st === 2) continue; // failed tile: leave background
      missing++;
      // fallback to a loaded ancestor
      for (let up = 1; up <= 6 && t.z - up >= 0; up++) {
        const f = 2 ** up, a = get(pid, t.z - up, t.x >> up, t.y >> up, pl.retina, false);
        if (a && a.st === 1) {
          const sz = a.img.naturalWidth / f, sx = (t.x % f) * sz, sy = (t.y % f) * sz;
          ctx.drawImage(a.img, sx, sy, sz, sz, t.dx - ov, t.dy - ov, t.ts + ov * 2, t.ts + ov * 2);
          break;
        }
      }
    }
    return 1 - missing / Math.max(1, pl.tiles.length);
  }

  function drawGraticule(ctx, W, H, cam, pr) {
    const S = 256 * pr * 2 ** cam.z;
    const step = Math.pow(10, Math.floor(Math.log10(360 * 300 / S)));
    ctx.strokeStyle = 'rgba(40,60,80,.12)'; ctx.lineWidth = 1;
    ctx.beginPath();
    const lonL = TR.geo.x2lon(cam.x - W / 2 / S), lonR = TR.geo.x2lon(cam.x + W / 2 / S);
    for (let lo = Math.floor(lonL / step) * step; lo <= lonR; lo += step) { const x = (TR.geo.lon2x(lo) - cam.x) * S + W / 2; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    const latT = TR.geo.y2lat(cam.y - H / 2 / S), latB = TR.geo.y2lat(cam.y + H / 2 / S);
    for (let la = Math.floor(latB / step) * step; la <= latT; la += step) { const y = (TR.geo.lat2y(la) - cam.y) * S + H / 2; ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  }

  // wait until all tiles for a camera are loaded (export)
  async function ensure(W, H, cam, pr, pid, timeout = 20000) {
    const ps = [];
    for (const id of [pid, P[pid] && P[pid].overlay].filter(Boolean)) {
      const pl = plan(id, W, H, cam, pr);
      for (const t of pl.tiles) { const e = get(id, t.z, t.x, t.y, pl.retina); if (e.st === 0) ps.push(e.p); }
    }
    if (!ps.length) return true;
    let to; const timer = new Promise(r => to = setTimeout(r, timeout));
    await Promise.race([Promise.all(ps), timer]); clearTimeout(to);
    return true;
  }

  function setKey(k) { if (k !== key) { key = k; for (const id of [...cache.keys()]) if (P[id.split(/[@/]/)[0]]?.needsKey) cache.delete(id); } }
  return { P, draw, ensure, setKey, get key() { return key; }, set onLoad(f) { onLoad = f; }, get inflight() { return inflight; }, get errors() { return errors; }, get loaded() { return loaded; }, clear: () => cache.clear() };
})();
