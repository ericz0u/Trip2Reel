/* ---------- photos: import, EXIF time/GPS, bitmaps ---------- */
TR.photos = (() => {
  const list = [];
  const IMG = /\.(jpe?g|png|webp|heic|heif|avif|gif)$/i;
  const bmpCache = new Map(); // id -> {bmp, p, used}
  const MAXB = 14;

  function parseExifDate(s) {
    if (!s) return null;
    if (s instanceof Date) return Date.UTC(s.getFullYear(), s.getMonth(), s.getDate(), s.getHours(), s.getMinutes(), s.getSeconds());
    const m = String(s).match(/(\d{4})[:\-](\d\d)[:\-](\d\d)[ T](\d\d):(\d\d):?(\d\d)?/);
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null;
  }
  const offMin = s => { const m = /([+-])(\d\d):?(\d\d)/.exec(s || ''); return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : null; };

  function timeFromName(name) {
    const base = name.split('/').pop();
    const m = base.match(/(20\d\d)[-_]?(\d\d)[-_]?(\d\d)[ _\-T]?(\d\d)[.\-_:]?(\d\d)[.\-_:]?(\d\d)/);
    if (!m) return null;
    const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    if (isNaN(naive)) return null;
    return /^PXL_/i.test(base) ? { utc: naive, src: 'file name (UTC)' } : { naive, src: 'file name' };
  }

  async function readMeta(buf, name, fileDate) {
    const r = { name, gps: null, utc: null, naive: null, src: 'none' };
    try {
      const ex = await exifr.parse(buf, { reviveValues: false, tiff: true, exif: true, gps: true, xmp: false, icc: false, iptc: false, jfif: false, ihdr: false, mergeOutput: true });
      if (ex) {
        const dto = ex.DateTimeOriginal || ex.CreateDate || ex.DateTimeDigitized || ex.ModifyDate || ex.DateTime;
        const off = offMin(ex.OffsetTimeOriginal || ex.OffsetTimeDigitized || ex.OffsetTime);
        const naive = parseExifDate(dto);
        if (naive != null && off != null) { r.utc = naive - off * 60000; r.src = 'camera (with time zone)'; }
        else if (ex.GPSDateStamp && ex.GPSTimeStamp != null) {
          const d = String(ex.GPSDateStamp).match(/(\d{4})\D(\d\d)\D(\d\d)/);
          let ts = ex.GPSTimeStamp; if (typeof ts === 'string') ts = ts.split(/[:,\s]+/).map(Number);
          if (d && Array.isArray(ts)) { r.utc = Date.UTC(+d[1], +d[2] - 1, +d[3], ts[0] | 0, ts[1] | 0, Math.floor(ts[2] || 0)); r.src = 'GPS clock (UTC)'; }
        }
        if (r.utc == null && naive != null) { r.naive = naive; r.src = 'camera clock'; }
        r.orient = ex.Orientation;
      }
    } catch (e) { /* no EXIF */ }
    try { const g = await exifr.gps(buf); if (g && isFinite(g.latitude) && isFinite(g.longitude) && (g.latitude || g.longitude)) r.gps = { lat: g.latitude, lon: g.longitude }; } catch (e) { }
    if (r.utc == null && r.naive == null) {
      const fn = timeFromName(name);
      if (fn) { r.utc = fn.utc ?? null; r.naive = fn.naive ?? null; r.src = fn.src; }
      else if (fileDate) { r.utc = +fileDate; r.src = 'file date (unreliable)'; }
    }
    return r;
  }

  // HEIC/HEIF: Safari decodes natively; elsewhere use the bundled libheif (1.23, reads iOS 18+ photos)
  async function isHeifBytes(blob) {
    const h = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const s = String.fromCharCode(...h.slice(4, 12));
    return s.startsWith('ftyp') && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif)$/.test(s.slice(4, 8));
  }
  async function decode(blob, name) {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
    catch (e) {
      if (!/\.hei[cf]$/i.test(name) && !(await isHeifBytes(blob))) throw e;
      if (typeof HeicTo === 'undefined') throw new Error('HEIC decoder unavailable');
      try { return await HeicTo({ blob, type: 'bitmap' }); }
      catch (e2) { throw new Error('could not decode this HEIC photo (' + (e2.message || e2) + ')'); }
    }
  }

  function scaleTo(bmp, max) {
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return c;
  }
  const toBlob = (c, q) => c.convertToBlob ? c.convertToBlob({ type: 'image/jpeg', quality: q }) : new Promise(r => c.toBlob(r, 'image/jpeg', q));

  async function addOne(buf, name, fileDate, mime) {
    const meta = await readMeta(buf, name, fileDate);
    const ext = name.split('.').pop().toLowerCase();
    const type = mime || ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', gif: 'image/gif' }[ext] || 'application/octet-stream');
    const bmp = await decode(new Blob([buf], { type }), name);
    const big = scaleTo(bmp, 2048), th = scaleTo(bmp, 192);
    const ph = {
      id: TR.u.uid(), name: name.split('/').pop(), w: bmp.width, h: bmp.height,
      blob: await toBlob(big, .9), thumbBlob: await toBlob(th, .8),
      thumb: await createImageBitmap(th), ...meta, name: name.split('/').pop(),
      caption: '', enabled: true, rot: (Math.random() - .5) * .09,
    };
    bmp.close && bmp.close();
    ph.thumbUrl = URL.createObjectURL(ph.thumbBlob);
    list.push(ph);
    return ph;
  }

  // files: FileList/array of File (zips or images). onProgress(done,total,name)
  async function importFiles(files, onProgress) {
    const jobs = [];
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) {
        const zip = await JSZip.loadAsync(f);
        zip.forEach((path, entry) => {
          if (entry.dir || !IMG.test(path) || /(^|\/)(__MACOSX|\.)/.test(path)) return;
          jobs.push({ name: path, date: entry.date, get: () => entry.async('arraybuffer') });
        });
      } else if (IMG.test(f.name)) jobs.push({ name: f.name, date: f.lastModified, mime: f.type, get: () => f.arrayBuffer() });
    }
    const errors = []; let done = 0;
    const known = new Set(list.map(p => p.name + p.w));
    for (const j of jobs) {
      try {
        const buf = await j.get();
        const ph = await addOne(buf, j.name, j.date, j.mime);
        if (known.has(ph.name + ph.w)) { list.pop(); } // duplicate import
      } catch (e) { errors.push(j.name.split('/').pop() + ': ' + (e.message || e)); }
      onProgress && onProgress(++done, jobs.length, j.name);
    }
    list.sort((a, b) => (a.utc ?? a.naive ?? 0) - (b.utc ?? b.naive ?? 0));
    return { added: jobs.length - errors.length, errors };
  }

  // assign real times + world positions against the current track
  function locate(M, S, zones) {
    const shift = (+S.photoShift || 0) * 36e5;
    for (const p of list) {
      let t = p.utc != null ? p.utc : p.naive != null ? TR.time.resolveNaive(p.naive) : null;
      p.t = t == null ? null : t + shift;
      p.inRange = p.t != null && M.n > 0 && p.t >= M.t0 && p.t <= M.t1;
      if (!p.inRange) continue;
      const tp = TR.model.posAt(M, p.t);
      if (S.photoGps && p.gps) {
        let x = TR.geo.lon2x(p.gps.lon); x += Math.round(tp.x - x);
        p.px = x; p.py = TR.geo.lat2y(p.gps.lat);
      } else { p.px = tp.x; p.py = tp.y; }
      // never point at a location inside a privacy zone
      for (const z of zones) {
        const dx = p.px - (z.x + Math.round(p.px - z.x)), dy = p.py - z.y;
        if (dx * dx + dy * dy < z.rw * z.rw) { p.px = z.x + Math.round(p.px - z.x); p.py = z.y; p.private = true; break; }
      }
    }
  }

  function groups(S) {
    const gap = +(S.photoGroupMin ?? 20) * 60000, out = [];
    const L = list.filter(p => p.enabled && p.inRange).sort((a, b) => a.t - b.t);
    for (const p of L) {
      const g = out[out.length - 1];
      if (g && p.t - g.last < gap && g.items.length < 6 && Math.hypot(p.px - g.items[0].px, p.py - g.items[0].py) < 3e-5) { g.items.push(p); g.last = p.t; }
      else out.push({ t: p.t, last: p.t, items: [p] });
    }
    return out;
  }

  function getBitmap(p) {
    const e = bmpCache.get(p.id);
    if (e) { e.used = performance.now(); return e.bmp; }
    load(p);
    return null;
  }
  function load(p) {
    let e = bmpCache.get(p.id);
    if (e) return e.p;
    e = { bmp: null, used: performance.now() };
    e.p = createImageBitmap(p.blob).then(b => { e.bmp = b; TR.photos.onLoad && TR.photos.onLoad(); return b; });
    bmpCache.set(p.id, e);
    if (bmpCache.size > MAXB) {
      const old = [...bmpCache.entries()].filter(([, x]) => x.bmp).sort((a, b) => a[1].used - b[1].used);
      for (const [k, x] of old.slice(0, bmpCache.size - MAXB)) { x.bmp.close(); bmpCache.delete(k); }
    }
    return e.p;
  }
  function remove(id) {
    const i = list.findIndex(p => p.id === id);
    if (i >= 0) { URL.revokeObjectURL(list[i].thumbUrl); list.splice(i, 1); }
  }
  function clear() { while (list.length) remove(list[0].id); }

  return { list, importFiles, locate, groups, getBitmap, load, remove, clear, onLoad: null };
})();
