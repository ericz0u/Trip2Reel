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
  async function pickAudio() {
    for (const [mux, codec] of [['aac', 'mp4a.40.2'], ['opus', 'opus']]) {
      const cfg = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 };
      try { const r = await AudioEncoder.isConfigSupported(cfg); if (r.supported) return { mux, cfg }; } catch (e) { }
    }
    return null;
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
    let mix = null, asel = null;
    try { mix = await TR.audio.renderMix(D); } catch (e) { warnings.push('Music mix failed: ' + e.message); }
    if (mix) { asel = typeof AudioEncoder !== 'undefined' ? await pickAudio() : null; if (!asel) { warnings.push('This browser cannot encode audio; the video will be silent.'); mix = null; } }

    let target, writable = null;
    if (opts.fileHandle) { writable = await opts.fileHandle.createWritable(); target = new Mp4Muxer.FileSystemWritableFileStreamTarget(writable); }
    else target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: vsel.mux, width: W, height: H, frameRate: fps },
      audio: mix ? { codec: asel.mux, numberOfChannels: 2, sampleRate: 48000 } : undefined,
      fastStart: writable ? false : 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    let fail = null;
    if (mix) {
      onProgress({ phase: 'Encoding audio…', i: 0, N: 1 });
      const ae = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => fail = e });
      ae.configure(asel.cfg);
      const L = mix.getChannelData(0), R = mix.numberOfChannels > 1 ? mix.getChannelData(1) : L;
      const CH = 4800;
      for (let s = 0; s < mix.length; s += CH) {
        const n = Math.min(CH, mix.length - s), data = new Float32Array(n * 2);
        data.set(L.subarray(s, s + n), 0); data.set(R.subarray(s, s + n), n);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(s / 48000 * 1e6), data });
        ae.encode(ad); ad.close();
        if (ae.encodeQueueSize > 20) await new Promise(r => setTimeout(r, 1));
      }
      await ae.flush(); ae.close();
    }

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
    if (writable) { await writable.close(); return { savedToDisk: true, warnings, codec: vsel.cfg.codec }; }
    return { blob: new Blob([target.buffer], { type: 'video/mp4' }), warnings, codec: vsel.cfg.codec };
  }

  return { run, supported };
})();
