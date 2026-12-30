"use strict";

// On-demand browser snapshots only: no background work or persisted listings.
function createLibraryLoader(load, now = Date.now) {
  const cache = new Map(), requests = new Map();
  let entries = 0;
  return async function library(path) {
    const cached = cache.get(path);
    if (cached && now() - cached.time < 30000) {
      cache.delete(path); cache.set(path, cached);
      return cached.data;
    }
    if (cached) { cache.delete(path); entries -= cached.data.entries.length; }
    if (requests.has(path)) return requests.get(path);
    const pending = load(path).then((data) => {
      if (data.entries.length <= 10000) {
        cache.set(path, { data, time: now() }); entries += data.entries.length;
        while (cache.size > 32 || entries > 10000) {
          const key = cache.keys().next().value;
          entries -= cache.get(key).data.entries.length; cache.delete(key);
        }
      }
      return data;
    }).finally(() => requests.delete(path));
    requests.set(path, pending);
    return pending;
  };
}
