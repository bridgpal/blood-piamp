const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(new URL('../web/visualizer.js', `file://${__filename}`), 'utf8');

// Deterministic Web Audio/canvas doubles: verify measured inputs and lifecycle,
// without claiming these replace listening and visual checks in a real browser.
function fixture({ supported = true, analyserFails = false, secondary = false, primaryFails = false, secondaryFails = false, sessionSupported = true, sessionFails = false, resumeFails = false, maxFps = 30, studio = false } = {}) {
  const document = new EventTarget(); document.hidden = false;
  const phoneLayout = { matches: false };
  const motion = new EventTarget(); motion.matches = false;
  const audio = new EventTarget(); audio.paused = true; audio.ended = false;
  const frames = new Map();
  let nextFrame = 1, now = 0, contexts = 0, sources = 0, resumes = 0, frequency = null;
  let rect = { width: 190, height: 120 }, secondaryRect = { width: 0, height: 0 }, observer;
  const connections = [], fills = [], secondaryFills = [];
  const session = new EventTarget(); session.state = 'active';
  let sessionType;
  Object.defineProperty(session, 'type', {
    get: () => sessionType,
    set(value) { if (sessionFails) throw Error('Unavailable'); sessionType = value; },
  });
  let context;
  function addPaths(paint) {
    let path = [];
    paint.beginPath = () => { path = []; };
    paint.rect = (x, y, width, height) => { path.push([x, y, width, height]); };
    paint.fill = () => { for (const rect of path) paint.fillRect(...rect); };
    return paint;
  }
  const paint = addPaths({ clearRect() { fills.length = 0; }, setTransform() {}, fillRect(x, y, width, height) { fills.push({ x, y, width, height, color: this.fillStyle }); } });
  const canvas = { getContext: () => primaryFails ? null : paint, getBoundingClientRect: () => rect };
  const secondaryPaint = addPaths({ clearRect() { secondaryFills.length = 0; }, setTransform() {}, fillRect(x, y, width, height) { secondaryFills.push({ x, y, width, height, color: this.fillStyle }); } });
  const secondaryCanvas = { id: "player-spectrum", getContext: () => secondaryFails ? null : secondaryPaint, getBoundingClientRect: () => secondaryRect };
  const meter = { frequencyBinCount: 1024, getByteFrequencyData(data) { data.fill(0); if (frequency === 'all') data.fill(255); else if (frequency !== null) data[frequency] = 255; } };
  class AudioContext extends EventTarget {
    constructor() { super(); contexts++; context = this; this.state = 'running'; this.sampleRate = 48000; this.destination = {}; }
    createAnalyser() { if (analyserFails) throw Error('Unavailable'); return meter; }
    createMediaElementSource(element) { assert.equal(element, audio); sources++; return { connect: node => connections.push(node) }; }
    resume() { resumes++; if (resumeFails) return Promise.reject(Error('Interrupted')); this.state = 'running'; return Promise.resolve(); }
  }
  const window = Object.assign(new EventTarget(), { AudioContext: supported ? AudioContext : undefined, devicePixelRatio: 2, matchMedia: query => query.includes("max-width") ? phoneLayout : motion,
    ResizeObserver: class { constructor(fn) { observer = fn; } observe() {} } });
  const scope = { window, document, navigator: { audioSession: sessionSupported ? session : undefined }, ResizeObserver: window.ResizeObserver,
    requestAnimationFrame(fn) { const id = nextFrame++; frames.set(id, fn); return id; }, cancelAnimationFrame(id) { frames.delete(id); } };
  vm.createContext(scope); vm.runInContext(code, scope);
  const visualizer = scope.createSidebarVisualizer(audio, canvas, secondary ? secondaryCanvas : null, { maxFps, studio });
  const emit = name => audio.dispatchEvent(new Event(name));
  const tick = (elapsed = 40) => { now += elapsed; const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn(now)); };
  return { visualizer, audio, canvas, secondaryCanvas, document, window, session, motion, phoneLayout, fills, secondaryFills, frames, connections, meter, emit, tick,
    contextState(value) { context.state = value; context.dispatchEvent(new Event('statechange')); },
    setFrequency(value) { frequency = value; }, resize(value) { rect = value; observer(); },
    resizeSecondary(value) { secondaryRect = value; observer(); },
    counts: () => ({ contexts, sources, resumes }),
    play() { visualizer.prepare(); audio.paused = false; emit('play'); } };
}

