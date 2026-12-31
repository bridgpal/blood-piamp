const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(new URL('../web/media-session.js', `file://${__filename}`), 'utf8');

function fixture({ supported = true, metadata = true, position = true, reject = [] } = {}) {
  const audio = new EventTarget();
  Object.assign(audio, { paused: true, ended: false, error: null, duration: NaN, currentTime: 0, playbackRate: 1 });
  const actions = new Map(), positions = [], calls = [];
  const session = {
    playbackState: 'none', metadata: null,
    setActionHandler(name, fn) {
      if (reject.includes(name)) throw new Error('Unsupported action');
      if (fn === null) actions.delete(name);
      else actions.set(name, fn);
    },
  };
  if (position) session.setPositionState = state => positions.push(state ? JSON.parse(JSON.stringify(state)) : null);
  const context = vm.createContext({
    navigator: supported ? { mediaSession: session } : {},
    MediaMetadata: metadata ? class { constructor(value) { Object.assign(this, value); } } : undefined,
  });
  vm.runInContext(code, context);
  const handlers = Object.fromEntries(['play', 'pause', 'previoustrack', 'nexttrack', 'stop'].map(name => [name, () => calls.push(name)]));
  const bridge = context.createMediaSession(audio, handlers);
  const emit = name => audio.dispatchEvent(new Event(name));
  const track = (canStep = true) => bridge.setTrack({ title: 'Filename', artist: '', album: 'Folder', artwork: [] }, canStep);
  const load = () => { audio.duration = 120; emit('loadedmetadata'); };
  return { audio, session, actions, positions, calls, bridge, emit, track, load };
}

test('filename metadata replaces the previous song immediately, before tags and duration arrive', () => {
  const f = fixture(); f.track(); f.load();
  f.bridge.updateMetadata({ title: 'Tagged title', artist: 'Artist', album: 'Album', artwork: [{ src: 'https://example.test/cover' }] });
  assert.equal(f.session.metadata.title, 'Tagged title');
  f.bridge.setTrack({ title: 'Second filename', artwork: [] });
  assert.equal(f.session.metadata.title, 'Second filename');
  assert.equal(f.session.metadata.artwork.length, 0);
  assert.equal(f.positions.at(-1), null, 'the old duration must not appear on the new song');
  f.bridge.updateMetadata({ title: 'Second filename', artwork: [{ src: 'https://example.test/fallback-cover' }] });
  assert.equal(f.session.metadata.artwork[0].src, 'https://example.test/fallback-cover');
});

test('playback, buffering, pause and end report state and a bounded timeline', () => {
  const f = fixture(); f.track(); f.load();
  assert.equal(f.session.playbackState, 'paused');
  f.audio.paused = false; f.emit('playing');
  assert.equal(f.session.playbackState, 'playing');
  f.audio.currentTime = 42; f.emit('timeupdate');
  assert.deepEqual(f.positions.at(-1), { duration: 120, position: 42, playbackRate: 1 });
  f.emit('waiting'); assert.equal(f.session.playbackState, 'paused');
  f.emit('playing'); assert.equal(f.session.playbackState, 'playing');
  f.audio.playbackRate = 1.5; f.emit('ratechange');
  assert.equal(f.positions.at(-1).playbackRate, 1.5);
  f.audio.paused = true; f.emit('pause'); assert.equal(f.session.playbackState, 'paused');
  f.audio.currentTime = 121; f.audio.ended = true; f.emit('ended');
  assert.equal(f.session.playbackState, 'paused');
  assert.equal(f.positions.at(-1).position, 120);
});

test('scrubbing clamps to the track and uses accurate seeking for the final action', () => {
  const f = fixture(); f.track();
  assert.ok(!f.actions.has('seekto'), 'do not offer scrubbing until metadata is ready');
  f.load();
  const fast = []; f.audio.fastSeek = time => { fast.push(time); f.audio.currentTime = time; };
  f.actions.get('seekto')({ seekTime: 60, fastSeek: true });
  assert.deepEqual(fast, [60]);
  f.actions.get('seekto')({ seekTime: 61 });
  assert.equal(f.audio.currentTime, 61);
  assert.deepEqual(fast, [60]);
  f.actions.get('seekto')({ seekTime: -10 }); assert.equal(f.audio.currentTime, 0);
  f.actions.get('seekto')({ seekTime: 999 }); assert.equal(f.audio.currentTime, 120);
  f.actions.get('seekto')({ seekTime: NaN }); assert.equal(f.audio.currentTime, 120);
});

