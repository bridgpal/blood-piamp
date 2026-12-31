"use strict";

// Browser services only: Wasm owns navigation, filtering, sequencing and UI declarations.
(async () => {
  const $ = (id) => document.getElementById(id);
  const audio = $("audio");
  const content = $("content");
  const spectrum = createSidebarVisualizer(audio, $("spectrum"), $("player-spectrum"), { maxFps: 60, studio: true });
  const apiUrl = (endpoint, path) => `/api/${endpoint}?${new URLSearchParams({ path })}`;
  const folderOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
  const label = (name) => name.replace(/\.[^.]+$/, "");
  const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(`piamp:${key}`)) ?? fallback; } catch { return fallback; } };
  const save = (key, value) => { try { localStorage.setItem(`piamp:${key}`, JSON.stringify(value)); return true; } catch { return false; } };
  const clock = (n) => { n = Math.max(0, Math.floor(Number(n) || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`; };
  const random = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let wasm, handle, input = 0, inputSize = 0, output = 0, outputSize = 0;
  let active = null, view = null, trackToken = 0, loaded = false, navigating = false;
  let playAttempt = null;
  let pointerSeeking = false, viewportFrame = 0, toastTimer, pendingNavigation = 0;
  const metadataCache = new Map();
  const systemMedia = createMediaSession(audio, {
    play: () => { if (audio.paused || audio.error) play(); else spectrum.prepare(); },
    pause: pausePlayback,
    previoustrack: () => dispatch("previous", { value: random() }),
    nexttrack: () => dispatch("next", { value: random() }),
    stop: () => { pausePlayback(); if (audio.readyState) audio.currentTime = 0; },
  });

  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [key, value] of Object.entries({ class: "icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(key, value);
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", `/icons.svg#${name}`);
    svg.append(use);
    return svg;
  }

  function toast(text) {
    clearTimeout(toastTimer);
    $("toast").textContent = text;
    $("toast").hidden = !text;
    if (text) toastTimer = setTimeout(() => { $("toast").hidden = true; }, 3500);
  }

  const player = document.querySelector(".player-window");
  const mast = document.querySelector(".mast");
  const mobile = matchMedia("(max-width: 700px)");
  const coarse = matchMedia("(pointer: coarse)");
  const isSingle = path => /^singles\//i.test(path);
  const trackName = title => {
    const match = /^(.+?) - (.+)$/.exec(title);
    return match && !/^\d+$/.test(match[1].trim()) ? {title: match[2], artist: match[1]} : {title, artist: ""};
  };
  const albumName = path => {
    const name = path.split("/").pop();
    const split = name.indexOf(" - ");
    return split > 0 && name.slice(split + 3).trim()
      ? { title: name.slice(split + 3).trim(), artist: name.slice(0, split).trim() }
      : { title: name, artist: "" };
  };

  // One tiny same-origin sample per decoded sleeve. Never scan tracks for colors.
  const sleeveColors = new Map();
  function sleeveColor(image) {
    const url = image.currentSrc || image.src;
    if (sleeveColors.has(url)) return sleeveColors.get(url);
    try {
      const sample = document.createElement("canvas");
      sample.width = sample.height = 8;
      const ctx = sample.getContext("2d");
      ctx.drawImage(image, 0, 0, 8, 8);
      const pixels = ctx.getImageData(0, 0, 8, 8).data;
      let total = 0;
      const rgb = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) {
        const [r, g, b, a] = pixels.subarray(i, i + 4);
        const weight = a * (1 + Math.max(r, g, b) - Math.min(r, g, b));
        total += weight;
        for (let j = 0; j < 3; j++) rgb[j] += pixels[i + j] * weight;
      }
      if (total) {
        const color = `rgb(${rgb.map(c => Math.round(3 + c / total * .48)).join(" ")})`;
        if (sleeveColors.size >= 32) sleeveColors.delete(sleeveColors.keys().next().value);
        sleeveColors.set(url, color);
        return color;
      }
    } catch { /* Missing or unreadable art uses the neutral mast. */ }
    return "";
  }

  let sleevePath = "";
  function updateSleeve(path) {
    if (sleevePath === path) return;
    sleevePath = path;
    mast.style.removeProperty("--album-color");
    const image = $("album-image");
    image.hidden = true;
    if (!path) { image.removeAttribute("src"); return; }
    image.onload = () => {
      if (path !== sleevePath) return;
      image.hidden = false;
      mast.style.setProperty("--album-color", sleeveColor(image));
    };
    image.src = apiUrl("cover", path);
  }

  const savedAlbums = stored("recent", []);
  const recentLimit = 5;
  let recent = Array.isArray(savedAlbums)
    ? savedAlbums.filter(p => typeof p === "string" && /^albums\/[^/]/i.test(p) && !p.split("/").some(part => part.startsWith("."))).slice(0, recentLimit)
    : [];
  function showRecent() {
    $("recent").hidden = !recent.length;
    if (mobile.matches) return;
    $("recent-list").replaceChildren(...recent.map((path, index) => {
      const row = document.createElement("div");
      row.className = "recent-row";
      const item = document.createElement("button");
      item.dataset.path = path;
      const { title, artist } = albumName(path);
      const thumb = document.createElement("span");
      thumb.className = "thumb";
      const img = new Image();
      img.alt = "";
      img.onerror = () => img.remove();
      img.src = apiUrl("cover", path);
      thumb.append(icon("disc-3"), img);
      const caption = document.createElement("span");
      caption.className = "caption";
      const heading = document.createElement("span"), by = document.createElement("small");
      heading.textContent = title;
      by.textContent = artist;
      caption.append(heading, by);
      item.append(thumb, caption);
      const remove = document.createElement("button");
      remove.className = "remove-recent";
      remove.title = "Remove from recent albums";
      remove.setAttribute("aria-label", `Remove ${title} from recent albums`);
      remove.append(icon("x"));
      remove.onclick = () => {
        recent = recent.filter(old => old !== path);
        if (!save("recent", recent)) toast("Recent albums could only be updated for this session.");
        showRecent();
        const remaining = $("recent-list").querySelectorAll("[data-path]");
        (remaining[index] || remaining[index - 1] || document.querySelector(".nav-item")).focus({ preventScroll: true });
      };
      row.append(item, remove);
      return row;
    }));
  }
  // Consume a new album selection once, after audio actually starts.
  let pendingAlbum = "";
  audio.addEventListener("playing", () => {
    if (!pendingAlbum || audio.paused || audio.readyState < 2) return;
    const path = pendingAlbum;
    pendingAlbum = "";
    if (recent.includes(path)) return;
    recent = [path, ...recent].slice(0, recentLimit);
    save("recent", recent);
    showRecent();
  });

  const display = player.querySelector(".track-display");
  let opener = $("expand");
  // Keep the URL unchanged. Each visit has its own filter and logical scroll
  // position, captured on departure rather than writing history on every scroll.
  const visits = new Map();
  let route = null;
  let home = "";
  history.scrollRestoration = "manual";
  function rememberVisit() {
    if (!route || !view?.listed) return;
    visits.delete(route.id);
    visits.set(route.id, { query: view.query, offset: Math.floor(logicalTop()) });
    if (visits.size > 128) visits.delete(visits.keys().next().value);
  }
  function visit(path, expanded = false) {
    if (!path || (route?.path === path && route.expanded === expanded)) return;
    rememberVisit();
    const next = { id: random(), path, expanded, from: route && !route.expanded ? route.path : null };
    try {
      if (route) history.pushState({ piamp: next }, "");
      else history.replaceState({ piamp: next }, "");
      route = next;
    } catch {
      // A browser can throttle history writes. Keep ordinary navigation usable.
      route = null;
    }
  }
  function restoreVisit(next) {
    rememberVisit();
    // A reload keeps the folder, but there is no track to expand until Play.
    const open = next.expanded && !!active;
    route = { ...next, expanded: open };
    if (open !== player.classList.contains("expanded")) expand(open, opener);
    const saved = visits.get(next.id);
    // Closing the player normally just uncovers the existing library.
    if (next.path !== view.path || (saved && (saved.query !== view.query ||
        saved.offset !== Math.floor(logicalTop())))) {
      dispatch("navigate", { text: next.path, saved });
    }
  }
  window.addEventListener("popstate", event => {
    if (loaded && route && event.state?.piamp) restoreVisit(event.state.piamp);
  });

  function closePlayer() {
    if (route?.expanded) history.back();
    else expand(false);
  }
  function expand(open, source) {
    if (open) {
      opener = source;
      $("toast").hidden = true;
      // The expanded title is static text, outside the compact player's button.
      $("expand").after(display);
    } else {
      $("now-art").after(display);
    }
    player.classList.toggle("expanded", open);
    $("workspace").inert = open;
    for (const id of ["expand", "go-playing"]) $(id).setAttribute("aria-expanded", String(open));
    if (open) player.scrollTop = 0;
    const returnTo = opener === $("go-playing") && mobile.matches ? $("expand") : opener;
    (open ? $("collapse") : returnTo).focus({ preventScroll: true });
  }
  function searchVisible(open) {
    $("open-search").setAttribute("aria-expanded", String(open));
    if (open) $("search").focus();
  }
  function setVisualizer(enabled) {
    $("spectrum").hidden = !enabled;
    $("viz-switch").setAttribute("aria-pressed", String(enabled));
  }
  function message(text = "") { $("message").textContent = text; $("message").hidden = !text; }

  const retryDelayMs = 400;
  const folderUnavailable = "Couldn’t load this folder. Check your connection and try again.";
  const accessRequired = "Refresh the page to check your access.";
  async function request(endpoint, path) {
    const response = await fetch(apiUrl(endpoint, path), { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw Object.assign(new Error("Request failed"), { status: response.status });
    return response.json();
  }
  // Validate before caching. Opening an album and playing its first track
  // share the same in-flight request, including its one retry.
  const loadLibrary = createLibraryLoader(async (path) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await request("library", path);
        if (data?.path === path && typeof data.name === "string" &&
            (data.parent == null || typeof data.parent === "string") && Array.isArray(data.entries) &&
            data.entries.every(e => typeof e?.name === "string" && typeof e.path === "string" &&
              (e.extension == null || typeof e.extension === "string") &&
              (e.kind === "folder" || e.kind === "track"))) return data;
      } catch (error) {
        if (error.status && error.status < 500 && error.status !== 408) throw error;
      }
      if (!attempt) await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    }
    throw new Error(folderUnavailable);
  });

  // Patch keyed rows/cards in place. Scrolling moves a small window, retaining decoded art,
  // native focus and existing nodes shared by the old and new windows.
  function key(node) { return node.nodeType === 1 ? node.getAttribute("data-key") : null; }
  function compatible(a, b) { return a.nodeType === b.nodeType && a.nodeName === b.nodeName && key(a) === key(b); }
  function patch(parent, fragment) {
    const indexed = new Map([...parent.childNodes].filter((n) => key(n)).map((n) => [key(n), n]));
    let cursor = parent.firstChild;
    for (const wanted of [...fragment.childNodes]) {
      const wantedKey = key(wanted);
      let node = wantedKey ? indexed.get(wantedKey) : cursor;
      if (!node || !compatible(node, wanted)) {
        node = wanted.cloneNode(true);
        parent.insertBefore(node, cursor);
      } else {
        if (node !== cursor) parent.insertBefore(node, cursor);
        if (node.nodeType === 3) {
          if (node.nodeValue !== wanted.nodeValue) node.nodeValue = wanted.nodeValue;
        } else {
          for (const attr of [...node.attributes]) {
            if (attr.name === "style" && wanted.matches(".tracks-section[data-first]")) continue;
            if (!wanted.hasAttribute(attr.name) && !(node.tagName === "IMG" && (attr.name === "hidden" || attr.name === "data-failed-src"))) node.removeAttribute(attr.name);
          }
          for (const attr of wanted.attributes) if (node.getAttribute(attr.name) !== attr.value) node.setAttribute(attr.name, attr.value);
          patch(node, wanted);
        }
      }
      indexed.delete(wantedKey);
      cursor = node.nextSibling;
    }
    while (cursor) { const next = cursor.nextSibling; cursor.remove(); cursor = next; }
    for (const node of indexed.values()) node.remove();
  }
  // Blood windows use a fixed row unit. Only the browser knows where a filename
  // wraps. Keep a prefix sum of extra pixels for measured rows in the active list.
  let wrapped = null;
  function logicalTop() {
    const y = Math.max(0, content.scrollTop);
    if (!wrapped || y <= wrapped.origin) return y;
    const { origin, size, extra } = wrapped;
    let lo = 0, hi = extra.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (mid * size + extra[mid] <= y - origin) lo = mid;
      else hi = mid - 1;
    }
    const base = origin + lo * size;
    const height = size + (extra[lo + 1] ?? extra[lo]) - extra[lo];
    return base + (y - base - extra[lo]) * size / height;
  }
  function physicalTop(y) {
    if (!wrapped || y <= wrapped.origin) return y;
    const { origin, size, extra } = wrapped;
    const row = Math.min(extra.length - 1, Math.floor((y - origin) / size));
    const fraction = (y - origin) / size - row;
    return y + extra[row] + fraction * ((extra[row + 1] ?? extra[row]) - extra[row]);
  }
  function layoutFiles(anchor) {
    const list = content.querySelector('.tracks-section[data-first]');
    if (!list) { wrapped = null; return; }
    const first = Number(list.dataset.first), size = Number(list.dataset.size), count = Number(list.dataset.count);
    const width = list.clientWidth;
    if (!wrapped || wrapped.width !== width || wrapped.size !== size || wrapped.extra.length !== count + 1) {
      wrapped = { width, size, extra: new Int32Array(count + 1) };
    }
    const { extra } = wrapped;
    wrapped.origin = Math.round(list.getBoundingClientRect().top - content.getBoundingClientRect().top + content.scrollTop);
    const end = first + list.children.length, previous = extra[end];
    for (let i = first; i < end; i++) {
      extra[i + 1] = extra[i] + Math.max(0, list.children[i - first].offsetHeight - size);
    }
    const delta = extra[end] - previous;
    if (delta) for (let i = end + 1; i <= count; i++) extra[i] += delta;
    list.style.paddingTop = (first * size + extra[first]) + "px";
    list.style.paddingBottom = ((count - end) * size + extra[count] - extra[end]) + "px";
    const top = physicalTop(anchor);
    if (Math.abs(content.scrollTop - top) > 1) content.scrollTop = top;
  }
  function mount(html, anchor = 0) {
    const template = document.createElement("template");
    template.innerHTML = html;
    patch(content, template.content);
    layoutFiles(anchor);
  }
  content.addEventListener("error", (event) => {
    if (event.target.tagName === "IMG") { event.target.hidden = true; event.target.dataset.failedSrc = event.target.src; }
  }, true);

  function dimensions() {
    const style = getComputedStyle(content);
    return {
      offset: Math.floor(logicalTop()),
      height: Math.max(100, content.clientHeight),
      width: Math.max(120, Math.floor(content.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))),
      mobile: mobile.matches, coarse: coarse.matches,
    };
  }

  function buffer(which, size) {
    if (which === "input") {
      if (size > inputSize) { if (input) wasm.blood_free(input, inputSize); inputSize = Math.max(size, 4096); input = wasm.blood_alloc(inputSize, 16) >>> 0; }
      if (!input) throw new Error("Unable to allocate Wasm input.");
      return input;
    }
    if (size > outputSize) { if (output) wasm.blood_free(output, outputSize); outputSize = Math.max(size, 65536); output = wasm.blood_alloc(outputSize, 16) >>> 0; }
    if (!output) throw new Error("Unable to allocate Wasm output.");
    return output;
  }

  function dispatch(kind, data = {}) {
    if (!loaded) return;
    const bytes = encoder.encode(JSON.stringify({ kind, ...dimensions(), ...data }));
    const ptr = buffer("input", bytes.length);
    new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
    const length = wasm.piamp_event(handle, ptr, bytes.length) >>> 0;
    if (!length) throw new Error("PiAmp rejected an invalid browser event.");
    const out = buffer("output", length);
    const copied = wasm.piamp_read(handle, out, outputSize) >>> 0;
    if (copied !== length) throw new Error("PiAmp returned an inconsistent view.");
    const reply = JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, out, length)));
    if (kind === "viewport") {
      // Blood already marked the selected row. A scroll never changes the header or player.
      view = reply;
      if (reply.html !== null) mount(reply.html, logicalTop());
    } else {
      if (kind === "search" || kind === "library") wrapped = null;
      // Track advances within the same play order must not undo a sidebar removal.
      if (reply.playback && !["next", "previous", "ended"].includes(kind)) {
        const path = folderOf(reply.playback.path);
        pendingAlbum = /^albums\//i.test(path) ? path : "";
      }
      apply(reply);
    }
    return reply;
  }

  function apply(reply) {
    const changingFolder = view?.path !== reply.path;
    if (reply.load !== null && changingFolder && route?.path !== reply.path) visit(reply.path);
    view = reply;
    if (changingFolder) toast("");
    // Audio starts in the original gesture before any DOM construction or metadata request.
    if (reply.playback) startTrack(reply.playback, reply.can_step, reply.playback_title);
    else if (reply.control === "toggle") {
      if (playAttempt?.timer || (!audio.paused && !audio.ended && !audio.error)) pausePlayback();
      else play();
    } else if (reply.control === "stop") pausePlayback();
    for (const name of ["shuffle", "repeat"]) {
      if ($(name).getAttribute("aria-pressed") !== String(reply[name])) {
        $(name).classList.toggle("active", reply[name]);
        $(name).setAttribute("aria-pressed", String(reply[name]));
        save(name, reply[name]);
      }
    }
    if (reply.html !== null) mount(reply.html, reply.scroll ?? logicalTop());
    if (reply.scroll !== null && reply.load === null && !wrapped) content.scrollTop = reply.scroll;
    const album = reply.album;
    const { title, artist } = album ? albumName(reply.path) : { title: reply.title, artist: "" };
    const albums = /^albums$/i.test(reply.path);
    $("workspace").dataset.section = album ? "album" : albums ? "albums" : reply.path ? "singles" : "root";
    mast.classList.toggle("album", album);
    mast.querySelector(".kicker").hidden = !album;
    $("sleeve").hidden = !album;
    updateSleeve(album ? reply.path : "");
    $("album-back").hidden = !reply.path.includes("/");
    $("album-back").dataset.parent = reply.parent.split("/").pop() || "Collection";
    $("album-back").title = `Back to ${reply.parent.split("/").pop() || "Collection"}`;
    $("album-back").setAttribute("aria-label", $("album-back").title);
    if ($("search").value !== reply.query) $("search").value = reply.query;
    $("search").placeholder = albums ? "Search albums" : /^singles$/i.test(reply.path) ? "Search singles" : "Search folder";
    $("search").setAttribute("aria-label", $("search").placeholder);
    if ($("library-title").textContent !== title || !!$("library-title").firstElementChild !== album) {
      if (album) {
        const text = document.createElement("span");
        text.className = "album-title-scroll";
        text.textContent = title;
        $("library-title").replaceChildren(text);
      } else $("library-title").textContent = title;
    }
    $("library-title").title = reply.title;
    $("artist").textContent = artist;
    $("track-count").textContent = album && reply.tracks ? `${reply.tracks} track${reply.tracks === 1 ? "" : "s"}` : String(reply.tracks + reply.folders);
    $("track-count").hidden = !reply.listed;
    const matches = reply.tracks + reply.folders;
    const unit = albums ? "album" : reply.folders ? "result" : "song";
    const count = reply.listed ? `${matches} ${unit}${matches === 1 ? "" : "s"}` : "";
    if ($("search-count").textContent !== count) $("search-count").textContent = count;
    $("clear-search").hidden = !reply.query;
    $("play-folder").hidden = !reply.tracks;
    $("sleeve").disabled = !reply.tracks;
    $("album-shuffle").hidden = !album || !reply.tracks;
    $("album-shuffle").setAttribute("aria-pressed", String(reply.shuffle));
    for (const nav of document.querySelectorAll("#collection-nav [data-path]")) {
      const p = nav.dataset.path;
      const yes = (p ? reply.path === p || reply.path.startsWith(`${p}/`) : !reply.path);
      nav.classList.toggle("active", yes);
      if (yes) nav.setAttribute("aria-current", "page"); else nav.removeAttribute("aria-current");
    }

    highlight(reply);
    titleMotion();
    if (reply.notice) toast(reply.notice);
    if (reply.load !== null) {
      $("open-search").setAttribute("aria-expanded", String(!!reply.query));
      message();
      navigating = true;
      const { load: path, token } = reply;
      pendingNavigation = token;
      loadLibrary(path).then((library) => {
        // The Wasm reducer also rejects stale replies, including overlapping folder requests.
        if (pendingNavigation !== token || view.path !== path) return;
        navigating = false;
        if (path === "") {
          // Resolve the share's actual folder casing, then open the album grid directly.
          for (const entry of library.entries) {
            const nav = [...document.querySelectorAll("#collection-nav [data-path]")].find(n => n.dataset.path.toLowerCase() === entry.path.toLowerCase());
            if (nav) nav.dataset.path = entry.path;
          }
          const first = library.entries.find(e => /^albums$/i.test(e.path)) || library.entries[0];
          if (first) {
            home = first.path;
            const initial = history.state?.piamp;
            if (typeof initial?.path === "string" && library.entries.some(e => initial.path === e.path || initial.path.startsWith(e.path + "/"))) {
              restoreVisit(initial);
            } else dispatch("navigate", { text: home });
            return;
          }
        }
        dispatch("library", { library, token });
        if (reply.load_play === path) dispatch("folder_play", { text: path, token: reply.play_token });
      }).catch((error) => {
        if (pendingNavigation !== token || view.path !== path) return;
        navigating = false;
        mount('<div class="empty-state"><span role="status"></span><button class="bevel" data-command="retry">Try again</button></div>');
        content.querySelector('[role="status"]').textContent =
          error.status === 401 || error.status === 403 ? accessRequired : folderUnavailable;
      });
    }
    if (reply.reveal) {
      reveal();
      content.querySelector(".track-row.current .track-title")?.focus({ preventScroll: true });
    }
    if (reply.playback && /^singles(?:\/|$)/i.test(reply.path)) reveal();
  }

  function highlight(reply) {
    for (const row of content.querySelectorAll(".track-row")) {
      const yes = row.dataset.path === reply.selected;
      row.classList.toggle("current", yes);
    }
  }

  function reveal() {
    const row = content.querySelector(".track-row.current");
    if (row) {
      const a = row.getBoundingClientRect(), b = content.getBoundingClientRect();
      if (a.top < b.top || a.bottom > b.bottom) row.scrollIntoView({ block: "nearest" });
    } else if (active && view && folderOf(active.path) === view.path) {
      dispatch("reveal");
    }
  }

  function titleMotion() {
    const title = $("library-title"), span = title.querySelector(".album-title-scroll");
    const overflow = span ? Math.ceil(span.scrollWidth - title.clientWidth) : 0;
    title.classList.toggle("title-overflow", overflow > 1);
    title.classList.toggle("title-background", document.hidden);
    if (overflow > 1) { span.style.setProperty("--title-travel", `${-overflow}px`); span.style.setProperty("--title-duration", `${Math.max(12, overflow / 12 / .8)}s`); }
  }

  function syncPlayback() {
    const playing = !!playAttempt?.timer || (!!active && !audio.paused && !audio.ended && !audio.error);
    document.body.dataset.playing = String(playing);
    $("play-toggle").dataset.playing = String(playing);
    $("play-toggle").setAttribute("aria-label", playing ? "Pause" : "Play");
  }
  function cancelStart() {
    clearTimeout(playAttempt?.timer);
    playAttempt = null;
  }
  function pausePlayback() {
    cancelStart();
    audio.pause();
    syncPlayback();
  }
  function startFailed(error) {
    // The media error and rejected play() promise can report the same failure.
    if (!playAttempt || playAttempt.timer) return;
    const code = audio.error?.code;
    if (error?.name === "NotAllowedError") {
      message("Your browser needs a tap on Play to start audio.");
    } else if (error?.name !== "AbortError" && code !== MediaError.MEDIA_ERR_ABORTED) {
      // An interrupted first request can look like an unsupported source.
      // Retry only before playback starts, never restart a track mid-song.
      const loadFailed = code === MediaError.MEDIA_ERR_NETWORK || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ||
        (!code && (error?.name === "NetworkError" || error?.name === "NotSupportedError"));
      if (playAttempt.canRetry && loadFailed && audio.currentTime === 0) {
        playAttempt.timer = setTimeout(() => play(true), retryDelayMs);
        syncPlayback();
        return;
      }
      message(code === MediaError.MEDIA_ERR_DECODE
        ? "Your browser couldn’t decode this track. Tap Play to retry."
        : "Playback couldn’t start. Tap Play to retry.");
    }
    cancelStart();
    syncPlayback();
  }
  function play(retrying = false) {
    if (!active) return;
    cancelStart();
    const attempt = playAttempt = { canRetry: !retrying && audio.currentTime === 0 };
    spectrum.prepare();
    message();
    if (retrying || audio.error) audio.load();
    const pending = audio.play();
    syncPlayback();
    pending?.catch(error => { if (playAttempt === attempt) startFailed(error); });
  }

  // Only a successfully loaded folder cover can carry over to another track.
  let playingCover = null;
  let pendingDetails = null;
  function startTrack(entry, canStep, trackTitle) {
    active = entry;
    trackToken++;
    audio.src = apiUrl("audio", entry.path);
    const single = isSingle(entry.path);
    const directory = folderOf(entry.path);
    const folder = albumName(directory);
    const song = single ? trackName(label(entry.name)) : {title: trackTitle || label(entry.name), artist: folder.artist};
    $("now-title").textContent = song.title;
    $("now-subtitle").textContent = song.artist || folder.title;
    player.classList.toggle("single", single);
    $("go-playing").disabled = $("expand").disabled = false;
    $("now-art").hidden = single;
    $("track-destination").textContent = single ? "Show in Singles" : `View album · ${folder.title}`;
    $("show-track").querySelector("use").setAttribute("href", single ? "/icons.svg#music" : "/icons.svg#disc-3");
    const cover = single ? null : apiUrl("cover", directory);
    if (playingCover?.url !== cover) {
      playingCover = null;
      $("playing-sleeve").hidden = true;
      $("large-image").removeAttribute("src");
      player.style.removeProperty("--playing-color");
      $("now-art").replaceChildren(icon("disc-3"));
    }
    document.title = `${single ? label(entry.name) : song.title} · PiAmp`;
    const media = { ...song, album: single ? "" : folder.title, artwork: playingCover?.artwork ?? [] };
    systemMedia.setTrack(media, canStep);
    const token = trackToken;
    const cached = metadataCache.get(entry.path);
    function applyTags(data) {
      if (token !== trackToken) return;
      if (data.artist) { $("now-subtitle").textContent = data.artist; media.artist = data.artist; }
      if (data.album) media.album = data.album;
      const title = data.title?.trim();
      if (title) {
        media.title = title;
        if (!single) {
          $("now-title").textContent = title;
          document.title = `${title} · PiAmp`;
        }
      }
      systemMedia.updateMetadata(media);
    }
    // Replacing this callback drops work for tracks skipped before playback.
    // Keep it through retries and consume it once, even if a seek fires playing.
    pendingDetails = () => {
      if (cover && !playingCover) loadArt(cover, entry, token, media);
      if (!cached) request("metadata", entry.path).then((data) => {
        if (metadataCache.size >= 64) metadataCache.delete(metadataCache.keys().next().value);
        metadataCache.set(entry.path, data);
        applyTags(data);
      }).catch(() => { /* Optional tags never delay or stop audio. */ });
    };
    play();
    if (cached) applyTags(cached);
  }

  function loadArt(cover, entry, token, media) {
    const choices = [cover, apiUrl("track-art", entry.path)];
    const image = document.createElement("img");
    image.alt = ""; image.decoding = "async";
    let attempt = 0;
    image.onload = () => {
      if (token !== trackToken) return;
      $("now-art").replaceChildren(image);
      $("large-image").src = image.src;
      $("playing-sleeve").hidden = false;
      player.style.setProperty("--playing-color", sleeveColor(image));
      media.artwork = [{ src: new URL(image.src, location.href).href }];
      if (attempt === 0) playingCover = { url: cover, artwork: media.artwork };
      systemMedia.updateMetadata(media);
    };
    image.onerror = () => { if (token === trackToken && ++attempt < choices.length) image.src = choices[attempt]; };
    image.src = choices[0];
  }

  function updateTime() {
    $("elapsed").textContent = clock(audio.currentTime);
    $("duration").textContent = clock(audio.duration);
    $("seek").disabled = !Number.isFinite(audio.duration) || audio.duration <= 0;
    if (!pointerSeeking) $("seek").value = audio.duration > 0 ? audio.currentTime / audio.duration * 100 : 0;
    $("seek").style.setProperty("--progress", `${$("seek").value}%`);
  }

  function viewport() {
    if (viewportFrame || navigating || !loaded) return;
    viewportFrame = requestAnimationFrame(() => { viewportFrame = 0; if (!navigating) dispatch("viewport"); });
  }
  content.addEventListener("scroll", viewport, { passive: true });
  new ResizeObserver(viewport).observe(content);
  new ResizeObserver(titleMotion).observe($("library-title"));
  document.addEventListener("visibilitychange", titleMotion);
  const searchTools = document.querySelector(".search-tools");
  function placeNavigation() {
    if (mobile.matches) {
      $("collection-nav").prepend($("album-back"));
      mast.append(searchTools);
    } else {
      mast.insertBefore($("album-back"), $("sleeve"));
      document.querySelector(".brand").after(searchTools);
    }
  }
  placeNavigation();
  showRecent();
  mobile.addEventListener("change", placeNavigation);
  mobile.addEventListener("change", showRecent);
  setVisualizer(stored("spectrum", true) !== false);
  $("viz-switch").onclick = () => {
    setVisualizer($("spectrum").hidden);
    save("spectrum", !$("spectrum").hidden);
  };
  for (const id of ["expand", "go-playing"]) $(id).onclick = event => {
    visit(view.path, true);
    expand(true, event.currentTarget);
  };
  $("collapse").onclick = closePlayer;
  $("open-search").onclick = () => searchVisible(true);
  $("clear-search").onclick = () => {
    dispatch("search", { text: "" });
    $("search").focus();
  };
  function cancelSearch() {
    if ($("search").value) dispatch("search", { text: "" });
    searchVisible(false);
    if (mobile.matches) $("open-search").focus({ preventScroll: true });
  }
  $("cancel-search").onclick = cancelSearch;
  $("search").onkeydown = event => {
    if (event.key === "Enter" && !event.isComposing) $("search").blur();
  };
  document.addEventListener("click", (event) => {
    const msg = event.target.closest("[data-msg]");
    if (msg) { dispatch("message", { value: Number(msg.dataset.msg) }); return; }
    const nav = event.target.closest("[data-path].nav-item, #recent-list button[data-path]");
    if (nav) { dispatch("navigate", { text: nav.dataset.path }); return; }
    const command = event.target.closest("[data-command]")?.dataset.command;
    if (command === "show_playing" && player.classList.contains("expanded")) {
      expand(false);
      visit(folderOf(active.path));
    }
    if (command === "retry") dispatch("navigate", { text: view.path });
    else if (command) dispatch(command);
  });
  document.querySelector(".brand").onclick = (event) => { event.preventDefault(); dispatch("navigate", { text: home }); };
  // Touch browsers can defer :active until release. Keep playback on click.
  for (const button of document.querySelectorAll(".transport button:not(.mode-button)")) {
    button.onpointerdown = event => {
      if (event.isPrimary && event.pointerType !== "mouse") button.classList.add("held");
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = () => button.classList.remove("held");
  }
  for (const [id, kind] of Object.entries({ "play-toggle": "toggle", previous: "previous", next: "next", shuffle: "shuffle", repeat: "repeat", "play-folder": "play_all" })) {
    $(id).onclick = () => { spectrum.prepare(); if (id === "previous" && audio.currentTime > 3) audio.currentTime = 0; else dispatch(kind, { value: random() }); };
  }
  $("album-back").onclick = () => {
    if (route?.from === view.parent) history.back();
    else dispatch("navigate", { text: view.parent });
  };
  $("search").oninput = () => {
    $("open-search").setAttribute("aria-expanded", "true");
    dispatch("search", { text: $("search").value });
  };
  $("seek").onpointerdown = () => { pointerSeeking = true; };
  $("seek").oninput = () => {
    pointerSeeking = true;
    $("elapsed").textContent = clock(audio.duration * Number($("seek").value) / 100);
    $("seek").style.setProperty("--progress", `${$("seek").value}%`);
  };
  $("seek").onchange = () => {
    const position = audio.duration * Number($("seek").value) / 100;
    if (Number.isFinite(position)) { spectrum.prepare(); audio.currentTime = position; }
    pointerSeeking = false; updateTime();
  };
  window.addEventListener("pointerup", () => {
    if (pointerSeeking) requestAnimationFrame(() => { pointerSeeking = false; updateTime(); });
  });
  $("seek").onpointercancel = () => { pointerSeeking = false; updateTime(); };
  $("volume").value = Math.max(0, Math.min(100, Number(stored("volume", 75)) || 0));
  audio.volume = Number($("volume").value) / 100;
  $("volume").style.setProperty("--progress", `${$("volume").value}%`);
  $("volume").oninput = () => { $("volume").style.setProperty("--progress", `${$("volume").value}%`); audio.volume = Number($("volume").value) / 100; audio.muted = false; save("volume", Number($("volume").value)); };
  $("mute").onclick = () => { audio.muted = !audio.muted; };
  audio.addEventListener("volumechange", () => { $("mute").setAttribute("aria-pressed", String(audio.muted)); $("mute").setAttribute("aria-label", audio.muted ? "Unmute" : "Mute"); });
  for (const name of ["play", "playing", "pause", "ended", "error", "emptied"]) audio.addEventListener(name, syncPlayback);
  for (const name of ["timeupdate", "loadedmetadata", "durationchange", "emptied"]) audio.addEventListener(name, updateTime);
  audio.addEventListener("ended", () => dispatch("ended", { value: random() }));
  audio.addEventListener("playing", () => {
    if (audio.paused || audio.error || audio.readyState < 2) return;
    cancelStart();
    message();
    const details = pendingDetails;
    pendingDetails = null;
    details?.();
  });
  audio.addEventListener("pause", () => {
    // A failed load also queues a pause. Keep its scheduled retry cancellable.
    if (audio.paused && !audio.error) cancelStart();
  });
  audio.addEventListener("error", () => {
    if (!active || !audio.error) return;
    if (playAttempt) startFailed();
    else if (audio.error.code !== MediaError.MEDIA_ERR_ABORTED) message("Playback stopped. Tap Play to retry.");
  });
  window.addEventListener("pagehide", cancelStart);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (player.classList.contains("expanded")) closePlayer();
      else if ($("open-search").getAttribute("aria-expanded") === "true" || event.target === $("search")) {
        event.preventDefault();
        cancelSearch();
      }
      return;
    }
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.target.closest("input,textarea,select,[contenteditable],dialog[open]")) return;
    if (event.key === " " && event.target.closest("#recent-list, #go-playing, #expand, #collapse, #show-track")) return;
    const kind = { " ": "toggle", j: "previous", k: "next", J: "previous", K: "next" }[event.key];
    if (kind) {
      event.preventDefault(); spectrum.prepare();
      const fromRow = !!event.target.closest(".track-row");
      dispatch(kind, { value: random() });
      if (fromRow) { reveal(); content.querySelector(".track-row.current .track-title")?.focus({ preventScroll: true }); }
    } else if (event.key === "/" && !player.classList.contains("expanded")) { event.preventDefault(); searchVisible(true); }
  });

  try {
    const response = await fetch("/piamp.wasm");
    if (!response.ok) throw new Error("The Wasm build is unavailable.");
    const streaming = WebAssembly.instantiateStreaming &&
      response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/wasm";
    const module = streaming ? await WebAssembly.instantiateStreaming(response, {}) :
      await WebAssembly.instantiate(await response.arrayBuffer(), {});
    wasm = module.instance.exports;
    wasm.__wasm_call_ctors?.();
    handle = wasm.piamp_open();
    loaded = true;
    dispatch("init", { shuffle: !!stored("shuffle", false), repeat: !!stored("repeat", false) });
    window.addEventListener("pagehide", (event) => { if (!event.persisted) wasm.piamp_close(handle); });
  } catch (error) {
    loaded = false;
    message(`PiAmp could not load: ${error.message}`);
    console.error(error);
  }
})();