test('silence draws nothing; real frequency input raises bars from the bottom edge', () => {
  const f = fixture(); f.play(); f.tick();
  assert.equal(f.fills.length, 0);
  f.setFrequency('all'); f.tick();
  assert.ok(f.fills.some(row => row.height === 3 && row.y + row.height === 120));
  assert.ok(f.fills.some(row => row.color === '#c1ea8b'));
  assert.ok(f.fills.every(row => row.x >= 0 && row.x + row.width <= 190 && row.y >= 0 && row.y + row.height <= 120));
});

test('frequency position changes the bars; peaks hold then fall after the input drops', () => {
  const f = fixture(); f.play(); f.setFrequency(5); f.tick();
  const lowX = Math.min(...f.fills.map(row => row.x));
  f.audio.paused = true; f.emit('pause'); f.setFrequency(300); f.audio.paused = false; f.emit('play'); f.tick();
  assert.ok(Math.min(...f.fills.map(row => row.x)) > lowX);
  f.setFrequency('all'); for (let i = 0; i < 8; i++) f.tick();
  const top = Math.min(...f.fills.filter(row => row.height === 2).map(row => row.y));
  f.setFrequency(null); f.tick();
  assert.equal(Math.min(...f.fills.filter(row => row.height === 2).map(row => row.y)), top);
  for (let i = 0; i < 20; i++) f.tick();
  assert.ok(Math.min(...f.fills.filter(row => row.height === 2).map(row => row.y)) > top);
});

test('track changes reuse a single audio source and preserve a direct playback path', () => {
  const f = fixture(); f.play();
  f.audio.src = '/api/audio?path=Singles/another.mp3'; f.visualizer.prepare(); f.emit('playing');
  assert.equal(f.counts().contexts, 1); assert.equal(f.counts().sources, 1);
  assert.equal(f.connections.length, 2); assert.equal(f.connections[1], f.meter);
  assert.notEqual(f.connections[0], f.meter);
});

test('pause, buffering, hidden tabs, reduced motion, and a hidden canvas stop drawing', () => {
  const f = fixture(); f.play(); f.setFrequency('all'); f.tick();
  f.emit('waiting'); assert.equal(f.frames.size, 0); assert.equal(f.fills.length, 0);
  f.emit('playing'); assert.equal(f.frames.size, 1);
  f.document.hidden = true; f.document.dispatchEvent(new Event('visibilitychange')); assert.equal(f.frames.size, 0);
  f.document.hidden = false; f.document.dispatchEvent(new Event('visibilitychange')); assert.equal(f.frames.size, 1);
  f.motion.matches = true; f.motion.dispatchEvent(new Event('change')); assert.equal(f.frames.size, 0);
  f.motion.matches = false; f.motion.dispatchEvent(new Event('change')); assert.equal(f.frames.size, 1);
  f.resize({ width: 0, height: 0 }); assert.equal(f.frames.size, 0);
  f.resize({ width: 175, height: 90 }); assert.equal(f.frames.size, 1);
  assert.equal(f.canvas.width, 350); assert.equal(f.canvas.height, 180);
  f.audio.paused = true; f.emit('pause'); assert.equal(f.frames.size, 0); assert.equal(f.fills.length, 0);
});

test('unsupported or failing analysis leaves the media element untouched', () => {
  for (const options of [{ supported: false }, { analyserFails: true }]) {
    const f = fixture(options); f.visualizer.prepare(); f.visualizer.prepare();
    assert.equal(f.counts().sources, 0); assert.equal(f.frames.size, 0);
  }
});

