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
    drawPhotos(ctx, scene, v, proj, W, H, uiS, opt);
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

  function drawPhotos(ctx, scene, v, proj, W, H, uiS, opt) {
    const { P, S } = scene;
    const m = Math.min(W, H);
    for (const e of P.events) {
      if (v < e.v0 - .05 || v > e.v1 + .45) continue;
      const out = U.clamp((v - e.v1) / .45, 0, 1);
      const shown = e.items.filter(it => v >= it.vs);
      const vis = shown.slice(-4);
      const ph0 = e.items[0].p;
      const cam = scene.cam.at(v);
      let [px, py] = proj(ph0.px + Math.round(cam.x - ph0.px), ph0.py);
      const pinOn = px > 0 && py > 0 && px < W && py < H;
      px = U.clamp(px, m * .06, W - m * .06); py = U.clamp(py, m * .06, H - m * .06);
      const cs = m * .42 * (+S.photoSize || 1);
      // card slot: above the pin if it fits, else below; clamp inside frame
      const pad = m * .035;
      let cx = px + cs * .18, cy = py - cs * .62;
      if (cy - cs * .62 < pad) cy = py + cs * .66;
      cx = U.clamp(cx, pad + cs * .55, W - pad - cs * .55);
      cy = U.clamp(cy, pad + cs * .6, H - pad - cs * .62);
      if (S.photoStyle === 'center') { cx = W / 2; cy = H / 2; }
      // leader line + pin
      if (pinOn && S.photoStyle !== 'center') {
        ctx.globalAlpha = 1 - out;
        ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2.5 * uiS;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(cx, cy); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px, py, 6 * uiS, 0, 7); ctx.fill();
        ctx.fillStyle = '#ff5a4e'; ctx.beginPath(); ctx.arc(px, py, 3.5 * uiS, 0, 7); ctx.fill();
      }
      vis.forEach((it, idx) => {
        const depth = vis.length - 1 - idx; // 0 = top
        const inA = U.clamp((v - it.vs) / .32, 0, 1);
        const pop = 1 - (1 - inA) ** 3 + Math.sin(inA * Math.PI) * .06;
        const sc = (.55 + .45 * pop) * (1 - depth * .04) * (1 - out * .15);
        const rot = ((it.p.rot ?? 0) * (depth ? 1 : .35)) + depth * .03 * (idx % 2 ? 1 : -1);
        ctx.save();
        ctx.globalAlpha = Math.min(inA * 1.4, 1) * (1 - out) * (depth ? .92 : 1);
        ctx.translate(cx + depth * cs * .035, cy - depth * cs * .02); ctx.rotate(rot); ctx.scale(sc, sc);
        card(ctx, it.p, cs, uiS, scene, S.photoStyle);
        ctx.restore();
      });
      ctx.globalAlpha = 1;
    }
  }

  function card(ctx, ph, cs, uiS, scene, style) {
    const bmp = scene.getBitmap(ph) || ph.thumb;
    const ar = ph.w && ph.h ? ph.w / ph.h : 4 / 3;
    let iw = ar >= 1 ? cs : cs * ar, ih = ar >= 1 ? cs / ar : cs;
    const polaroid = style !== 'clean';
    const b = polaroid ? cs * .04 : 0, cap = polaroid ? cs * .13 : 0;
    const w = iw + b * 2, h = ih + b * 2 + cap;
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
