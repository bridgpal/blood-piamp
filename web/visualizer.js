"use strict";

// A live FFT of the existing player, never a generated animation or a file scan.
function createSidebarVisualizer(audio, ...canvases) {
  // Declare music playback before creating Web Audio. This is independent of
  // Media Session's lock-screen metadata/actions and is optional in browsers.
  function playbackSession() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = "playback";
    } catch { /* Unsupported session configuration must not block playback. */ }
  }
  playbackSession();
  const options = canvases.at(-1);
  const maxFps = options?.maxFps === 60 ? 60 : 30;
  if (options && typeof options.getContext !== "function") canvases.pop();
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  const studio = options?.studio === true;
  const phoneLayout = studio && window.matchMedia("(max-width: 700px)");
  const count = studio ? 130 : 28;
  const views = canvases.filter(Boolean).map((canvas) => ({ canvas, paint: null, width: 0, height: 0, columns: [], colors: [] }));
  if (!AudioContext || !views.length) return { prepare: playbackSession };
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const levels = new Float32Array(count);
  const peaks = new Float32Array(count);
  const holds = new Float32Array(count);
  let context, analyser, data, frame = 0, last = 0, waiting = false, unavailable = false;
  let bands = [];
  let resuming = false;

  function clear() {
    cancelAnimationFrame(frame); frame = 0; last = 0;
    levels.fill(0); peaks.fill(0); holds.fill(0);
    for (const { paint, width, height } of views) paint?.clearRect(0, 0, width, height);
  }
  function resize() {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    for (const view of views) {
      const rect = view.canvas.getBoundingClientRect();
      view.width = Math.round(rect.width); view.height = Math.round(rect.height);
      view.canvas.width = Math.round(view.width * scale); view.canvas.height = Math.round(view.height * scale);
      view.paint?.setTransform(scale, 0, 0, scale, 0, 0);
      // The header uses 5px phone / 7px desktop cells. Now playing uses 52
      // columns in 15 rows at any size. All views sample the same frequency bands.
      const scope = studio && view.canvas.id === "player-spectrum";
      const phone = studio && !scope && phoneLayout.matches;
      const step = scope ? view.width / 52 : studio ? (phone ? 5 : 7) : view.width / count;
      const size = scope ? 52 : studio ? Math.ceil(view.width / step) : count;
      view.pitch = scope ? view.height / 15 : studio && !phone ? 5 : 4;
      view.cell = scope ? view.pitch * .725 : phone ? 2 : 3;
      view.scope = scope;
      view.barHeights = new Float32Array(size);
      view.columns = Array.from({ length: size }, (_, i) => {
        const x = Math.round(i * step);
        const barWidth = scope ? step * .72 : Math.max(1, Math.round((i + 1) * step) - x - (!studio && i === size - 1 ? 0 : 2));
        const band = studio ? Math.round((count - 1) * (1 - i / Math.max(1, size - 1))) : i;
        const mask = studio && !phone && !scope ? Math.max(.11, Math.min(1, (i / size - .5) * 4.7)) : 1;
        const span = studio ? view.height * (scope || phone ? 1 : .88 * (.34 + .65 * mask)) : view.height - 3;
        return { x, barWidth, band, span };
      });
      view.colors = Array.from({ length: scope ? 15 : Math.ceil(view.height / view.pitch) }, (_, row) => {
        if (scope) return "#abe884";
        const brightness = row * view.pitch / Math.max(1, view.height - 3);
        if (studio) {
          const t = Math.min(1, brightness / (phone ? 1 : .88));
          const [a, b, f] = t < .46 ? [[83,185,140], [163,236,154], t/.46] : [[163,236,154], [255,250,174], (t-.46)/.54];
          return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * f)).join(",")})`;
        }
        return `rgb(${Math.round(162 + brightness * 47)}, ${Math.round(180 + brightness * 43)}, ${Math.round(155 + brightness * 45)})`;
      });
    }
    sync();
  }
  function active() {
    return analyser && context.state === "running" && !audio.paused && !audio.ended && !audio.error && !audio.seeking && !waiting
      && !document.hidden && !motion.matches && views.some(({ paint, width, height }) => paint && width > 0 && height > 0);
  }
  function draw(now) {
    frame = 0;
    if (!active()) { clear(); return; }
    // A small timestamp tolerance avoids skipping an extra display refresh at the limit.
    // The Wasm host requests 60; the Rust reference retains its 30 FPS default.
    if (last && now - last < 1000 / maxFps - .5) { frame = requestAnimationFrame(draw); return; }
    const elapsed = last ? Math.min((now - last) / 1000, .1) : 1 / maxFps;
    last = now;
    analyser.getByteFrequencyData(data);
    const rising = 1 - Math.exp(-45 * elapsed), falling = 1 - Math.exp(-9 * elapsed);
    for (let i = 0; i < count; i++) {
      const [start, end] = bands[i];
      let energy = 0;
      for (let bin = start; bin < end; bin++) energy += (data[bin] / 255) ** 2;
      const level = Math.max(0, (Math.sqrt(energy / (end - start)) - .04) / .96);
      const target = studio ? Math.sqrt(level) : level;
      levels[i] += (target - levels[i]) * (target > levels[i] ? rising : falling);
      if (levels[i] >= peaks[i]) { peaks[i] = levels[i]; holds[i] = .18; }
      else if (holds[i] > 0) holds[i] -= elapsed;
      else peaks[i] = Math.max(levels[i], peaks[i] - elapsed * .42);
    }
    for (const view of views) paintView(view);
    frame = requestAnimationFrame(draw);
  }
  function paintView({ paint, width, height, columns, colors, barHeights, pitch, cell, scope }) {
    if (!paint || width <= 0 || height <= 0) return;
    paint.clearRect(0, 0, width, height);
    let tallest = 0;
    for (let i = 0; i < columns.length; i++) {
      const { band, span } = columns[i];
      barHeights[i] = Math.floor(levels[band] * span / pitch);
      tallest = Math.max(tallest, barHeights[i]);
    }
    // Batch equal-colored pixel rows into one path. The geometry and palette
    // are cached at resize, avoiding repeated styles and per-bar allocations.
    for (let row = 0; row < tallest; row++) {
      paint.fillStyle = colors[row];
      paint.beginPath();
      for (let i = 0; i < columns.length; i++) if (row < barHeights[i]) {
        const { x, barWidth } = columns[i];
        paint.rect(x, height - row * pitch - cell, barWidth, cell);
      }
      paint.fill();
    }
    if (scope) return;
    paint.fillStyle = studio ? "#e4f8a5" : "#c1ea8b";
    paint.beginPath();
    for (const { x, barWidth, band, span } of columns) if (peaks[band] > .015) {
      paint.rect(x, Math.max(0, height - Math.round(peaks[band] * span) - (studio ? 5 : 2)), barWidth, 2);
    }
    paint.fill();
  }
  function sync() {
    if (!active()) clear();
    else if (!frame) frame = requestAnimationFrame(draw);
  }
  function resume() {
    if (!context || resuming || context.state === "running" || context.state === "closed") return;
    try {
      if (navigator.audioSession?.state === "interrupted") return;
      resuming = true;
      Promise.resolve(context.resume()).then(
        () => { resuming = false; sync(); },
        () => { resuming = false; clear(); },
      );
    } catch {
      resuming = false; clear();
    }
  }
  function recover() {
    // Never turn an OS/user pause into an unsolicited audio.play(). Only repair
    // the Web Audio output when the media element is still meant to be playing.
    if (!audio.paused && !audio.ended && !audio.error) resume();
    sync();
  }
  function prepare() {
    playbackSession();
    if (!context && !unavailable) {
      try {
        for (const view of views) {
          try { view.paint = view.canvas.getContext("2d"); } catch { /* Other canvases can still work. */ }
        }
        if (!views.some(({ paint }) => paint)) { unavailable = true; return; }
        context = new AudioContext();
        // Create/configure analysis before rerouting the media element.
        const meter = context.createAnalyser();
        meter.fftSize = 2048; meter.minDecibels = -85; meter.maxDecibels = -20;
        meter.smoothingTimeConstant = .25;
        data = new Uint8Array(meter.frequencyBinCount);
        const binHz = context.sampleRate / meter.fftSize;
        const upper = Math.min(16000, context.sampleRate / 2);
        bands = Array.from({ length: count }, (_, i) => {
          const start = Math.min(data.length - 1, Math.max(1, Math.floor(50 * (upper / 50) ** (i / count) / binHz)));
          const end = Math.min(data.length, Math.max(start + 1, Math.ceil(50 * (upper / 50) ** ((i + 1) / count) / binHz)));
          return [start, end];
        });
        const source = context.createMediaElementSource(audio);
        // Within Web Audio, playback bypasses the analyser's side branch.
        source.connect(context.destination);
        source.connect(meter); analyser = meter;
        context.addEventListener("statechange", () => {
          if (context.state === "suspended") recover();
          else sync();
        });
        resize();
      } catch {
        // Unsupported analysis must not prevent the player from calling play().
        unavailable = true;
      }
    }
    resume(); sync();
  }
  audio.addEventListener("play", () => { waiting = false; resume(); sync(); });
  audio.addEventListener("playing", () => { waiting = false; recover(); });
  // Buffered seeks need not emit another playing event. Resume analysis only
  // once the seek has finished and playback has enough data to continue.
  for (const event of ["seeked", "canplay"]) {
    audio.addEventListener(event, () => {
      if (audio.seeking || audio.readyState < 3 || audio.error) return;
      waiting = false; recover();
    });
  }
  for (const event of ["waiting", "seeking", "emptied", "error", "ended"]) {
    audio.addEventListener(event, () => { waiting = true; clear(); });
  }
  audio.addEventListener("pause", clear);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) sync();
    else recover();
  });
  window.addEventListener("pageshow", recover);
  try {
    navigator.audioSession?.addEventListener("statechange", () => {
      if (navigator.audioSession.state === "active") recover();
    });
  } catch { /* Older implementations may not expose session events. */ }
  // Recover an interrupted audio context on the next user gesture.
  document.addEventListener("pointerdown", resume);
  document.addEventListener("keydown", resume);
  motion.addEventListener("change", sync);
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(resize);
    for (const { canvas } of views) observer.observe(canvas);
  }
  else window.addEventListener("resize", resize);
  return { prepare };
}
