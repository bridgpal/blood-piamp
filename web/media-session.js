"use strict";

// Optional OS controls. The media element remains the source of playback truth.
function createMediaSession(audio, handlers) {
  const session = navigator.mediaSession;
  if (!session) return { setTrack() {}, updateMetadata() {}, clear() {} };
  let hasTrack = false, metadataReady = false, waiting = false;

  function position() {
    if (typeof session.setPositionState !== "function") return;
    const duration = audio.duration;
    try {
      if (!hasTrack || !metadataReady || audio.error || !Number.isFinite(duration) || duration <= 0) {
        session.setPositionState();
      } else {
        session.setPositionState({
          duration,
          position: Math.max(0, Math.min(duration, Number.isFinite(audio.currentTime) ? audio.currentTime : 0)),
          playbackRate: Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1,
        });
      }
    } catch { /* Position reporting must never interrupt playback. */ }
  }
  function sync() {
    try {
      session.playbackState = !hasTrack ? "none"
        : audio.paused || audio.ended || audio.error || waiting ? "paused" : "playing";
    } catch { /* Optional browser support. */ }
    position();
  }
  function updateMetadata(metadata) {
    if (!hasTrack || typeof MediaMetadata !== "function") return;
    try { session.metadata = new MediaMetadata(metadata); } catch { /* Keep audio usable if metadata is rejected. */ }
  }
  function setTrack(metadata, canStep = true) {
    hasTrack = true; metadataReady = false; waiting = false;
    // Drop the previous song's timeline before the next resource has loaded.
    try { session.metadata = null; session.playbackState = "paused"; } catch { /* Optional browser support. */ }
    updateMetadata(metadata); position();
    configureActions(canStep);
  }
  function clear() {
    hasTrack = false; metadataReady = false; waiting = false;
    configureActions();
    try { session.metadata = null; } catch { /* Optional browser support. */ }
    sync();
  }
  function seek(time, fast = false) {
    if (!hasTrack || !metadataReady || !Number.isFinite(time) || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const target = Math.max(0, Math.min(audio.duration, time));
    try {
      if (fast && typeof audio.fastSeek === "function") audio.fastSeek(target);
      else audio.currentTime = target;
    } catch { /* The resource may have become unavailable during the action. */ }
    sync();
  }
  function skip(direction, details) {
    const offset = details?.seekOffset ?? 10;
    if (Number.isFinite(offset) && offset > 0) seek(audio.currentTime + direction * offset);
  }
  function bind(action, handler) {
    try { session.setActionHandler(action, hasTrack ? handler : null); } catch { /* Unsupported actions are independent. */ }
  }
  // Some lock screens share the same two buttons for track changes and time skips.
  // Keep absolute scrubbing in both modes. Only offer skips for a lone track.
  function configureActions(canStep = false) {
    for (const name of ["play", "pause", "stop"]) bind(name, handlers[name]);
    bind("seekto", null);
    bind("seekbackward", !canStep ? details => skip(-1, details) : null);
    bind("seekforward", !canStep ? details => skip(1, details) : null);
    bind("previoustrack", canStep ? handlers.previoustrack : null);
    bind("nexttrack", canStep ? handlers.nexttrack : null);
  }
  audio.addEventListener("loadedmetadata", () => {
    // WebKit can omit seeking from its command list until the resource has a timeline.
    metadataReady = hasTrack;
    sync();
    if (hasTrack) bind("seekto", details => seek(details?.seekTime, details?.fastSeek));
  });
  audio.addEventListener("emptied", () => { metadataReady = false; waiting = false; sync(); });
  audio.addEventListener("waiting", () => { waiting = true; sync(); });
  for (const event of ["play", "playing", "pause", "ended", "error"]) {
    audio.addEventListener(event, () => { waiting = false; sync(); });
  }
  for (const event of ["timeupdate", "durationchange", "ratechange", "seeking", "seeked"]) audio.addEventListener(event, sync);
  return { setTrack, updateMetadata, clear };
}