test('mobile and sidebar canvases share one analyser and follow the visible layout', () => {
  const f = fixture({ secondary: true }); f.play(); f.setFrequency('all'); f.tick();
  assert.ok(f.fills.length > 0); assert.equal(f.secondaryFills.length, 0);
  f.resize({ width: 0, height: 0 }); f.resizeSecondary({ width: 360, height: 128 }); f.tick();
  assert.equal(f.fills.length, 0); assert.ok(f.secondaryFills.length > 0);
  assert.ok(f.secondaryFills.every(row => row.x >= 0 && row.x + row.width <= 360 && row.y >= 0 && row.y + row.height <= 128));
  assert.equal(f.secondaryCanvas.width, 720);
  f.visualizer.prepare();
  assert.equal(f.counts().contexts, 1); assert.equal(f.counts().sources, 1); assert.equal(f.connections.length, 2);
  f.emit('waiting'); assert.equal(f.secondaryFills.length, 0); assert.equal(f.frames.size, 0);
  f.emit('playing'); f.tick(); assert.ok(f.secondaryFills.length > 0);
  f.motion.matches = true; f.motion.dispatchEvent(new Event('change'));
  assert.equal(f.secondaryFills.length, 0); assert.equal(f.frames.size, 0);
  f.motion.matches = false; f.motion.dispatchEvent(new Event('change')); f.tick();
  f.document.hidden = true; f.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.secondaryFills.length, 0); assert.equal(f.frames.size, 0);
  f.document.hidden = false; f.document.dispatchEvent(new Event('visibilitychange')); f.tick();
  f.audio.paused = true; f.emit('pause');
  assert.equal(f.secondaryFills.length, 0); assert.equal(f.frames.size, 0);
});

test('one unavailable canvas does not disable the other canvas or create another audio path', () => {
  for (const options of [{ secondaryFails: true }, { primaryFails: true }]) {
    const f = fixture({ secondary: true, ...options });
    f.resizeSecondary({ width: 360, height: 128 });
    f.play(); f.setFrequency('all'); f.tick();
    assert.ok((options.primaryFails ? f.secondaryFills : f.fills).length > 0);
    assert.equal(f.counts().contexts, 1); assert.equal(f.counts().sources, 1);
    assert.equal(f.connections.length, 2);
  }
});

test('music session is declared with or without Web Audio, and optional API failures are harmless', () => {
  for (const supported of [true, false]) {
    const f = fixture({ supported });
    assert.equal(f.session.type, 'playback');
    f.play();
  }
  for (const options of [{ sessionSupported: false }, { sessionFails: true }]) {
    const f = fixture(options); f.play(); f.setFrequency('all'); f.tick();
    assert.ok(f.fills.length > 0);
  }
});

test('a suspended context recovers during playback while hidden, without starting canvas drawing', async () => {
  const f = fixture(); f.play();
  f.document.hidden = true; f.document.dispatchEvent(new Event('visibilitychange'));
  f.contextState('suspended');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.counts().resumes, 1);
  assert.equal(f.frames.size, 0);
  assert.equal(f.counts().sources, 1);
  f.document.hidden = false; f.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.frames.size, 1);
});

test('interruption recovery waits for the session to become active and respects paused/ended/error media', async () => {
  const f = fixture(); f.play();
  f.session.state = 'interrupted'; f.session.dispatchEvent(new Event('statechange'));
  f.contextState('interrupted');
  f.document.dispatchEvent(new Event('pointerdown'));
  assert.equal(f.counts().resumes, 0);
  f.session.state = 'active'; f.session.dispatchEvent(new Event('statechange'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.counts().resumes, 1);
  for (const [property, value] of [['paused', true], ['ended', true], ['error', {}]]) {
    const p = fixture(); p.play(); p.audio[property] = value;
    p.contextState('suspended');
    p.window.dispatchEvent(new Event('pageshow'));
    p.document.dispatchEvent(new Event('visibilitychange'));
    p.session.dispatchEvent(new Event('statechange'));
    assert.equal(p.counts().resumes, 0);
    assert.equal(p.frames.size, 0);
  }
});

test('recovery requests coalesce and a rejected resume does not loop; explicit play can retry', async () => {
  const f = fixture({ resumeFails: true }); f.play();
  f.contextState('suspended');
  f.window.dispatchEvent(new Event('pageshow'));
  f.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(f.counts().resumes, 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.frames.size, 0);
  assert.equal(f.counts().resumes, 1);
  f.visualizer.prepare();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.counts().resumes, 2);
  assert.equal(f.counts().sources, 1);
});

