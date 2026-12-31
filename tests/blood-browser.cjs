// Development-only browser checks against the synthetic library from README.md.
// Playwright stays outside production dependencies and the deployed image.
const assert = require('node:assert/strict');
const inspectUiGeometry = require('./ui-geometry.cjs');
const { chromium } = require(process.env.PIAMP_PLAYWRIGHT || 'playwright');
const base = process.env.PIAMP_TEST_URL || 'http://127.0.0.1:3031';
(async () => {
  const browser = await chromium.launch({headless: true, ...(process.env.PIAMP_CHROMIUM ? {executablePath: process.env.PIAMP_CHROMIUM} : {})});
  try {
    for (const viewport of [{width: 320, height: 568}, {width: 390, height: 806}, {width: 1120, height: 740}, {width: 768, height: 1024}, {width: 1440, height: 900}]) {
      const page = await browser.newPage({viewport, isMobile: viewport.width <= 768, hasTouch: viewport.width <= 768});
      const errors = [];
      const phone = viewport.width <= 700;
      const albumPath = i => `Albums/Artist ${i} - Album ${i}`;
      const recentPaths = () => page.locator('.recent-row [data-path]').evaluateAll(items => items.map(item => item.dataset.path));
      const savedRecent = () => page.evaluate(() => JSON.parse(localStorage.getItem('piamp:recent') || '[]'));
      const noQueue = async () => {
        assert.equal(await page.locator('.track-actions, [id*="queue"], #album-add, .up-next, use[href$="#plus"]').count(), 0);
        assert.equal(await page.evaluate(() => localStorage.getItem('piamp:queue')), null);
      };
      const checkTrackList = async (album = false) => {
        assert.equal(await page.locator('.track-time, .track-artist').count(), 0);
        if (album) {
          assert.equal(await page.locator('.table-head').count(), 0);
          assert.equal(await page.locator('#artist').innerText(), 'Artist 0');
          assert.equal(await page.locator('.simple-track .track-number').first().textContent(), '01');
          assert.deepEqual(await page.locator('.simple-track .track-name').allTextContents(), ['Test 1', 'Test 2', 'Test 3']);
          assert.equal(await page.locator('.simple-track .track-title').first().getAttribute('title'), 'Artist 0 - Album 0 - 01 - Test 1.wav');
        } else {
          assert.deepEqual(await page.locator('.table-head span').allTextContents(), ['#', 'Filename']);
        }
        const geometry = await page.locator('.track-row').first().evaluate(row => {
          const panel = document.querySelector('#content');
          const left = panel.getBoundingClientRect().left, right = left + panel.clientWidth;
          const button = row.querySelector('.track-title').getBoundingClientRect();
          const title = row.querySelector('.track-name').getBoundingClientRect();
          return [button.left - left, right - button.right, title.left - left, right - title.right,
            getComputedStyle(row).borderRadius, panel.scrollWidth - panel.clientWidth];
        });
        const inset = phone ? (album ? 12 : 10) : 22;
        assert.deepEqual(geometry, phone ? [inset, inset, 41 + inset, inset, '4px', 0]
          : [0, 0, 43 + inset, inset, '0px', 0]);
        if (!phone) {
          const sizing = await page.locator('.track-row').first().evaluate(row => {
            const title = getComputedStyle(row.querySelector('.track-name'));
            const number = getComputedStyle(row.querySelector('.track-number'));
            return [row.offsetHeight, title.fontSize, number.fontSize,
              Number(row.closest('.tracks-section').dataset.size || row.offsetHeight)];
          });
          const height = viewport.width === 768 ? 44 : 35;
          assert.deepEqual(sizing, [height, '14px', '13px', height]);
        }
      };
      const finishTrack = async () => {
        await page.waitForFunction(() => {
          const a = document.querySelector('audio');
          return !a.paused && a.readyState >= 2 && a.currentTime > 0;
        });
        await page.locator('audio').evaluate(a => a.currentTime = a.duration - .15);
      };
      const openSearch = async () => {
        if (!phone) return;
        assert.equal(await page.locator('#search').isVisible(), false);
        const top = await page.locator('#content').evaluate(el => el.getBoundingClientRect().top);
        await page.locator('#open-search').click();
        assert.equal(await page.locator('#content').evaluate(el => el.getBoundingClientRect().top), top);
        assert.equal(await page.locator('#search').evaluate(el => el === document.activeElement), true);
        assert.equal(await page.locator('#library-title').isVisible(), false);
      };
      const clearSearch = async () => {
        await page.locator('#clear-search').click();
        assert.equal(await page.locator('#search').inputValue(), '');
        assert.equal(await page.locator('#search').evaluate(el => el === document.activeElement), true);
        if (phone) {
          assert.equal(await page.locator('#clear-search').isVisible(), false);
          await page.locator('#cancel-search').click();
          assert.equal(await page.locator('#search').isVisible(), false);
          assert.equal(await page.locator('#library-title').isVisible(), true);
        }
      };
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        const stream = WebAssembly.instantiateStreaming;
        window.streams = 0;
        WebAssembly.instantiateStreaming = (...args) => { window.streams++; return stream(...args); };
        window.colorSamples = 0;
        const readPixels = CanvasRenderingContext2D.prototype.getImageData;
        CanvasRenderingContext2D.prototype.getImageData = function(...args) {
          if (this.canvas.width === 8 && this.canvas.height === 8) window.colorSamples++;
          return readPixels.apply(this, args);
        };
        // Keep the browser's real Media Session, and expose the callbacks for remote commands.
        const session = navigator.mediaSession;
        const register = session.setActionHandler.bind(session);
        window.mediaActions = {};
        session.setActionHandler = (name, callback) => {
          register(name, callback);
          if (callback) window.mediaActions[name] = callback;
          else delete window.mediaActions[name];
        };
        window.audioSources = 0;
        if (window.AudioContext) {
          const original = AudioContext.prototype.createMediaElementSource;
          AudioContext.prototype.createMediaElementSource = function(...args) { window.audioSources++; return original.apply(this, args); };
        }
      });
      await page.goto(base);
      assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), viewport.width <= 768);
      await page.locator('.folder-card').first().waitFor();
      const wasm = await page.evaluate(() => ({
        preload: document.querySelector('link[rel=preload][type="application/wasm"]').href,
        streams: window.streams,
        root: performance.getEntriesByName(new URL('/api/library?path=', location.href).href).map(r => r.initiatorType),
        loads: performance.getEntriesByType('resource').filter(r => new URL(r.name).pathname === '/piamp.wasm')
          .map(r => [r.name, r.initiatorType]),
      }));
      assert.match(wasm.preload, /\/piamp\.wasm\?v=[0-9a-f]{16}$/);
      assert.deepEqual(wasm.loads, [[wasm.preload, 'link']]);
      assert.equal(wasm.streams, 1);
      assert.deepEqual(wasm.root, ['link']);
      const albumGap = () => page.locator('.folder-art').first().evaluate(cover =>
        cover.getBoundingClientRect().top - document.querySelector('.mast').getBoundingClientRect().bottom);
      const checkCollectionSpectrum = async () => {
        assert.ok(await page.locator('.mast').evaluate((header, phone) => {
          const canvas = header.querySelector('#spectrum');
          const rect = canvas.getBoundingClientRect(), box = header.getBoundingClientRect();
          return getComputedStyle(header).backgroundImage.includes('rgb(13, 16, 17)') &&
            rect.width > 0 && rect.height > 0 && getComputedStyle(canvas).pointerEvents === 'none' &&
            (!phone || (rect.left === box.left && rect.right === box.right && rect.height === box.height));
        }, phone), 'Carbon collection header with a full-width phone spectrum');
      };
      await checkCollectionSpectrum();
      assert.equal(await albumGap(), phone ? 13 : 19);
      if ([390, 1120].includes(viewport.width)) {
        // Sample just below the header, where the first cover scrolls under its shadow.
        await page.locator('.folder-art img').first().evaluate(img => img.decode());
        const content = page.locator('#content');
        await content.evaluate(el => el.scrollTop = 68);
        const header = await page.locator('.mast').boundingBox();
        const clip = {x: header.x + 60, y: header.y + header.height, width: 48, height: 5};
        const edge = await page.screenshot({clip});
        const override = await page.addStyleTag({content: '.mast { box-shadow: none !important; }'});
        const plain = await page.screenshot({clip});
        await override.evaluate(el => el.remove());
        assert.ok(!edge.equals(plain), 'header shadow paints over scrolled artwork');
        assert.ok(await page.evaluate(({x, y}) =>
          !!document.elementFromPoint(x, y + 1).closest('.folder-open'), clip),
          'the first visible pixels of the cover are clickable');
        await content.evaluate(el => el.scrollTop = 0);
      }
      const coverScale = await page.locator('.folder-art').first().evaluate(art =>
        art.querySelector('img').getBoundingClientRect().width / art.getBoundingClientRect().width);
      assert.ok(Math.abs(coverScale - 1.01) < .001);
      assert.ok(await page.locator('.folder-cover').first().evaluate(cover => {
        const bevel = getComputedStyle(cover, '::after');
        return bevel.opacity === '0.5' && bevel.pointerEvents === 'none' && bevel.boxShadow.includes('inset');
      }), 'the half-strength bevel leaves the cover and Play targets accessible');
      const heldControls = await page.locator('.transport button').evaluateAll(buttons => {
        const held = [];
        for (const button of buttons) {
          const init = {pointerType: 'touch', isPrimary: true};
          button.dispatchEvent(new PointerEvent('pointerdown', init));
          if (button.classList.contains('held')) held.push(button.id);
          button.dispatchEvent(new PointerEvent('pointercancel', init));
        }
        return held;
      });
      assert.deepEqual(heldControls, ['previous', 'play-toggle', 'next']);
      assert.equal(await page.locator('.transport .held').count(), 0);
      const welcomeDot = () => page.locator('#expand').evaluate(el => getComputedStyle(el, '::before').content !== 'none');
      assert.equal(await page.locator('#now-title').textContent(), 'Welcome to PiAmp');
      assert.ok(await page.locator('#now-title').evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.ok(await welcomeDot());
      await page.locator('[data-path="Singles"].nav-item').click();
      await page.locator('.track-row').first().waitFor();
      await checkCollectionSpectrum();
      assert.equal(await page.locator('.track-row img').count(), 0);
      await noQueue();
      assert.deepEqual((await page.evaluate(inspectUiGeometry)).errors, []);
      assert.ok(await page.locator('.track-row').count() < 40);
      assert.match(await page.locator('.track-title').first().textContent(), /Test silence/);
      await page.locator('.track-title').first().click();
      await page.waitForFunction(() => document.querySelector('audio').currentTime > .15);
      assert.deepEqual(await savedRecent(), []);
      assert.equal(await welcomeDot(), false);
      assert.equal(await page.locator('#now-art').isVisible(), false);
      await checkTrackList();
      assert.equal(await page.locator('#duration').textContent(), '0:30');
      assert.deepEqual(await page.evaluate(() => Object.keys(window.mediaActions).sort()),
        ['pause', 'play', 'seekbackward', 'seekforward', 'seekto', 'stop']);
      await page.locator('#now-title').click();
      assert.equal(await page.locator('#playing-sleeve').isVisible(), false);
      assert.equal(await page.locator('#player-spectrum').isVisible(), true);
      assert.equal(await page.locator('#track-destination').innerText(), 'Show in Singles');
      assert.deepEqual((await page.evaluate(inspectUiGeometry)).errors, []);
      await page.locator('#collapse').click();
      for (const value of [65, 20, 80]) {
        await page.locator('#seek').evaluate((el, value) => { el.value = value; el.dispatchEvent(new Event('change')); }, value);
        await page.waitForFunction((percent) => { const a = document.querySelector('audio'); return !a.paused && !a.seeking && Math.abs(a.currentTime / a.duration * 100 - percent) < 4; }, value);
      }
      await finishTrack();
      await page.waitForFunction(() => document.querySelector('audio').ended);
      assert.match(await page.locator('#now-title').textContent(), /Test silence/);
      await page.locator('.track-title').first().click();
      await page.locator('#content').evaluate(el => el.scrollTop = 50000);
      await page.waitForTimeout(150);
      assert.ok(await page.locator('.track-row').count() < 40);
      await openSearch();
      await page.locator('#search').fill('1999');
      assert.equal(await page.locator('.track-row').count(), 1);
      assert.match(await page.locator('.track-title').textContent(), /1999/);
      if (phone) assert.equal(await page.locator('#search-count').innerText(), '1 song');
      await clearSearch();
      await page.locator('[data-path="Albums"].nav-item').click();
      await page.locator('.folder-card').first().waitFor();
      await page.locator('#expand').click();
      await page.locator('#show-track').click();
      await page.locator('.track-row.current').waitFor();
      assert.equal(await page.locator('#library-title').innerText(), 'Singles');
      await page.locator('[data-path="Albums"].nav-item').click();
      await page.locator('.folder-card').first().waitFor();
      if ([390, 1120].includes(viewport.width)) {
        const columns = await page.locator('.folder-card').evaluateAll(cards => cards.filter(c => c.offsetTop === 0).length);
        assert.equal(columns, viewport.width === 390 ? 2 : 5);
      }
      const fallback = await page.locator('.folder-card').nth(1).evaluate(card => ({
        color: getComputedStyle(card.querySelector('.folder-art')).backgroundColor,
        key: card.dataset.key,
      }));
      await openSearch();
      await page.locator('#search').fill('Artist 1');
      assert.equal(await page.locator('.folder-card').first().getAttribute('data-key'), fallback.key);
      assert.equal(await page.locator('.folder-art').first().evaluate(e => getComputedStyle(e).backgroundColor), fallback.color);
      await clearSearch();
      assert.equal(await albumGap(), phone ? 13 : 19);
      if (viewport.width > 768) {
        await page.mouse.move(0, 0);
        await page.locator('.album-play').first().waitFor({state: 'attached'});
        assert.equal(await page.locator('.album-play').first().evaluate(e => getComputedStyle(e).pointerEvents), 'none');
        await page.locator('.folder-open').first().focus();
        await page.waitForFunction(() => getComputedStyle(document.querySelector('.album-play')).opacity === '1');
        assert.equal(await page.locator('.album-play').first().evaluate(e => getComputedStyle(e).pointerEvents), 'auto');
        await page.locator('.folder-open').first().hover();
        const before = await page.locator('.folder-art').first().evaluate(e => getComputedStyle(e).filter);
        await page.locator('.album-play').first().hover();
        assert.equal(await page.locator('.folder-art').first().evaluate(e => getComputedStyle(e).filter), before);
      } else {
        assert.equal(await page.locator('.album-play').first().evaluate(e => getComputedStyle(e).display), 'none');
      }
      assert.deepEqual((await page.evaluate(inspectUiGeometry)).errors, []);
      if (viewport.width > 768) await page.locator('.album-play').first().click();
      else await page.locator('.folder-open').first().click();
      await page.locator('.simple-track').first().waitFor();
      if (viewport.width > 768) {
        await page.waitForFunction(() => document.querySelector('audio').currentTime > .1);
        assert.deepEqual(await recentPaths(), [albumPath(0)], 'cover Play updates the open album immediately');
      } else {
        assert.deepEqual(await savedRecent(), [], 'browsing alone does not add an album');
      }
      await checkTrackList(true);
      assert.equal(await page.locator('.album-sleeve').count(), 1);
      await page.locator('.album-sleeve img').evaluate(async image => { await image.decode(); });
      const coverContained = await page.locator('.album-sleeve').evaluate(sleeve => {
        const cover = sleeve.querySelector('img').getBoundingClientRect(), box = sleeve.getBoundingClientRect();
        return cover.top >= box.top - 1 && cover.bottom <= box.bottom + 1 && cover.left >= box.left - 1 && cover.right <= box.right + 1;
      });
      assert.equal(coverContained, true);
      assert.ok(await page.locator('.mast.album').evaluate(header => {
        const canvas = header.querySelector('#spectrum');
        const rect = canvas.getBoundingClientRect(), box = header.getBoundingClientRect();
        const style = getComputedStyle(canvas);
        return Math.abs(rect.height - box.height) < 1 && Math.abs(rect.width - box.width) < 1 &&
          style.pointerEvents === 'none' && Number(style.zIndex) < 0;
      }), 'album spectrum fills the header behind the controls');
      if ([390, 1120].includes(viewport.width)) {
        const layout = await page.evaluate(() => {
          const box = sel => document.querySelector(sel).getBoundingClientRect();
          const cover = box('.album-sleeve');
          return [cover.x, cover.y, cover.width, box('.simple-track').height, box('.player-window').height];
        });
        assert.deepEqual(layout, viewport.width === 390 ? [15, 66, 129, 45, 70] : [242, 29, 181, 35, 86]);
      }
      assert.ok(await page.locator('.mast').evaluate(el => el.style.getPropertyValue('--album-color')));
      assert.equal(await page.locator('.progress-row canvas').count(), 0);
      assert.deepEqual((await page.evaluate(inspectUiGeometry)).errors, []);
      await page.locator('.track-title').first().click();
      await page.locator('#play-folder').click();
      await page.waitForFunction(() => document.querySelector('audio').currentTime > .1);
      assert.deepEqual(await savedRecent(), [albumPath(0)]);
      if (!phone) assert.deepEqual(await recentPaths(), [albumPath(0)]);
      assert.deepEqual(await page.evaluate(() => Object.keys(window.mediaActions).sort()),
        ['nexttrack', 'pause', 'play', 'previoustrack', 'seekto', 'stop']);
      const remote = (action, seekTime) => page.evaluate(({action, seekTime}) =>
        window.mediaActions[action]({action, seekTime}), {action, seekTime});
      const coverImage = await page.locator('#now-art img').elementHandle();
      await page.evaluate(() => {
        window.coverChanges = 0;
        const observer = new MutationObserver(records => { window.coverChanges += records.length; });
        observer.observe(document.querySelector('#playing-sleeve'), {attributeFilter: ['hidden']});
        observer.observe(document.querySelector('#large-image'), {attributeFilter: ['src']});
      });
      await remote('nexttrack');
      await page.waitForFunction(() => navigator.mediaSession.metadata.title.includes('Test 2') &&
        document.querySelector('audio').currentTime > .1);
      await remote('pause');
      await remote('seekto', 12);
      await page.waitForFunction(() => {
        const a = document.querySelector('audio');
        return a.paused && !a.seeking && Math.abs(a.currentTime - 12) < .1;
      });
      await remote('play');
      await page.waitForFunction(() => document.querySelector('audio').currentTime > 12.1);
      await remote('previoustrack');
      await page.waitForFunction(() => navigator.mediaSession.metadata.title.includes('Test 1') &&
        document.querySelector('audio').currentTime > .1);
      await page.locator('#now-art').click();
      assert.equal(await page.locator('.expanded .up-next, #play-next').count(), 0);
      assert.equal(await page.locator('.expanded #next').isVisible(), true);
      assert.match(await page.locator('#track-destination').innerText(), /^View album · Album 0/);
      await page.locator('#playing-sleeve').waitFor();
      assert.ok(await coverImage.evaluate(img => img === document.querySelector('#now-art img') &&
        navigator.mediaSession.metadata.artwork[0].src === img.src));
      assert.deepEqual(await page.evaluate(() => [window.colorSamples, window.coverChanges]), [1, 0]);
      assert.deepEqual((await page.evaluate(inspectUiGeometry)).errors, []);
      await page.locator('#collapse').click();
      await noQueue();
      await page.locator('.track-title').first().focus();
      await page.keyboard.press('k');
      assert.match(await page.locator('#now-title').textContent(), /Test 2/);
      assert.equal(await page.locator('.track-row.current .track-title').evaluate(el => el === document.activeElement), true);
      assert.equal(await page.locator('.track-row.current').count(), 1);
      await finishTrack();
      await page.waitForFunction(() => document.querySelector('#now-title').textContent.includes('Test 3'));
      await finishTrack();
      await page.waitForFunction(() => document.querySelector('audio').ended);
      assert.match(await page.locator('#now-title').textContent(), /Test 3/);
      await page.locator('.track-title').first().click();
      await page.locator('#album-back').click();
      await page.locator('.folder-card').first().waitFor();
      await page.locator('#content').evaluate(el => el.scrollTop = 1800);
      await page.waitForTimeout(120);
      const scroll = await page.locator('#content').evaluate(el => el.scrollTop);
      const openPlayer = phone ? '#expand' : '#go-playing';
      await page.locator(openPlayer).click();
      await page.locator('#show-track').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#expand').waitFor();
      assert.equal(await page.locator(openPlayer).evaluate(el => el === document.activeElement), true);
      assert.equal(await page.locator('#content').evaluate(el => el.scrollTop), scroll);
      await page.locator('#now-art').click();
      await page.locator('#show-track').click();
      await page.locator('.simple-track.current').waitFor();
      assert.equal(await page.locator('.simple-track.current .track-title').evaluate(el => el === document.activeElement), true);
      await page.locator('#album-back').click();
      await page.locator('.folder-card').first().waitFor();
      await page.waitForTimeout(120);
      if (!phone) {
        const recent = page.locator('.recent-row').first();
        const remove = recent.locator('.remove-recent');
        if (viewport.width > 768) {
          await page.mouse.move(viewport.width - 10, 30);
          assert.equal(await remove.evaluate(el => getComputedStyle(el).opacity), '0');
          await recent.hover();
        }
        assert.equal(await remove.evaluate(el => getComputedStyle(el).opacity), '1');
        const src = await page.locator('audio').evaluate(el => el.src);
        await remove.click();
        assert.equal(await page.locator('#recent').isVisible(), false);
        assert.equal(await page.locator('#library-title').innerText(), 'Albums');
        assert.equal(await page.locator('audio').evaluate(el => el.src), src);
        assert.equal(await page.locator('audio').evaluate(el => el.paused), false);
        await page.locator('#next').click();
        await page.waitForFunction(() => document.querySelector('audio').currentTime > .1);
        assert.deepEqual(await savedRecent(), [], 'track changes respect manual removal');
      }
      // Short phones may show only part of a card. Tap a visible cover area,
      // excluding overscan and clipped portions, rather than invoking DOM click.
      const point = await page.locator('.folder-open').evaluateAll(buttons => {
        const c = document.querySelector('#content').getBoundingClientRect();
        for (const button of buttons) {
          const r = button.closest('.folder-card').querySelector('.folder-art').getBoundingClientRect();
          const top = Math.max(r.top, c.top), bottom = Math.min(r.bottom, c.bottom);
          if (bottom - top >= 44) return {x: r.x + r.width / 2, y: (top + bottom) / 2};
        }
      });
      assert.ok(point, 'A visible album cover can be tapped');
      if (viewport.width <= 768) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      await page.waitForTimeout(100);
      await page.locator('#album-back').click();
      await page.locator('.folder-card').first().waitFor();
      await page.waitForTimeout(120);
      assert.ok(Math.abs(await page.locator('#content').evaluate(el => el.scrollTop) - scroll) < 5);
      await page.locator('#play-toggle').click();
      assert.equal(await page.locator('audio').evaluate(a => a.paused), true);
      await page.locator('#seek').evaluate(el => {el.value=45;el.dispatchEvent(new Event('change'));});
      await page.waitForTimeout(100);
      assert.equal(await page.locator('audio').evaluate(a => a.paused), true);
      assert.equal(await page.locator('#play-toggle').getAttribute('data-playing'), 'false');
      assert.equal(await page.evaluate(() => window.audioSources), 1);
      await noQueue();
      await page.reload();
      await page.locator('.folder-card').first().waitFor();
      if (!phone) {
        assert.equal(await page.locator('.recent-row').count(), 0);
        await page.locator('.folder-open').first().click();
        await page.locator('.simple-track').first().waitFor();
        assert.deepEqual(await recentPaths(), []);
        await page.locator('.track-title').nth(1).click();
        await page.waitForFunction(() => document.querySelector('audio').currentTime > .1);
        assert.deepEqual(await recentPaths(), [albumPath(0)]);
        await page.locator('.recent-row [data-path]').focus();
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('.remove-recent').evaluate(el => el === document.activeElement && getComputedStyle(el).opacity === '1'), true);
        await page.keyboard.press('Space');
        assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('piamp:recent'))), []);
        assert.equal(await page.locator('#recent').isVisible(), false);
        await page.locator('#play-toggle').click();
        await page.locator('audio').evaluate(a => a.currentTime = 10);
        await page.locator('#play-toggle').click();
        await page.waitForFunction(() => document.querySelector('audio').currentTime > 10.1);
        assert.deepEqual(await savedRecent(), [], 'seek and resume do not add a removed album');

        // Revisiting the second row must keep the same button under the pointer.
        const history = [albumPath(1), albumPath(0), albumPath(2)];
        await page.evaluate(paths => localStorage.setItem('piamp:recent', JSON.stringify(paths)), history);
        await page.reload();
        await page.locator('.simple-track').first().waitFor();
        await page.locator('#album-back').click();
        await page.locator('.folder-card').first().waitFor();
        const older = page.locator('.recent-row [data-path]').nth(1);
        await older.click();
        await page.locator('.simple-track').first().waitFor();
        assert.deepEqual(await recentPaths(), history);
        assert.deepEqual(await savedRecent(), history);
        assert.ok(await older.evaluate(item => item === document.activeElement));
        await page.locator('#play-folder').click();
        await page.waitForFunction(() => document.querySelector('audio').currentTime > .1);
        assert.deepEqual(await recentPaths(), history, 'replaying an existing album keeps its place');
        assert.deepEqual(await savedRecent(), history);
        if (viewport.width === 1120) {
          const full = [1, 2, 3, 4, 5].map(albumPath);
          await page.evaluate(paths => localStorage.setItem('piamp:recent', JSON.stringify(paths)), full);
          await page.reload();
          await page.locator('.simple-track').first().waitFor();
          await page.locator('#album-back').click();
          await page.locator('.folder-open').first().click();
          await page.locator('.simple-track').first().waitFor();
          await page.route('**/api/audio?*', route => route.abort(), {times: 2});
          await page.locator('#play-folder').click();
          await page.locator('#message').waitFor();
          assert.doesNotMatch(await page.locator('#message').innerText(), /format/i);
          assert.deepEqual(await recentPaths(), full, 'a failed start keeps the list intact');
          await page.locator('#play-toggle').click();
          await page.waitForFunction(() => document.querySelector('audio').currentTime > .1);
          const updated = [albumPath(0), ...full.slice(0, 4)];
          assert.deepEqual(await recentPaths(), updated);
          assert.deepEqual(await savedRecent(), updated);
        }
      }
      await noQueue();
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({viewport: viewport.width, checks: 'playback, seeking, pause, single stop, virtual scroll, search clear, album sequencing, focus, saved scroll, shared analyser passed'}));
      await page.close();
    }
    // A generic Wasm MIME type must still boot using the existing response.
    {
      const page = await browser.newPage();
      let loads = 0;
      await page.route('**/piamp.wasm?*', async route => {
        loads++;
        await route.fulfill({response: await route.fetch(), contentType: 'application/octet-stream'});
      });
      await page.goto(base);
      await page.locator('.folder-card').first().waitFor();
      assert.equal(loads, 1);
      await page.close();
    }
    // A missing folder cover must leave per-track artwork independent.
    {
      const page = await browser.newPage();
      await page.route('**/api/cover?*', route => route.fulfill({status: 404}));
      await page.route('**/api/track-art?*', route => route.fulfill({
        path: require('node:path').join(__dirname, '../web/icon-192.png'), contentType: 'image/png',
      }));
      await page.goto(base);
      await page.locator('.folder-open').first().click();
      for (const i of [0, 1]) {
        await page.locator('.track-title').nth(i).click();
        await page.waitForFunction(n => {
          const img = document.querySelector('#now-art img');
          return img && new URL(img.src).pathname === '/api/track-art' &&
            new URL(img.src).searchParams.get('path').endsWith('Test ' + n + '.wav') &&
            navigator.mediaSession.metadata.artwork[0]?.src === img.src;
        }, i + 1);
      }
      await page.locator('[data-path="Singles"].nav-item').click();
      await page.locator('[data-section=singles] .track-title').first().click();
      assert.equal(await page.locator('#now-art img, #large-image[src]').count(), 0);
      assert.equal(await page.evaluate(() => navigator.mediaSession.metadata.artwork.length), 0);
      await page.close();
    }
    // Real session history traversal must never replay a play command.
    for (const width of [390, 1120]) {
      const page = await browser.newPage({viewport: {width, height: 760}, isMobile: width < 700, hasTouch: width < 700});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const el = selector => page.locator(selector).first();
      const grid = () => el('.folder-open').waitFor();
      const album = () => el('.simple-track').waitFor();
      const singles = () => el('[data-section=singles] .track-row').waitFor();
      const top = () => el('#content').evaluate(n => n.scrollTop);
      const query = async value => {
        if (!await el('#search').isVisible()) await el('#open-search').click();
        await el('#search').fill(value);
      };
      await page.goto(base);
      await grid();
      const initial = await page.evaluate(() => history.length);
      const url = page.url();
      await query('Artist 1');
      await el('#content').evaluate(n => n.scrollTop = 1700);
      await page.waitForFunction(() => document.querySelector('.folder-open').title !== 'Artist 1 - Album 1');
      const offset = await top();
      await el('[data-path="Singles"].nav-item').click();
      await singles();
      await query('Test silence');
      await el('.track-title').click();
      await page.waitForFunction(() => document.querySelector('audio').currentTime > .1);
      const source = await el('audio').evaluate(a => a.currentSrc);
      await el('[data-path="Albums"].nav-item').click();
      await grid();
      await query('Album 0');
      await el('.folder-open').click();
      await album();
      assert.equal(await page.evaluate(() => history.length), initial + 3);
      await el('#expand').click();
      await page.goBack();
      await el('#expand').waitFor();
      await album();
      await page.goForward();
      await el('#collapse').waitFor();
      await el('#collapse').click();
      await el('#expand').waitFor();
      await page.goBack();
      await grid();
      assert.equal(await el('#search').inputValue(), 'Album 0');
      await page.goBack();
      await singles();
      assert.equal(await el('#search').inputValue(), 'Test silence');
      await page.goBack();
      await grid();
      assert.equal(await el('#search').inputValue(), 'Artist 1');
      assert.ok(Math.abs(await top() - offset) < 2);
      await page.goForward();
      await singles();
      await page.goForward();
      await grid();
      assert.equal(await el('#search').inputValue(), 'Album 0');
      await page.goForward();
      await album();
      await el('#album-back').click();
      await grid();
      await page.goForward();
      await album();
      assert.equal(page.url(), url);
      assert.ok(await el('audio').evaluate((a, src) => !a.paused && a.currentSrc === src && a.currentTime > .1, source));
      await page.reload();
      await album();
      assert.ok(await el('audio').evaluate(a => a.paused && !a.currentSrc));
      assert.deepEqual(errors, []);
      await page.close();
    }
    // Back out of a cover's Play action before the folder resolves. Forward
    // may reuse the pending request but must only open the folder.
    const slow = await browser.newPage();
    await slow.goto(base);
    const cover = slow.locator('.folder-open').first();
    await cover.hover();
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await slow.route('**/api/library?path=Albums%2F*', async route => {
      await delayed;
      await route.continue();
    });
    await slow.locator('.album-play').first().click();
    await slow.locator('.loading').waitFor();
    await slow.goBack();
    await cover.waitFor();
    await slow.goForward();
    await slow.locator('.loading').waitFor();
    release();
    await slow.locator('.simple-track').first().waitFor();
    assert.ok(await slow.locator('audio').evaluate(a => a.paused && !a.src));
    await slow.close();
    console.log('Back and Forward restored individual visits, searches, scroll and Now Playing without changing audio');
    // The list is complete before any tag requests. Pause the first two
    // responses and deliver them out of order while the player is expanded.
    const labels = await browser.newPage({viewport: {width: 390, height: 806}, isMobile: true, hasTouch: true});
    const pendingTags = [];
    await labels.route('**/api/metadata?*', route => { pendingTags.push(route); });
    await labels.goto(base);
    await labels.locator('.folder-open').first().click();
    const names = labels.locator('.simple-track .track-name');
    await names.first().waitFor();
    assert.deepEqual(await names.allTextContents(), ['Test 1', 'Test 2', 'Test 3']);
    assert.equal(pendingTags.length, 0);
    // Skip a track with its first audio range stalled. The player must not
    // compete for that range or fetch the skipped song's details later.
    await labels.locator('#album-image').waitFor();
    const playerCovers = [];
    labels.on('request', req => { if (req.url().includes('/api/cover?')) playerCovers.push(req.url()); });
    let skipped;
    await labels.route('**/api/audio?*', route => { skipped = route; }, {times: 1});
    const stalled = labels.waitForRequest('**/api/audio?*');
    await labels.locator('.simple-track .track-title').nth(2).click();
    await stalled;
    assert.equal(await labels.locator('#now-title').textContent(), 'Test 3');
    assert.equal(pendingTags.length, 0);
    assert.equal(playerCovers.length, 0);
    const start = async index => {
      const request = labels.waitForRequest('**/api/metadata?*');
      await labels.locator('.simple-track .track-title').nth(index).click();
      assert.ok(new URL((await request).url()).searchParams.get('path').endsWith('Test ' + (index+1) + '.wav'));
      await labels.waitForFunction(() => document.querySelector('audio').currentTime > .12);
      assert.equal(await labels.locator('#now-title').textContent(), 'Test ' + (index+1));
      assert.equal(await labels.locator('#now-subtitle').textContent(), 'Artist 0');
    };
    await start(0);
    await skipped.abort();
    await start(1);
    assert.equal(pendingTags.length, 2);
    await labels.locator('#expand').click();
    await labels.locator('#collapse').waitFor();
    assert.equal(await labels.locator('#now-title').textContent(), 'Test 2');
    await pendingTags[1].fulfill({json: {title:'Tagged second', artist:'Guest', album:'Tagged album'}});
    await labels.waitForFunction(() => document.querySelector('#now-title').textContent === 'Tagged second');
    const late = labels.waitForEvent('requestfinished', req => req.url() === pendingTags[0].request().url());
    await pendingTags[0].fulfill({json:{title:'Stale first', artist:'Wrong'}});
    await late;
    await labels.locator('#collapse').click();
    assert.equal(await labels.locator('#now-title').textContent(), 'Tagged second');
    assert.equal(await labels.locator('#now-subtitle').textContent(), 'Guest');
    assert.equal(await labels.evaluate(() => navigator.mediaSession.metadata.title), 'Tagged second');
    assert.deepEqual(await names.allTextContents(), ['Test 1', 'Test 2', 'Test 3']);
    await labels.close();
    console.log('Filename labels, immediate audio, on-demand tags and late response protection passed');

    // A bad response must not be mistaken for an empty folder or a bad track.
    const recovery = await browser.newPage();
    const failures = [];
    recovery.on('pageerror', error => failures.push(error.message));
    await recovery.goto(base);
    await recovery.locator('.folder-open').first().waitFor();
    const albumRoute = '**/api/library?path=Albums%2F*';
    const truncated = route => route.fulfill({contentType: 'application/json', body: '{"entries":['});
    await recovery.route(albumRoute, truncated, {times: 2});
    await recovery.locator('.folder-open').first().click();
    const retry = recovery.getByRole('button', {name: 'Try again'});
    await retry.waitFor();
    await recovery.setViewportSize({width: 390, height: 806});
    await recovery.locator('#open-search').click();
    await recovery.locator('#search').fill('Test');
    assert.ok(await retry.isVisible());
    assert.ok(await recovery.locator('#track-count').isHidden());
    assert.doesNotMatch(await recovery.locator('#content').innerText(), /JSON|No music/i);
    await recovery.route(albumRoute, truncated, {times: 1});
    await retry.click();
    await recovery.locator('.track-title').first().waitFor();
    assert.equal(await recovery.locator('.track-title').count(), 3);
    const toggle = recovery.locator('#play-toggle');
    const audioRoute = '**/api/audio?*';
    const started = () => recovery.waitForFunction(() => {
      const a = document.querySelector('audio');
      return !a.paused && a.currentTime > .1;
    });
    let requests = 0;
    await recovery.route(audioRoute, route => ++requests === 1 ? route.fulfill({status: 503}) : route.continue());
    await recovery.locator('.track-title').first().click();
    await started();
    assert.equal(requests, 2);
    assert.ok(await recovery.locator('#message').isHidden());
    await recovery.unroute(audioRoute);

    // Cancelling the scheduled retry must keep playback stopped.
    await recovery.route(audioRoute, route => route.abort(), {times: 1});
    await recovery.locator('.track-title').nth(1).click();
    await recovery.waitForFunction(() => !!document.querySelector('audio').error);
    await toggle.click();
    await recovery.waitForTimeout(650);
    assert.ok(await recovery.locator('audio').evaluate(a => a.paused));
    assert.ok(await recovery.locator('#message').isHidden());
    await toggle.click();
    await started();
    await toggle.click();

    // Autoplay policy requires a new gesture, never a background retry.
    await recovery.locator('audio').evaluate(a => {
      const original = a.play;
      a.play = () => {
        a.play = original;
        return Promise.reject(new DOMException('Blocked', 'NotAllowedError'));
      };
    });
    await toggle.click();
    await recovery.locator('#message').waitFor();
    assert.match(await recovery.locator('#message').innerText(), /browser needs a tap/i);
    await recovery.waitForTimeout(650);
    assert.ok(await recovery.locator('audio').evaluate(a => a.paused));
    await toggle.click();
    await started();
    assert.ok(await recovery.locator('#message').isHidden());
    assert.deepEqual(failures, []);
    await recovery.close();
    console.log('Listing recovery, transient audio failure, cancellation and gesture handling passed');

    // Open Duo in Safari with the tab bar, then with more vertical space.
    const wide = await browser.newPage({viewport: {width: 951, height: 537}, isMobile: true, hasTouch: true});
    const session = await wide.context().newCDPSession(wide);
    for (const [width, height, bottom, trim] of [
      [951, 537, 34, 5], [951, 585, 34, 5], [951, 620, 21, 5], [951, 620, 3, 3], [951, 620, 0, 0],
      [951, 780, 34, 0], [1024, 600, 21, 0], [932, 430, 21, 0],
    ]) {
      await wide.setViewportSize({width, height});
      await session.send('Emulation.setSafeAreaInsetsOverride', {insets: {bottom}});
      if (wide.url() === 'about:blank') {
        await wide.goto(base);
        await wide.locator('.folder-card').first().waitFor();
      }
      const layout = await wide.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const player = box('.player-window');
        return {
          height: player.height, bottom: player.bottom,
          readoutHeight: box('.readout').height,
          readoutTop: box('.readout').top - player.top,
          gap: box('.readout').left - box('.transport').right,
          left: box('.transport').left - player.left,
          inset: parseFloat(getComputedStyle(document.querySelector('.player-window')).paddingBottom),
          clearance: innerHeight - Math.max(box('#seek').bottom, box('#play-toggle').bottom, box('#volume').bottom),
          libraryBottom: box('#content').bottom, top: player.top,
        };
      });
      assert.equal(layout.height, 86 + bottom - trim);
      assert.equal(layout.readoutHeight, 62);
      assert.equal(layout.readoutTop, 12.5);
      assert.equal(layout.gap, 28);
      assert.equal(layout.left, 25);
      assert.equal(layout.inset, bottom - trim);
      assert.equal(layout.bottom, height);
      assert.equal(layout.libraryBottom, layout.top);
      assert.ok(layout.clearance >= bottom + 6);
      assert.deepEqual((await wide.evaluate(inspectUiGeometry)).errors, []);
    }
    await wide.setViewportSize({width: 951, height: 537});
    await session.send('Emulation.setSafeAreaInsetsOverride', {insets: {bottom: 34}});
    await wide.locator('.folder-open').first().click();
    await wide.locator('.track-title').first().click();
    await wide.locator('.track-row.current').waitFor();
    assert.equal(await wide.locator('#now-subtitle').isVisible(), true);
    assert.equal(await wide.locator('.expand-cue span').isVisible(), true);
    assert.equal(await wide.locator('.expand-cue svg').isVisible(), true);
    await wide.locator('#expand').click();
    await wide.locator('.expanded #now-subtitle').waitFor();
    assert.equal((await wide.locator('.player-window').boundingBox()).height, 537);
    await wide.locator('#collapse').click();
    await wide.locator('#expand').waitFor();
    assert.equal((await wide.locator('.player-window').boundingBox()).height, 115);
    await wide.close();
    console.log('Wide touch player fits changing safe-area insets');

    // A mixed library should stay virtualized without clipping taller rows.
    const page = await browser.newPage({viewport: {width: 390, height: 806}, isMobile: true, hasTouch: true});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const entries = Array.from({length: 2000}, (_, i) => {
      const stem = i % 3 === 0 ? 'Tío & Co - Between the Islands and the Morning Light - Extended studio mix'
        : i % 3 === 1 ? '长'.repeat(80) : 'Song';
      const name = String(i + 1).padStart(4, '0') + ' - ' + stem + '.mp3';
      return {name, path: 'Singles/' + name, kind: 'track', extension: 'mp3'};
    });
    await page.route('**/api/library?path=Singles', route => route.fulfill({json: {path: 'Singles', name: 'Singles', parent: '', entries}}));
    await page.goto(base);
    await page.locator('.folder-card').first().waitFor();
    await page.locator('.nav-item[data-path="Singles"]').click();
    await page.locator('.track-title').first().waitFor();
    const rows = page.locator('.track-row');
    assert.equal(await rows.first().locator('.track-name').textContent(), entries[0].name.slice(0, -4));
    assert.ok(await rows.first().evaluate(row => row.offsetHeight > 46));
    const checkWindow = async () => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.ok(await rows.count() < 40);
      assert.ok(await rows.evaluateAll(rows => {
        const box = document.querySelector('#content').getBoundingClientRect();
        return rows[0].getBoundingClientRect().top <= box.top + 4 &&
          rows.at(-1).getBoundingClientRect().bottom >= box.bottom - 13 &&
          rows.every((row, i) => {
            const r = row.getBoundingClientRect(), name = row.querySelector('.track-name');
            return name.scrollWidth <= name.clientWidth && name.scrollHeight <= name.clientHeight &&
              (!i || Math.abs(rows[i - 1].getBoundingClientRect().bottom - r.top) < 1);
          });
      }), 'the mounted rows fill the viewport and names fit without overlap');
    };
    for (const y of [0, 50000, 50240, 49800, 72000, 14000, 0]) {
      await page.locator('#content').evaluate((el, y) => el.scrollTop = y, y);
      await checkWindow();
    }
    await page.setViewportSize({width: 320, height: 568});
    await page.waitForTimeout(80);
    await checkWindow();
    await page.locator('#open-search').click();
    await page.locator('#search').fill('1999 -');
    assert.equal(await rows.count(), 1);
    assert.equal(await rows.first().locator('.track-name').textContent(), entries[1998].name.slice(0, -4));
    await page.locator('#cancel-search').click();
    await checkWindow();
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Wrapped Singles filenames, deep scroll, resize and search passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
