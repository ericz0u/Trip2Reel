/* ---------- MP4 export: frame-accurate offline render via WebCodecs ---------- */
TR.exporter = (() => {
  async function pickVideo(W, H, fps, bitrate) {
    const cands = [['avc', 'avc1.640034'], ['avc', 'avc1.640033'], ['avc', 'avc1.64002A'], ['avc', 'avc1.4D0034'], ['avc', 'avc1.42003E'], ['vp9', 'vp09.00.51.08'], ['vp9', 'vp09.00.41.08']];
    for (const hw of ['prefer-hardware', 'no-preference']) for (const [mux, codec] of cands) {
      const cfg = { codec, width: W, height: H, bitrate, framerate: fps, bitrateMode: 'variable', latencyMode: 'quality', hardwareAcceleration: hw };
      if (mux === 'avc') cfg.avc = { format: 'avc' };
      try { const r = await VideoEncoder.isConfigSupported(cfg); if (r.supported) return { mux, cfg }; } catch (e) { }
    }
    return null;
  }
  async function audioCandidates() {
    const out = [];
    if (typeof AudioEncoder === 'undefined') return out;
    for (const [mux, codec, name] of [['aac', 'mp4a.40.2', 'AAC'], ['opus', 'opus', 'Opus']]) {
      const cfg = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: mux === 'aac' ? 192000 : 160000 };
      try { const r = await AudioEncoder.isConfigSupported(cfg); if (r.supported) out.push({ mux, cfg, name }); } catch (e) { }
    }
    return out;
  }
  // encode the whole mix up front; returns the chunks, or [] if this encoder produced nothing
  async function encodeAudio(mix, sel) {
    const chunks = []; let err = null;
    const ae = new AudioEncoder({ output: (c, m) => chunks.push({ c, m }), error: e => err = e });
    try {
      ae.configure(sel.cfg);
      const L = mix.getChannelData(0), R = mix.numberOfChannels > 1 ? mix.getChannelData(1) : L, CH = 4096;
      for (let s = 0; s < mix.length; s += CH) {
        if (err) break;
        const n = Math.min(CH, mix.length - s), data = new Float32Array(n * 2);
        data.set(L.subarray(s, s + n), 0); data.set(R.subarray(s, s + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(s / 48000 * 1e6), data });
        ae.encode(ad); ad.close();
        if (ae.encodeQueueSize > 20) await new Promise(r => setTimeout(r, 1));
      }
      await ae.flush();
    } catch (e) { err = err || e; }
    try { ae.close(); } catch (e) { }
    // a usable track needs real chunks and (for AAC) the decoder description
    if (err || !chunks.length || (sel.mux === 'aac' && !chunks.some(x => x.m && x.m.decoderConfig))) return { chunks: [], err };
    return { chunks, err: null };
  }
  // 16-bit WAV of the soundtrack, as a backup the user can always download
  function toWav(buf) {
    const ch = Math.min(2, buf.numberOfChannels), n = buf.length, sr = buf.sampleRate;
    const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const w = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true);
    out.setUint16(22, ch, true); out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
    w(36, 'data'); out.setUint32(40, n * ch * 2, true);
    const C = [0, 1].slice(0, ch).map(i => buf.getChannelData(i));
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, C[c][i])); out.setInt16(o, v < 0 ? v * 32768 : v * 32767, true); o += 2; }
    return new Blob([out], { type: 'audio/wav' });
  }
  function supported() { return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined'; }

  // opts: {W,H,fps,D,bitrate,fileHandle}, makeScene(aspect) -> scene, onProgress({i,N,canvas,phase}), signal {aborted}
  async function run(opts, scene, onProgress, signal) {
    const { W, H, fps, D } = opts;
    if (!supported()) throw new Error('This browser cannot encode video. Please use a recent Chrome or Edge.');
    const vsel = await pickVideo(W, H, fps, opts.bitrate);
    if (!vsel) throw new Error(`Your browser can't encode ${W}×${H} video. Try a lower resolution.`);
    const warnings = [];
    onProgress({ phase: 'Mixing music…', i: 0, N: 1 });
    let mix = null, asel = null, achunks = [], audioNote = 'none';
    try { mix = await TR.audio.renderMix(D); } catch (e) { warnings.push('Mixing the music failed: ' + (e.message || e)); }
    if (mix) {
      const cands = await audioCandidates();
      for (const c of cands) {
        onProgress({ phase: `Encoding sound (${c.name})…`, i: 0, N: 1 });
        const r = await encodeAudio(mix, c);
        if (r.chunks.length) { asel = c; achunks = r.chunks; break; }
      }
      if (asel) audioNote = asel.name;
      else { audioNote = 'failed'; warnings.push(cands.length ? 'Your browser\'s audio encoder returned no sound, so the video is silent. Download the soundtrack below and add it in any video editor, or try exporting in Chrome.' : 'This browser can\'t encode sound, so the video is silent. Download the soundtrack below, or export in Chrome or Edge.'); }
    }

    let target, writable = null;
    if (opts.fileHandle) { writable = await opts.fileHandle.createWritable(); target = new Mp4Muxer.FileSystemWritableFileStreamTarget(writable); }
    else target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: vsel.mux, width: W, height: H, frameRate: fps },
      audio: asel ? { codec: asel.mux, numberOfChannels: 2, sampleRate: 48000 } : undefined,
      fastStart: writable ? false : 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    let fail = null;
    for (const { c, m } of achunks) muxer.addAudioChunk(c, m);

    const enc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => fail = e });
    enc.configure(vsel.cfg);
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
    const ctx = cv.getContext('2d', { alpha: false });
    const N = Math.round(D * fps), uiS = Math.min(W, H) / 1080, pr = uiS * (+scene.S.labelScale || 1);
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      if (signal.aborted) break;
      if (fail) throw fail;
      const v = i / fps;
      // photos that are (about to be) visible
      for (const e of scene.P.events) if (v >= e.v0 - .3 && v <= e.v1 + .5) await Promise.all(e.items.map(it => TR.photos.load(it.p)));
      let cover = TR.render.frame(ctx, W, H, v, scene, { load: true, exporting: true });
      if (cover < 1) {
        await TR.tiles.ensure(W, H, scene._lastCam, pr, scene.S.mapStyle);
        TR.render.frame(ctx, W, H, v, scene, { load: true, exporting: true });
      }
      const fr = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      enc.encode(fr, { keyFrame: i % (fps * 2) === 0 });
      fr.close();
      while (enc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 2));
      if (i % 3 === 0 || i === N - 1) {
        const el = (performance.now() - t0) / 1000;
        onProgress({ phase: 'Rendering frames…', i: i + 1, N, canvas: i % 15 === 0 ? cv : null, eta: el / (i + 1) * (N - i - 1) });
        await new Promise(r => setTimeout(r, 0));
      }
    }
    if (signal.aborted) { try { enc.close(); } catch (e) { } if (writable) await writable.abort?.(); return { cancelled: true }; }
    onProgress({ phase: 'Finishing file…', i: N, N });
    await enc.flush(); enc.close();
    muxer.finalize();
    const extra = { warnings, codec: vsel.cfg.codec, audio: audioNote, soundtrack: mix ? () => toWav(mix) : null };
    if (writable) { await writable.close(); return { savedToDisk: true, ...extra }; }
    return { blob: new Blob([target.buffer], { type: 'video/mp4' }), ...extra };
  }

  return { run, supported, audioCandidates, toWav };
})();
