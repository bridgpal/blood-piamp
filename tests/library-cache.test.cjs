const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function cacheFixture() {
  let now = 0, reads = 0;
  const scope = vm.createContext({ Date: { now: () => now } });
  vm.runInContext(fs.readFileSync(new URL('../web/library-cache.js', `file://${__filename}`), 'utf8'), scope);
  const load = scope.createLibraryLoader(path => scope.requestApi('library', path));
  scope.api = (endpoint, path) => endpoint === 'library' ? load(path) : scope.requestApi(endpoint, path);
  scope.requestApi = async (_, path) => { reads++; return { path, entries: Array(400).fill({}) }; };
  return { scope, reads: () => reads, advance: ms => { now += ms; } };
}

test('folder visits share in-flight reads, expire, and never cache failures', async () => {
  const f = cacheFixture();
  const [a, b] = await Promise.all([f.scope.api('library', 'Albums'), f.scope.api('library', 'Albums')]);
  assert.equal(a, b); assert.equal(f.reads(), 1);
  assert.equal(await f.scope.api('library', 'Albums'), a);
  f.advance(30001);
  assert.notEqual(await f.scope.api('library', 'Albums'), a);
  assert.equal(f.reads(), 2);
  f.scope.requestApi = async () => { throw Error('offline'); };
  await assert.rejects(f.scope.api('library', 'Singles'), /offline/);
  f.scope.requestApi = async () => ({ entries: [] });
  await f.scope.api('library', 'Singles');
});

test('folder cache evicts by both entry budget and folder count; metadata stays on demand', async () => {
  const f = cacheFixture();
  for (let i = 0; i < 30; i++) await f.scope.api('library', `Albums/${i}`);
  await f.scope.api('library', 'Albums/5'); assert.equal(f.reads(), 30);
  await f.scope.api('library', 'Albums/0'); assert.equal(f.reads(), 31);
  for (let i = 0; i < 2; i++) await f.scope.api('metadata', 'Singles/a.mp3');
  assert.equal(f.reads(), 33);
  let reads = 0;
  f.scope.requestApi = async () => { reads++; return { entries: [] }; };
  for (let i = 0; i < 40; i++) await f.scope.api('library', `empty/${i}`);
  await f.scope.api('library', 'empty/8'); assert.equal(reads, 40);
  await f.scope.api('library', 'empty/0'); assert.equal(reads, 41);
});
