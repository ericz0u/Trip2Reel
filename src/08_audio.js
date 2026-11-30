/* ---------- music: audio files + YouTube clips ---------- */
TR.audio = (() => {
  const clips = []; // {id, kind:'file'|'yt', name, buffer, ytId, start, end, offset, vol, fadeIn, fadeOut, loop, songDur}
  let ac = null, master = null, live = [];
  const state = { master: 1 };
  const ctx = () => {
    if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 }); master = ac.createGain(); master.connect(ac.destination); }
    return ac;
  };

  async function addFile(file, start, end) {
    const buf = await file.arrayBuffer();
    const audio = await ctx().decodeAudioData(buf);
    const c = { id: TR.u.uid(), kind: 'file', name: file.name.replace(/\.[^.]+$/, ''), buffer: audio, songDur: audio.duration, start, end: Math.min(end, start + audio.duration), offset: 0, vol: .9, fadeIn: 1, fadeOut: 2, loop: false };
    clips.push(c);
    return c;
  }

  function parseYouTube(url) {
    const m = String(url).match(/(?:youtu\.be\/|v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/) || String(url).match(/^([A-Za-z0-9_-]{11})$/);
    if (!m) return null;
    const t = String(url).match(/[?&]t=(\d+)/);
    return { id: m[1], t: t ? +t[1] : 0 };
  }
  function addYouTube(url, start, end) {
    const y = parseYouTube(url);
    if (!y) throw new Error('That does not look like a YouTube link');
    const c = { id: TR.u.uid(), kind: 'yt', name: 'YouTube ' + y.id, ytId: y.id, start, end, offset: y.t, vol: .9, fadeIn: 1, fadeOut: 2, loop: false, songDur: null };
    clips.push(c);
    TR.yt.ensurePlayer(c);
    return c;
  }

  const env = (c, v) => {
    let g = c.vol;
    if (c.fadeIn > 0) g *= TR.u.clamp((v - c.start) / c.fadeIn, 0, 1);
    if (c.fadeOut > 0) g *= TR.u.clamp((c.end - v) / c.fadeOut, 0, 1);
    return g;
  };

  // schedule one file clip on any (Offline)AudioContext. Video time vNow maps to context time when0.
  function schedule(a, dest, c, vNow, when0) {
    if (c.kind !== 'file' || !c.buffer) return null;
    const s = Math.max(c.start, vNow), e = c.end;
    if (e - s <= .01) return null;
    const dur = c.buffer.duration;
    let songPos = c.offset + (s - c.start);
    if (!c.loop && songPos >= dur) return null;
    if (c.loop) songPos %= dur;
    const src = a.createBufferSource(); src.buffer = c.buffer;
    if (c.loop) { src.loop = true; src.loopStart = 0; src.loopEnd = dur; }
    const g = a.createGain(); src.connect(g); g.connect(dest);
    const T = v => when0 + (v - vNow);
    g.gain.setValueAtTime(env(c, s), T(s));
    // sample the envelope (robust for overlapping fades)
    const step = .05;
    for (let v = s + step; v < e; v += step) if (v < c.start + c.fadeIn + step || v > c.end - c.fadeOut - step) g.gain.linearRampToValueAtTime(env(c, v), T(v));
    g.gain.linearRampToValueAtTime(0, T(e));
    const playLen = c.loop ? e - s : Math.min(e - s, dur - songPos);
    src.start(T(s), songPos, playLen);
    return src;
  }

  function play(v) {
    stop();
    const a = ctx(); if (a.state === 'suspended') a.resume();
    master.gain.value = state.master;
    const now = a.currentTime + .05;
    for (const c of clips) { const s = schedule(a, master, c, v, now); if (s) live.push(s); }
    TR.yt.play(v);
  }
  function stop() {
    for (const s of live) { try { s.stop(); } catch (e) { } }
    live = []; TR.yt.pause();
  }

  async function renderMix(D, sr = 48000) {
    const fileClips = clips.filter(c => c.kind === 'file' && c.end > 0 && c.start < D);
    if (!fileClips.length) return null;
    const oc = new OfflineAudioContext(2, Math.ceil(D * sr), sr);
    const m = oc.createGain(); m.gain.value = state.master; m.connect(oc.destination);
    for (const c of fileClips) schedule(oc, m, { ...c, end: Math.min(c.end, D) }, 0, 0);
    return await oc.startRendering();
  }

  function remove(id) { const i = clips.findIndex(c => c.id === id); if (i >= 0) { TR.yt.destroy(clips[i]); clips.splice(i, 1); } }

  return { clips, addFile, addYouTube, parseYouTube, play, stop, renderMix, remove, env, state, ctx };
})();