test('only expose track changes for sequences and time skips for standalone tracks', () => {
  const f = fixture();
  assert.equal(f.actions.size, 0);
  f.track(); f.load();
  assert.ok(!f.actions.has('seekforward') && !f.actions.has('seekbackward'));
  f.track(false); f.load(); f.audio.currentTime = 50;
  assert.ok(!f.actions.has('nexttrack') && !f.actions.has('previoustrack'));
  f.actions.get('seekbackward')({ seekOffset: 15 }); assert.equal(f.audio.currentTime, 35);
  f.actions.get('seekforward')({}); assert.equal(f.audio.currentTime, 45);
  f.actions.get('seekforward')({ seekOffset: Infinity }); assert.equal(f.audio.currentTime, 45);
  f.actions.get('seekbackward')({ seekOffset: -5 }); assert.equal(f.audio.currentTime, 45);
  f.actions.get('seekto')({ seekTime: 27 });
  assert.equal(f.audio.currentTime, 27);
  assert.equal(f.audio.paused, true);
  f.track(); f.load();
  assert.ok(!f.actions.has('seekforward') && !f.actions.has('seekbackward'));
  for (const name of ['play', 'pause', 'previoustrack', 'nexttrack', 'stop']) f.actions.get(name)({ action: name });
  assert.deepEqual(f.calls, ['play', 'pause', 'previoustrack', 'nexttrack', 'stop']);
});

test('clearing the player releases OS metadata and later audio events cannot resurrect it', () => {
  const f = fixture(); f.track(); f.load(); f.audio.paused = false; f.emit('playing');
  const lateSeek = f.actions.get('seekto');
  f.bridge.clear();
  assert.equal(f.actions.size, 0);
  f.bridge.updateMetadata({ title: 'Late response' });
  f.emit('loadedmetadata'); f.emit('timeupdate');
  assert.equal(f.session.playbackState, 'none');
  assert.equal(f.session.metadata, null);
  assert.equal(f.positions.at(-1), null);
  lateSeek({ seekTime: 50 }); assert.equal(f.audio.currentTime, 0);
});

test('unknown duration, unloaded resources and playback errors clear the system timeline', () => {
  const f = fixture(); f.track(); f.load();
  f.audio.duration = Infinity; f.emit('durationchange'); assert.equal(f.positions.at(-1), null);
  f.audio.duration = 120; f.emit('durationchange'); assert.equal(f.positions.at(-1).duration, 120);
  f.audio.error = new Error('Network unavailable'); f.emit('error');
  assert.equal(f.session.playbackState, 'paused'); assert.equal(f.positions.at(-1), null);
  f.audio.error = null; f.emit('emptied'); assert.equal(f.positions.at(-1), null);
});

test('partial browser support and rejecting APIs never disable ordinary playback', () => {
  for (const options of [{ supported: false }, { metadata: false }, { position: false }, { reject: ['seekto', 'seekbackward'] }]) {
    const f = fixture(options);
    assert.doesNotThrow(() => { f.track(); f.load(); f.emit('playing'); });
    if (options.supported !== false) {
      f.actions.get('nexttrack')(); assert.deepEqual(f.calls, ['nexttrack']);
    }
    assert.doesNotThrow(() => f.bridge.clear());
  }
  const f = fixture();
  f.session.setPositionState = () => { throw new Error('Rejected position'); };
  Object.defineProperty(f.session, 'metadata', { set() { throw new Error('Rejected metadata'); } });
  assert.doesNotThrow(() => { f.track(); f.load(); f.bridge.updateMetadata({ title: 'Song' }); f.bridge.clear(); });
});