test('mobile spectrum resumes after a buffered seek without another playing event', () => {
  const f = fixture({ secondary: true });
  f.resize({ width: 0, height: 0 }); f.resizeSecondary({ width: 390, height: 156 });
  f.audio.readyState = 4; f.audio.seeking = false;
  f.play(); f.setFrequency('all'); f.tick(); assert.ok(f.secondaryFills.length > 0);
  f.audio.seeking = true; f.emit('seeking');
  assert.equal(f.frames.size, 0); assert.equal(f.secondaryFills.length, 0);
  f.audio.seeking = false; f.emit('seeked'); f.tick();
  assert.ok(f.secondaryFills.length > 0);
  assert.equal(f.counts().contexts, 1); assert.equal(f.counts().sources, 1);
});

test('seek recovery waits for playable data and a completed seek, with one drawing loop', () => {
  const f = fixture({ secondary: true });
  f.resize({ width: 0, height: 0 }); f.resizeSecondary({ width: 390, height: 156 });
  f.play(); f.setFrequency('all');
  for (let i = 0; i < 3; i++) {
    f.audio.seeking = true; f.emit('seeking');
    f.audio.readyState = 4; f.emit('canplay'); assert.equal(f.frames.size, 0);
    f.audio.seeking = false; f.audio.readyState = 2; f.emit('seeked'); assert.equal(f.frames.size, 0);
    f.audio.readyState = 3; f.emit('canplay'); f.emit('seeked');
    assert.equal(f.frames.size, 1); f.tick(); assert.ok(f.secondaryFills.length > 0);
  }
  assert.equal(f.counts().contexts, 1); assert.equal(f.counts().sources, 1);
});

test('seek completion cannot restart drawing when paused, hidden, reduced-motion, ended or failed', () => {
  for (const mode of ['paused', 'hidden', 'reduced', 'ended', 'error']) {
    const f = fixture({ secondary: true });
    f.resize({ width: 0, height: 0 }); f.resizeSecondary({ width: 390, height: 156 });
    f.play(); f.setFrequency('all'); f.audio.seeking = true; f.emit('seeking');
    if (mode === 'paused') f.audio.paused = true;
    if (mode === 'hidden') f.document.hidden = true;
    if (mode === 'reduced') f.motion.matches = true;
    if (mode === 'ended') f.audio.ended = true;
    if (mode === 'error') f.audio.error = {};
    f.audio.seeking = false; f.audio.readyState = 4; f.emit('seeked'); f.emit('canplay'); f.tick();
    assert.equal(f.frames.size, 0, mode); assert.equal(f.secondaryFills.length, 0, mode);
  }
});


test('the Wasm host can draw at 60 FPS without extra audio connections or paused work', () => {
  const f = fixture({ maxFps: 60 }); f.play(); f.setFrequency('all');
  for (let i = 0; i < 120; i++) { f.tick(1000/60); assert.ok(f.fills.length > 0); }
  assert.equal(f.counts().sources, 1);
  f.audio.paused = true; f.emit('pause');
  assert.equal(f.frames.size, 0); assert.equal(f.fills.length, 0);
});

test('Studio header and expanded player share live input at the mockup pixel pitches', () => {
  const f = fixture({ studio: true, secondary: true, maxFps: 60 });
  f.resize({ width: 910, height: 239 });
  f.play(); f.tick();
  assert.equal(f.fills.length, 0);
  f.setFrequency('all'); f.tick();
  assert.equal(f.fills.filter(r => r.y === 236 && r.width === 5).length, 130);
  f.phoneLayout.matches = true;
  f.resize({ width: 390, height: 185 }); f.tick();
  assert.equal(f.fills.filter(r => r.y === 183 && r.width === 3).length, 78);
  assert.ok(f.fills.some(r => r.height === 2 && r.y < 92), 'phone bars rise into the upper half of the album header');
  f.resize({ width: 0, height: 0 });
  f.resizeSecondary({ width: 335, height: 65 }); f.tick();
  assert.equal(new Set(f.secondaryFills.map(r => r.x)).size, 52);
  assert.ok(f.secondaryFills.every(r => r.color === '#abe884'));
  assert.equal(f.counts().sources, 1);
  f.audio.paused = true; f.emit('pause');
  assert.equal(f.secondaryFills.length, 0);
});