/* ---------- YouTube preview players (preview only; cannot be baked into the export) ---------- */
TR.yt = (() => {
  let apiP = null, playing = false, vStart = 0, tStart = 0, timer = null;
  const players = new Map(); // clip id -> {player, ready}
  function api() {
    if (apiP) return apiP;
    apiP = new Promise((res, rej) => {
      if (window.YT && window.YT.Player) return res();
      window.onYouTubeIframeAPIReady = () => res();
      const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => rej(new Error('YouTube API failed to load'));
      document.head.appendChild(s);
    });
    return apiP;
  }
  async function ensurePlayer(c) {
    if (players.has(c.id)) return;
    const holder = document.getElementById('yt-holder');
    const div = document.createElement('div'); div.id = 'yt-' + c.id; div.className = 'ytbox';
    const wrap = document.createElement('div'); wrap.className = 'ytwrap'; wrap.dataset.clip = c.id; wrap.appendChild(div);
    holder.appendChild(wrap);
    const rec = { player: null, ready: false, wrap };
    players.set(c.id, rec);
    try {
      await api();
      rec.player = new YT.Player(div.id, {
        width: 200, height: 113, videoId: c.ytId,
        playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, origin: location.origin !== 'null' ? location.origin : undefined },
        events: {
          onReady: () => {
            rec.ready = true;
            const d = rec.player.getDuration && rec.player.getDuration();
            if (d) { c.songDur = d; }
            try { const t = rec.player.getVideoData().title; if (t) { c.name = t; TR.app && TR.app.refreshMusic(); } } catch (e) { }
          },
          onError: e => { c.error = 'YouTube error ' + e.data + (location.protocol === 'file:' ? ' (open the app through the launcher so YouTube allows playback)' : ''); TR.app && TR.app.refreshMusic(); },
        },
      });
    } catch (e) { c.error = e.message; TR.app && TR.app.refreshMusic(); }
  }
  function destroy(c) { const r = players.get(c.id); if (r) { try { r.player && r.player.destroy(); } catch (e) { } r.wrap.remove(); players.delete(c.id); } }
  function sync() {
    if (!playing) return;
    const v = vStart + (performance.now() - tStart) / 1000;
    for (const c of TR.audio.clips) {
      if (c.kind !== 'yt') continue;
      const r = players.get(c.id); if (!r || !r.ready) continue;
      const P = r.player;
      if (v >= c.start && v < c.end) {
        const target = c.offset + (v - c.start);
        const st = P.getPlayerState();
        if (st !== 1 && st !== 3) { P.seekTo(target, true); P.playVideo(); }
        else if (Math.abs(P.getCurrentTime() - target) > .7) P.seekTo(target, true);
        P.setVolume(Math.round(100 * TR.audio.env(c, v) * TR.audio.state.master));
      } else if (P.getPlayerState() === 1) P.pauseVideo();
    }
  }
  function play(v) { playing = true; vStart = v; tStart = performance.now(); clearInterval(timer); timer = setInterval(sync, 200); sync(); }
  function pause() {
    playing = false; clearInterval(timer);
    for (const r of players.values()) if (r.ready) { try { r.player.pauseVideo(); } catch (e) { } }
  }
  return { ensurePlayer, destroy, play, pause, players };
})();
