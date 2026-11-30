/* ---------- frame renderer (shared by preview and export) ---------- */
TR.render = (() => {
  const U = TR.u, G = TR.geo, MI = TR.MODE_INFO;
  const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const EMOJI = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }

  function zonesScreen(scene, cam, Sc, W, H) {
    return scene.zones.map(z => {
      const x = z.x + Math.round(cam.x - z.x);
      return { sx: (x - cam.x) * Sc + W / 2, sy: (z.y - cam.y) * Sc + H / 2, r: z.rw * Sc, z };
    });
  }
  function inZones(scene, x, y) {
    for (const z of scene.zones) { const dx = x - (z.x + Math.round(x - z.x)), dy = y - z.y; if (dx * dx + dy * dy < z.rw * z.rw) return true; }
    return false;
  }

  function frame(ctx, W, H, v, scene, opt = {}) {
    const { M, P, S } = scene;
    const uiS = Math.min(W, H) / 1080, pr = uiS * (+S.labelScale || 1);
    const t = P.realTime(v);
    const pos = TR.model.posAt(M, t);
    const cam = { ...scene.cam.at(v) };
    let Sc = 256 * pr * 2 ** cam.z;
    const hidden = inZones(scene, pos.x, pos.y);
    // keep the marker comfortably on screen
    if (S.style !== 'fixed' && !hidden && v > P.introEnd && v < P.outroStart) {
      const mx = (pos.x - cam.x) * Sc, my = (pos.y - cam.y) * Sc, lx = W * .36, ly = H * .34;
      if (mx > lx) cam.x += (mx - lx) / Sc; else if (mx < -lx) cam.x += (mx + lx) / Sc;
      if (my > ly) cam.y += (my - ly) / Sc; else if (my < -ly) cam.y += (my + ly) / Sc;
    }
    // photos: decide where the card goes, then slide the map so the route stays in the open
    scene._cards = [];
    const act = activePhotos(scene, v);
    for (const a of act) {
      a.lay = layout(a.e, scene, W, H, uiS);
      // the card the viewer is looking at right now decides where the map makes room
      let li = 0; a.e.items.forEach((it, i) => { if (v >= it.vs) li = i; });
      a.rect = a.lay.rects[li];
    }
    const lead = act.reduce((b, a) => (!b || a.k > b.k ? a : b), null);
    if (lead && S.photoMakeRoom !== false && S.style === 'follow' && !hidden && S.photoStyle !== 'center') {
      const r = lead.rect, m = Math.min(W, H) * .06;
      const mx = (pos.x - cam.x) * Sc + W / 2, my = (pos.y - cam.y) * Sc + H / 2;
      if (mx > r.x - m && mx < r.x + r.w + m && my > r.y - m && my < r.y + r.h + m) {
        const strips = [
          { a: r.x * H, x: r.x / 2, y: null }, { a: (W - r.x - r.w) * H, x: (r.x + r.w + W) / 2, y: null },
          { a: r.y * W, x: null, y: r.y / 2 }, { a: (H - r.y - r.h) * W, x: null, y: (r.y + r.h + H) / 2 },
        ].sort((p, q) => q.a - p.a)[0];
        const tx = strips.x ?? U.clamp(mx, W * .25, W * .75), ty = strips.y ?? U.clamp(my, H * .28, H * .72);
        const k = U.smooth(lead.k);
        cam.x -= (tx - mx) * k / Sc; cam.y -= (ty - my) * k / Sc;
      }
    }
    scene._lastCam = cam;
    const prov = TR.tiles.P[S.mapStyle] || TR.tiles.P.esri_street;
    const cover = TR.tiles.draw(ctx, W, H, cam, pr, S.mapStyle, opt.load !== false);
    if (+S.mapFade > 0) { ctx.fillStyle = prov.dark ? `rgba(0,0,0,${S.mapFade})` : `rgba(255,255,255,${S.mapFade})`; ctx.fillRect(0, 0, W, H); }

    const proj = (x, y) => [(x - cam.x) * Sc + W / 2, (y - cam.y) * Sc + H / 2];
    scene._wx = lon => { const x = G.lon2x(lon); return x + Math.round(cam.x - x); };
    const zs = zonesScreen(scene, cam, Sc, W, H);

    // privacy clip for everything drawn on the map
    ctx.save();
    if (zs.length) {
      ctx.beginPath(); ctx.rect(0, 0, W, H);
      for (const z of zs) { ctx.moveTo(z.sx + z.r, z.sy); ctx.arc(z.sx, z.sy, z.r, 0, Math.PI * 2, true); }
      ctx.clip('evenodd');
    }
    if (M.n > 1) drawTrail(ctx, scene, v, t, pos, cam, Sc, W, H, uiS, prov);
    if (S.stopDots && cam.z > 9) drawStops(ctx, scene, t, proj, W, H, uiS);
    if (S.keepPins) drawPins(ctx, scene, v, proj, W, H, uiS, cam);
    ctx.restore();

    if (S.zoneStyle === 'soft') for (const z of zs) {
      const g = ctx.createRadialGradient(z.sx, z.sy, z.r * .2, z.sx, z.sy, z.r);
      g.addColorStop(0, prov.dark ? 'rgba(20,24,32,.55)' : 'rgba(255,255,255,.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(z.sx, z.sy, z.r, 0, 7); ctx.fill();
    }

    if (!hidden && M.n && v >= P.introEnd * .6) drawMarker(ctx, scene, pos, proj, uiS, v);
    drawPhotos(ctx, scene, act, v, proj, W, H, uiS);
    drawHUD(ctx, scene, v, t, pos, W, H, uiS, prov);
    return cover;
  }

  function trailColor(S, mode, prov) {
    if (mode === 'flight' || mode === 'gap') return prov.dark ? 'rgba(255,255,255,.9)' : 'rgba(40,44,56,.85)';
    return S.colorByMode ? MI[mode].color : S.trailColor;
  }

  function drawTrail(ctx, scene, v, t, pos, cam, Sc, W, H, uiS, prov) {
    const { M, P, S } = scene;
    const { X, Y, PM, chunks, CH } = M;
    const kEnd = pos.k;
    const lw = 4.2 * uiS * (+S.trailWidth || 1);
    const tailStart = S.trail === 'full' ? 0 : TR.model.posAt(M, P.realTime(Math.max(0, v - (+S.tailSec || 6)))).k;
    const passes = [];
    if (S.trail === 'fade' && tailStart > 0) passes.push({ from: 0, to: tailStart, alpha: .38, head: false });
    passes.push({ from: S.trail === 'full' ? 0 : tailStart, to: kEnd, alpha: 1, head: true });
    const mg = 60 * uiS / Sc;
    const offX = cam.x - W / 2 / Sc, offY = cam.y - H / 2 / Sc, offX2 = cam.x + W / 2 / Sc, offY2 = cam.y + H / 2 / Sc;
    const vis = c => !(c[2] < offX - mg || c[0] > offX2 + mg || c[3] < offY - mg || c[1] > offY2 + mg);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const ps of passes) {
      for (const layer of ['case', 'color']) {
        ctx.globalAlpha = ps.alpha;
        let curKey = null, open = false, pen = false, lx = 0, ly = 0;
        const style = mode => {
          const dashed = mode === 'flight' || mode === 'gap';
          const key = layer === 'case' ? (dashed ? 'cd' : 'cs') : mode;
          if (key === curKey) return;
          if (open) ctx.stroke();
          ctx.beginPath(); open = true; curKey = key; pen = false;
          if (layer === 'case') { ctx.strokeStyle = prov.dark ? 'rgba(0,0,0,.55)' : 'rgba(20,24,32,.35)'; ctx.lineWidth = (dashed ? lw * .7 : lw) + 3.2 * uiS; }
          else { ctx.strokeStyle = trailColor(S, mode, prov); ctx.lineWidth = dashed ? lw * .7 : lw; }
          ctx.setLineDash(dashed ? [lw * 1.6, lw * 1.6] : []);
        };
        const pt = (x, y, force) => {
          const sx = (x - cam.x) * Sc + W / 2, sy = (y - cam.y) * Sc + H / 2;
          if (!pen) { ctx.moveTo(sx, sy); pen = true; lx = sx; ly = sy; return; }
          if (!force && Math.abs(sx - lx) < .8 && Math.abs(sy - ly) < .8) return;
          ctx.lineTo(sx, sy); lx = sx; ly = sy;
        };
        const c0 = Math.floor(ps.from / CH), c1 = Math.min(chunks.length - 1, Math.floor(ps.to / CH));
        for (let c = c0; c <= c1; c++) {
          if (!vis(chunks[c])) { pen = false; continue; }
          const s = Math.max(ps.from, c * CH), e = Math.min(ps.to - 1, c * CH + CH - 1);
          for (let i = s; i <= e; i++) {
            const mode = TR.MODES[PM[i]];
            if (mode === 'stop') { pen = false; continue; }
            style(mode);
            pt(X[i], Y[i], false);
            pt(X[i + 1], Y[i + 1], i + 1 === ps.to);
          }
        }
        if (ps.head && kEnd < M.n - 1) {
          const mode = TR.MODES[PM[kEnd]];
          if (mode !== 'stop') { style(mode); if (!pen) pt(X[kEnd], Y[kEnd], true); pt(pos.x, pos.y, true); }
        }
        if (open) ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawStops(ctx, scene, t, proj, W, H, uiS) {
    const r = 4 * uiS;
    ctx.lineWidth = 2 * uiS; ctx.strokeStyle = 'rgba(20,24,32,.7)'; ctx.fillStyle = '#fff';
    for (const s of scene.M.stops) {
      if (s.t0 > t) break;
      if (s.min < 20) continue;
      const [x, y] = proj(scene._wx(s.lon), G.lat2y(s.lat));
      if (x < -10 || y < -10 || x > W + 10 || y > H + 10) continue;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
    }
  }

  function drawPins(ctx, scene, v, proj, W, H, uiS, cam) {
    if (cam.z < 4) return;
    const r = 15 * uiS;
    for (const e of scene.P.events) {
      if (e.v1 > v) break;
      for (const it of e.items.slice(0, 1)) {
        const ph = it.p; if (!ph.thumb) continue;
        let [x, y] = proj(ph.px + Math.round(cam.x - ph.px), ph.py);
        if (x < -r || y < -r || x > W + r || y > H + r) continue;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 6 * uiS;
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, r + 2.5 * uiS, 0, 7); ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.clip();
        const tw = ph.thumb.width, th = ph.thumb.height, s = Math.max(2 * r / tw, 2 * r / th);
        ctx.drawImage(ph.thumb, x - tw * s / 2, y - th * s / 2, tw * s, th * s);
        ctx.restore();
      }
    }
  }

  function drawPlane(ctx, x, y, ang, s, fill, stroke) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang); ctx.scale(s, s);
    ctx.beginPath();
    // pointing up (−y)
    ctx.moveTo(0, -12); ctx.bezierCurveTo(1.6, -12, 1.8, -9, 1.8, -6.5);
    ctx.lineTo(1.8, -2.5); ctx.lineTo(11, 3); ctx.lineTo(11, 5.2); ctx.lineTo(1.8, 2.6);
    ctx.lineTo(1.6, 8); ctx.lineTo(4.6, 10.4); ctx.lineTo(4.6, 12); ctx.lineTo(0, 10.9);
    ctx.lineTo(-4.6, 12); ctx.lineTo(-4.6, 10.4); ctx.lineTo(-1.6, 8); ctx.lineTo(-1.8, 2.6);
    ctx.lineTo(-11, 5.2); ctx.lineTo(-11, 3); ctx.lineTo(-1.8, -2.5); ctx.lineTo(-1.8, -6.5);
    ctx.bezierCurveTo(-1.8, -9, -1.6, -12, 0, -12); ctx.closePath();
    ctx.lineJoin = 'round'; ctx.lineWidth = 1.6; ctx.strokeStyle = stroke; ctx.stroke(); ctx.fillStyle = fill; ctx.fill();
    ctx.restore();
  }

  function drawMarker(ctx, scene, pos, proj, uiS, v) {
    const { M, S } = scene;
    const k = pos.k, mode = TR.MODES[M.PM[k]] || 'stop';
    const [x, y] = proj(pos.x, pos.y);
    const k2 = Math.min(M.n - 1, k + 1);
    const [x2, y2] = proj(M.X[k2], M.Y[k2]), [x1, y1] = proj(M.X[k], M.Y[k]);
    const col = MI[mode].color;
    if (S.marker === 'avatar' && scene.avatar && !(mode === 'flight' && S.avatarPlane)) { drawAvatar(ctx, scene, x, y, mode, uiS, v, Math.atan2(y2 - y1, x2 - x1)); return; }
    if (mode === 'flight') {
      const ang = Math.atan2(y2 - y1, x2 - x1) + Math.PI / 2;
      drawPlane(ctx, x, y, ang, 1.9 * uiS * (+S.markerSize || 1), '#fff', 'rgba(15,18,26,.85)');
      return;
    }
    const pulse = .5 + .5 * Math.sin(v * 4);
    const R = (S.marker === 'dot' ? 9 : 18) * uiS * (+S.markerSize || 1);
    ctx.fillStyle = (mode === 'stop' ? '#ff5a4e' : col) + '44';
    ctx.beginPath(); ctx.arc(x, y, R * (1.5 + .35 * pulse), 0, 7); ctx.fill();
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 8 * uiS; ctx.shadowOffsetY = 2 * uiS;
    if (S.marker === 'dot' || mode === 'stop' || mode === 'other' || mode === 'gap') {
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, R * (S.marker === 'dot' ? 1.35 : .72), 0, 7); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = mode === 'stop' || mode === 'gap' ? '#ff5a4e' : col; ctx.beginPath(); ctx.arc(x, y, R * (S.marker === 'dot' ? 1 : .5), 0, 7); ctx.fill();
    } else {
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.lineWidth = 3.5 * uiS; ctx.strokeStyle = col; ctx.beginPath(); ctx.arc(x, y, R - 1.75 * uiS, 0, 7); ctx.stroke();
      ctx.font = `${Math.round(R * 1.05)}px ${EMOJI}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#000';
      ctx.fillText(MI[mode].icon, x, y + R * .06);
    }
    ctx.restore();
  }

  // the user's own picture as the position marker
  function drawAvatar(ctx, scene, x, y, mode, uiS, v, heading) {
    const S = scene.S, img = scene.avatar, shape = S.avatarShape || 'circle';
    const R = 30 * uiS * (+S.markerSize || 1);
    const col = mode === 'stop' || mode === 'other' || mode === 'gap' ? '#ff5a4e' : MI[mode].color;
    const ringCol = S.avatarRing ? col : '#fff';
    const pulse = .5 + .5 * Math.sin(v * 4);
    ctx.save();
    if (shape !== 'free') {
      // soft pulse behind, then a ring, then the picture clipped to the shape
      ctx.fillStyle = col + '40';
      ctx.beginPath(); ctx.arc(x, y, R * (1.28 + .18 * pulse), 0, 7); ctx.fill();
      const path = r => { ctx.beginPath(); if (shape === 'square') rr(ctx, x - r, y - r, r * 2, r * 2, r * .32); else ctx.arc(x, y, r, 0, 7); };
      ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 10 * uiS; ctx.shadowOffsetY = 3 * uiS;
      ctx.fillStyle = ringCol; path(R); ctx.fill();
      ctx.shadowColor = 'transparent';
      const inner = R - Math.max(3, 4.5 * uiS * Math.min(1.6, +S.markerSize || 1));
      ctx.save(); path(inner); ctx.clip();
      const s = Math.max(inner * 2 / img.width, inner * 2 / img.height);
      ctx.drawImage(img, x - img.width * s / 2, y - img.height * s / 2, img.width * s, img.height * s);
      ctx.restore();
    } else {
      // cut-out picture (e.g. a sticker with transparency): draw as is, with a ground shadow
      const s = R * 2.3 / Math.max(img.width, img.height), w = img.width * s, h = img.height * s;
      ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.ellipse(x, y + 2 * uiS, w * .32, w * .1, 0, 0, 7); ctx.fill();
      ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 8 * uiS; ctx.shadowOffsetY = 3 * uiS;
      const bob = Math.sin(v * 5) * R * .04;
      ctx.drawImage(img, x - w / 2, y - h + R * .15 + bob, w, h);
      ctx.shadowColor = 'transparent';
    }
    // little transport badge
    if (S.avatarBadge && mode !== 'stop' && mode !== 'other' && mode !== 'gap') {
      const br = R * .42, bx = x + R * .74, by = shape === 'free' ? y - R * .2 : y + R * .74;
      ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 5 * uiS;
      ctx.beginPath(); ctx.arc(bx, by, br, 0, 7); ctx.fill(); ctx.shadowColor = 'transparent';
      ctx.lineWidth = Math.max(1.5, 2.5 * uiS); ctx.strokeStyle = col; ctx.stroke();
      if (mode === 'flight') drawPlane(ctx, bx, by, heading + Math.PI / 2, br / 15, '#222', '#222');
      else { ctx.font = `${Math.round(br * 1.15)}px ${EMOJI}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000'; ctx.fillText(MI[mode].icon, bx, by + br * .06); }
    }
    ctx.restore();
  }

  /* ---- photo cards: placement that avoids the route ---- */
  const SLOTS = { tl: [0, 0], tr: [1, 0], bl: [0, 1], br: [1, 1], l: [0, .5], r: [1, .5], t: [.5, 0], b: [.5, 1], c: [.5, .5] };

  // events visible at v, with k = 0..1 "presence" (ramps in before the card, out after)
  function activePhotos(scene, v) {
    const out = [];
    for (const e of scene.P.events) {
      if (v < e.v0 - .5 || v > e.v1 + .6) continue;
      const k = Math.min(U.clamp((v - (e.v0 - .5)) / .5, 0, 1), U.clamp((e.v1 + .6 - v) / .6, 0, 1));
      out.push({ e, k });
    }
    return out;
  }

  function cardDims(ph, cs, style) {
    const ar = ph.w && ph.h ? ph.w / ph.h : 4 / 3;
    const iw = ar >= 1 ? cs : cs * ar, ih = ar >= 1 ? cs / ar : cs;
    const pol = style !== 'clean' && style !== 'center';
    const b = pol ? cs * .04 : 0, cap = pol ? cs * .13 : 0;
    return { w: iw + b * 2, h: ih + b * 2 + cap, iw, ih, b, cap, pol };
  }

  function groupSize(e, S, W, H) {
    const m = Math.min(W, H), land = W >= H;
    let cs = m * (S.photoStyle === 'center' ? .72 : .42) * (+S.photoSize || 1);
    let w = 0, h = 0;
    for (const it of e.items) { const d = cardDims(it.p, cs, S.photoStyle); w = Math.max(w, d.w); h = Math.max(h, d.h); }
    const maxW = W * (S.photoStyle === 'center' ? .9 : land ? .42 : .84), maxH = H * (S.photoStyle === 'center' ? .86 : land ? .76 : .42);
    const f = Math.min(1, maxW / w, maxH / h);
    return { cs: cs * f, w: w * f + m * .03, h: h * f + m * .03 }; // + room for stacked cards
  }

  // group layout: where photos without their own position go; each photo may override it
  function layout(e, scene, W, H, uiS) {
    const S = scene.S;
    const own = e.items.map(it => JSON.stringify([it.p.pos, it.p.place])).join();
    const key = [W, H, S.photoPos, S.photoSize, S.photoStyle, S.hudDate, own].join('|');
    if (e._lay && e._lay.key === key) return e._lay;
    const m = Math.min(W, H), pad = m * .04, sz = groupSize(e, S, W, H);
    const rectFor = (fx, fy) => ({ x: pad + fx * (W - 2 * pad - sz.w), y: pad + fy * (H - 2 * pad - sz.h), w: sz.w, h: sz.h });
    let rect, slot = null;
    if (S.photoStyle === 'center') rect = rectFor(.5, .5);
    else {
      const want = S.photoPos || 'auto';
      if (want !== 'auto' && SLOTS[want]) { slot = want; rect = rectFor(...SLOTS[want]); }
      else { slot = bestSlot(e, scene, W, H, uiS, sz, rectFor); rect = rectFor(...SLOTS[slot]); }
    }
    // per-photo rectangles (dragged position or chosen slot), else the group's
    const rects = e.items.map(it => {
      const p = it.p;
      if (S.photoStyle === 'center') return rect;
      if (p.pos) return { x: U.clamp(p.pos.fx * W - sz.w / 2, 0, W - sz.w), y: U.clamp(p.pos.fy * H - sz.h / 2, 0, H - sz.h), w: sz.w, h: sz.h };
      if (p.place && p.place !== 'auto' && SLOTS[p.place]) return rectFor(...SLOTS[p.place]);
      return rect;
    });
    return (e._lay = { key, rect, rects, slot, cs: sz.cs });
  }

  // score each slot by how much of the route / marker / overlays it would hide
  function bestSlot(e, scene, W, H, uiS, sz, rectFor) {
    const { M, P, S } = scene, m = Math.min(W, H), land = W >= H;
    const vm = (e.v0 + e.v1) / 2, cam = scene.cam.at(vm), pr = uiS * (+S.labelScale || 1), Sc = 256 * pr * 2 ** cam.z;
    const pos = TR.model.posAt(M, P.realTime(vm));
    const cell = m * .025, cols = Math.ceil(W / cell), rows = Math.ceil(H / cell), grid = new Uint8Array(cols * rows);
    const mark = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) grid[(y / cell | 0) * cols + (x / cell | 0)] = 1; };
    const sx = i => (M.X[i] - cam.x) * Sc + W / 2, sy = i => (M.Y[i] - cam.y) * Sc + H / 2;
    // route already drawn plus a little of what comes next
    const kEnd = Math.min(M.n - 1, TR.model.posAt(M, P.realTime(Math.min(P.D, e.v1 + 3))).k + 1);
    for (let i = 1; i <= kEnd; i++) {
      const x0 = sx(i - 1), y0 = sy(i - 1), x1 = sx(i), y1 = sy(i);
      if ((x0 < 0 && x1 < 0) || (y0 < 0 && y1 < 0) || (x0 > W && x1 > W) || (y0 > H && y1 > H)) continue;
      const n = Math.min(400, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / cell));
      for (let j = 0; j <= n; j++) mark(x0 + (x1 - x0) * j / (n || 1), y0 + (y1 - y0) * j / (n || 1));
    }
    const mx = (pos.x - cam.x) * Sc + W / 2, my = (pos.y - cam.y) * Sc + H / 2;
    const ov = (r, q) => Math.max(0, Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x)) * Math.max(0, Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y)) / (q.w * q.h);
    const hud = { x: 0, y: 0, w: 560 * uiS, h: 230 * uiS }, title = { x: 0, y: H - 190 * uiS, w: W * .55, h: 190 * uiS };
    const ph = e.items[0].p, pinX = (ph.px + Math.round(cam.x - ph.px) - cam.x) * Sc + W / 2, pinY = (ph.py - cam.y) * Sc + H / 2;
    const cands = land ? ['r', 'tr', 'br', 'l', 'bl', 'tl'] : ['t', 'b', 'tr', 'br', 'tl', 'bl'];
    let best = cands[0], bc = Infinity;
    cands.forEach((k, idx) => {
      const r = rectFor(...SLOTS[k]);
      let c = 0;
      for (let y = Math.floor(r.y / cell); y < Math.min(rows, Math.ceil((r.y + r.h) / cell)); y++)
        for (let x = Math.floor(r.x / cell); x < Math.min(cols, Math.ceil((r.x + r.w) / cell)); x++) c += grid[y * cols + x];
      const g = m * .06;
      if (mx > r.x - g && mx < r.x + r.w + g && my > r.y - g && my < r.y + r.h + g) c += S.style === 'follow' && S.photoMakeRoom !== false ? 25 : 300;
      if (pinX > r.x && pinX < r.x + r.w && pinY > r.y && pinY < r.y + r.h) c += 40;
      if (S.hudDate || S.hudTime || S.hudKm) c += 120 * ov(r, hud);
      if (S.hudAreas) c += 40 * ov(r, title);
      c += idx * .5; // mild preference order
      if (c < bc) { bc = c; best = k; }
    });
    return best;
  }

  function drawPhotos(ctx, scene, act, v, proj, W, H, uiS) {
    const S = scene.S, m = Math.min(W, H);
    for (const { e, lay } of act) {
      if (v < e.v0 - .05) continue;
      const out = U.clamp((v - e.v1) / .45, 0, 1);
      const inA0 = U.clamp((v - e.v0) / .35, 0, 1);
      if (S.photoStyle === 'center') { ctx.globalAlpha = .45 * inA0 * (1 - out); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
      // photos that share a rectangle stack; photos placed apart get their own card
      const buckets = new Map();
      e.items.forEach((it, i) => {
        if (v < it.vs) return;
        const r = lay.rects[i], k = Math.round(r.x) + ',' + Math.round(r.y);
        if (!buckets.has(k)) buckets.set(k, { r, items: [] });
        buckets.get(k).items.push(it);
      });
      const ph0 = e.items[0].p, cam = scene._lastCam;
      const [px, py] = proj(ph0.px + Math.round(cam.x - ph0.px), ph0.py);
      for (const { r, items } of buckets.values()) {
        const vis = items.slice(-4);
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2, cs = lay.cs;
        const tIn = U.clamp((v - items[0].vs) / .35, 0, 1);
        // pin + leader line to the nearest edge of the card
        const pinOn = px > 0 && py > 0 && px < W && py < H && !(px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.h);
        if (pinOn && S.photoStyle !== 'center') {
          const ex = U.clamp(px, r.x + m * .02, r.x + r.w - m * .02), ey = U.clamp(py, r.y + m * .02, r.y + r.h - m * .02);
          ctx.globalAlpha = tIn * (1 - out);
          ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2.5 * uiS;
          ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 4 * uiS;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ex, ey); ctx.stroke();
          ctx.shadowColor = 'transparent';
          ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px, py, 6 * uiS, 0, 7); ctx.fill();
          ctx.fillStyle = '#ff5a4e'; ctx.beginPath(); ctx.arc(px, py, 3.5 * uiS, 0, 7); ctx.fill();
        }
        // gentle entrance: fade + slide in from the side the card sits on
        const dirX = Math.sign(cx - W / 2), dirY = Math.sign(cy - H / 2);
        vis.forEach((it, idx) => {
          const depth = vis.length - 1 - idx; // 0 = top
          const inA = U.clamp((v - it.vs) / .4, 0, 1), ease = 1 - (1 - inA) ** 3;
          const slide = (1 - ease) * m * .05 + out * m * .03;
          const rot = (it.p.rot ?? 0) * (depth ? 1 : .35) + depth * .035 * (idx % 2 ? 1 : -1);
          ctx.save();
          ctx.globalAlpha = Math.min(inA * 1.6, 1) * (1 - out) * (depth ? .95 : 1);
          ctx.translate(cx - depth * m * .012 * (dirX || 1) + dirX * slide, cy - depth * m * .01 + dirY * slide * .6);
          ctx.rotate(rot); const sc = (.94 + .06 * ease) * (1 - depth * .03); ctx.scale(sc, sc);
          card(ctx, it.p, cs, uiS, scene, S.photoStyle);
          ctx.restore();
        });
        ctx.globalAlpha = 1;
        // the top card is what a drag picks up
        scene._cards.push({ x: r.x, y: r.y, w: r.w, h: r.h, e, it: vis[vis.length - 1], n: items.length });
      }
    }
  }

  function card(ctx, ph, cs, uiS, scene, style) {
    const bmp = scene.getBitmap(ph) || ph.thumb;
    const { iw, ih, b, cap, w, h, pol: polaroid } = cardDims(ph, cs, style);
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 28 * uiS; ctx.shadowOffsetY = 10 * uiS;
    ctx.fillStyle = polaroid ? '#fbfaf7' : '#111';
    rr(ctx, -w / 2, -h / 2, w, h, polaroid ? 4 * uiS : 14 * uiS); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.save();
    rr(ctx, -w / 2 + b, -h / 2 + b, iw, ih, polaroid ? 2 * uiS : 14 * uiS); ctx.clip();
    if (bmp) ctx.drawImage(bmp, -w / 2 + b, -h / 2 + b, iw, ih);
    else { ctx.fillStyle = '#ccc'; ctx.fill(); }
    ctx.restore();
    if (polaroid) {
      const txt = ph.caption || (TR.time.fmtDate(ph.t, { month: 'short', day: 'numeric', year: 'numeric' }) + '  ·  ' + TR.time.fmtTime(ph.t));
      ctx.fillStyle = '#2b2b2b'; ctx.font = `500 ${Math.round(cs * .052)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, 0, h / 2 - cap / 2 - b * .2, w - b * 4);
    } else if (ph.caption) {
      ctx.font = `600 ${Math.round(cs * .05)}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#fff'; ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 8 * uiS;
      ctx.fillText(ph.caption, -w / 2 + cs * .04, h / 2 - cs * .035, w - cs * .08);
      ctx.shadowColor = 'transparent';
    }
  }

  function panel(ctx, x, y, w, h, uiS) {
    ctx.fillStyle = 'rgba(14,16,22,.66)';
    rr(ctx, x, y, w, h, 16 * uiS); ctx.fill();
  }

  function drawHUD(ctx, scene, v, t, pos, W, H, uiS, prov) {
    const { M, P, S } = scene;
    const m = 44 * uiS;
    const fadeIn = U.clamp((v - P.introEnd * .7) / .5, 0, 1);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    const lines = [];
    if (S.hudDate) lines.push({ txt: TR.time.fmtDate(t), f: `700 ${Math.round(34 * uiS)}px ${FONT}`, h: 42 * uiS, c: '#fff' });
    const sub = [];
    if (S.hudTime) sub.push(TR.time.fmtTime(t));
    const mode = TR.MODES[M.PM[pos.k]];
    if (S.hudMode && mode && mode !== 'other') sub.push(mode === 'stop' ? 'Exploring' : MI[mode].label);
    if (sub.length) lines.push({ txt: sub.join('   ·   '), f: `500 ${Math.round(24 * uiS)}px ${FONT}`, h: 34 * uiS, c: 'rgba(255,255,255,.82)' });
    if (S.hudKm) {
      const km = M.KM[pos.k] + (pos.k < M.n - 1 ? (M.KM[pos.k + 1] - M.KM[pos.k]) * pos.f : 0);
      lines.push({ txt: U.fmtKm(km) + ' travelled', f: `500 ${Math.round(22 * uiS)}px ${FONT}`, h: 32 * uiS, c: 'rgba(255,255,255,.7)' });
    }
    if (lines.length && fadeIn > 0) {
      ctx.globalAlpha = fadeIn;
      let wMax = 0; for (const l of lines) { ctx.font = l.f; wMax = Math.max(wMax, ctx.measureText(l.txt).width); }
      const ph = lines.reduce((a, l) => a + l.h, 0) + 26 * uiS;
      panel(ctx, m, m, wMax + 44 * uiS, ph, uiS);
      let y = m + 14 * uiS;
      for (const l of lines) { y += l.h; ctx.font = l.f; ctx.fillStyle = l.c; ctx.fillText(l.txt, m + 22 * uiS, y - 9 * uiS); }
      ctx.globalAlpha = 1;
    }

    // area titles
    if (S.hudAreas) for (const c of P.chapters) {
      const name = scene.chapterName(c.c);
      if (!name || c.v1 - c.v0 < 1.2) continue;
      const dur = Math.min(3.2, (c.v1 - c.v0) * .8);
      const u = (v - c.v0) / dur;
      if (u < 0 || u > 1) continue;
      const a = Math.min(1, u * 5, (1 - u) * 4);
      const big = Math.round((c.c.transit ? 40 : 64) * uiS);
      ctx.globalAlpha = a;
      ctx.font = `800 ${big}px ${FONT}`; ctx.textAlign = 'left';
      const y = H - m - 46 * uiS + (1 - Math.min(1, u * 5)) * 12 * uiS;
      ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 18 * uiS;
      ctx.fillStyle = '#fff'; ctx.fillText(name, m, y, W - m * 2);
      ctx.font = `500 ${Math.round(24 * uiS)}px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,.88)';
      const d0 = TR.time.fmtDate(c.c.t0, { month: 'short', day: 'numeric' }), d1 = TR.time.fmtDate(c.c.t1, { month: 'short', day: 'numeric' });
      ctx.fillText(c.c.transit ? U.fmtKm(c.c.km) : (d0 === d1 ? d0 : d0 + ' – ' + d1), m + 2 * uiS, y + 40 * uiS);
      ctx.shadowColor = 'transparent'; ctx.globalAlpha = 1;
    }

    // intro title
    if (v < P.introEnd + .6 && (S.title || S.subtitle)) {
      const a = U.clamp((P.introEnd + .6 - v) / .8, 0, 1) * U.clamp(v / .4 + .3, 0, 1);
      ctx.globalAlpha = a;
      const g = ctx.createLinearGradient(0, H * .3, 0, H * .75);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(.5, 'rgba(0,0,0,.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, H * .3, W, H * .45);
      ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
      ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 20 * uiS;
      ctx.font = `800 ${Math.round(84 * uiS)}px ${FONT}`; ctx.fillText(S.title || '', W / 2, H / 2, W * .9);
      ctx.font = `500 ${Math.round(30 * uiS)}px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,.9)';
      ctx.fillText(scene.subtitle(), W / 2, H / 2 + 56 * uiS, W * .9);
      ctx.shadowColor = 'transparent'; ctx.globalAlpha = 1;
    }

    if (prov.attr) {
      ctx.font = `500 ${Math.max(10, Math.round(14 * uiS))}px ${FONT}`; ctx.textAlign = 'right';
      ctx.fillStyle = prov.dark ? 'rgba(255,255,255,.6)' : 'rgba(30,30,30,.6)';
      ctx.fillText(prov.attr, W - 14 * uiS, H - 12 * uiS);
    }
  }

  return { frame };
})();
