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
          assert.equal(await page.locator('.simple-track .track-number').first().textContent(), '1');
          assert.ok(await page.locator('.simple-track .track-title').first().evaluate(row =>
            Math.abs(row.getBoundingClientRect().right - row.querySelector('.track-name').getBoundingClientRect().right) < 1));
        } else {
          assert.deepEqual(await page.locator('.table-head span').allTextContents(), ['#', 'Filename']);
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
        window.audioSources = 0;
        if (window.AudioContext) {
          const original = AudioContext.prototype.createMediaElementSource;
          AudioContext.prototype.createMediaElementSource = function(...args) { window.audioSources++; return original.apply(this, args); };
        }
      });
      await page.goto(base);
      assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), viewport.width <= 768);
      await page.locator('.folder-card').first().waitFor();
      const albumGap = () => page.locator('.folder-art').first().evaluate(cover =>
        cover.getBoundingClientRect().top - document.querySelector('.mast').getBoundingClientRect().bottom);
      assert.equal(await albumGap(), phone ? 13 : 19);
      const welcomeDot = () => page.locator('#expand').evaluate(el => getComputedStyle(el, '::before').content !== 'none');
      assert.equal(await page.locator('#now-title').textContent(), 'Welcome to PiAmp');
      assert.ok(await page.locator('#now-title').evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.ok(await welcomeDot());
      await page.locator('[data-path="Singles"].nav-item').click();
      await page.locator('.track-row').first().waitFor();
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
      await page.locator('#now-art').click();
      assert.equal(await page.locator('.expanded .up-next, #play-next').count(), 0);
      assert.equal(await page.locator('.expanded #next').isVisible(), true);
      assert.match(await page.locator('#track-destination').innerText(), /^View album · Album 0/);
      await page.locator('#playing-sleeve').waitFor();
      assert.deepEqual((await page.evaluate(inspectUiGeometry)).errors, []);
      await page.locator('#collapse').click();
      await noQueue();
      await page.locator('.track-title').first().focus();
      await page.keyboard.press('k');
      assert.match(await page.locator('#now-title').textContent(), /02 Test/);
      assert.equal(await page.locator('.track-row.current .track-title').evaluate(el => el === document.activeElement), true);
      assert.equal(await page.locator('.track-row.current').count(), 1);
      await finishTrack();
      await page.waitForFunction(() => document.querySelector('#now-title').textContent.includes('03 Test'));
      await finishTrack();
      await page.waitForFunction(() => document.querySelector('audio').ended);
      assert.match(await page.locator('#now-title').textContent(), /03 Test/);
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
