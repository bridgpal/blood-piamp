// Runs inside a browser page, both in the visual audit and browser regression suite.
module.exports = function inspectUiGeometry() {
  const errors = [];
  const check = (ok, message) => { if (!ok) errors.push(message); };
  const box = element => element.getBoundingClientRect();
  const visibleCenter = element => {
    const r = box(element), x = r.x + r.width / 2, y = r.y + r.height / 2;
    if (!r.width || !r.height || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    for (let p = element; p; p = p.parentElement) {
      const s = getComputedStyle(p), b = box(p);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < .05) return false;
      if (/(auto|scroll|hidden|clip)/.test(s.overflowX) && (x < b.left || x >= b.right)) return false;
      if (/(auto|scroll|hidden|clip)/.test(s.overflowY) && (y < b.top || y >= b.bottom)) return false;
    }
    return true;
  };
  check(document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1, 'Page overflows horizontally');
  const player = box(document.querySelector('.player-window'));
  check(player.top >= 0 && player.bottom <= innerHeight + 1, 'Player extends outside the viewport');
  const play = box(document.querySelector('#play-toggle')), transport = box(document.querySelector('.transport'));
  check(Math.abs(play.x + play.width / 2 - transport.x - transport.width / 2) < 1, 'Main play button is off-center');
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (coarse) {
    for (const button of document.querySelectorAll('.transport button, .track-title')) {
      if (!visibleCenter(button)) continue;
      const r = box(button);
      check(r.width >= 44 && r.height >= 44, 'Touch action target is smaller than 44px');
    }
  }
  for (const card of document.querySelectorAll('.folder-card')) {
    const sleeve = box(card.querySelector('.folder-art')), button = card.querySelector('.album-play');
    const style = getComputedStyle(button);
    if (style.display === 'none') continue;
    const r = box(button);
    check(Math.abs(sleeve.bottom - r.bottom - 12) < 1 && Math.abs(sleeve.right - r.right - 12) < 1,
      'Album play button is not inset inside its sleeve');
    // A newly hovered/focused control may be at the start of its opacity fade.
    if (Number(style.opacity) < .05 && !card.matches(':hover, :focus-within')) {
      check(style.pointerEvents === 'none', 'Inactive album play button intercepts input');
    }
  }
  let testedTargets = 0;
  for (const control of document.querySelectorAll('button, a[href], input')) {
    if (control.closest('[inert]') || control.disabled || !visibleCenter(control) || getComputedStyle(control).pointerEvents === 'none') continue;
    const r = box(control), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    check(hit === control || control.contains(hit), `Control center is obstructed: ${control.id || control.className}`);
    testedTargets++;
  }
  for (const image of document.querySelectorAll('.album-sleeve img:not([hidden])')) {
    if (!image.complete || !image.naturalWidth) continue;
    const r = box(image), sleeve = box(image.parentElement);
    check(r.top >= sleeve.top - 1 && r.left >= sleeve.left - 1 && r.bottom <= sleeve.bottom + 1 && r.right <= sleeve.right + 1,
      'Loaded album artwork escapes its sleeve');
  }
  return {errors, testedTargets, viewport: {width: innerWidth, height: innerHeight}, coarse};
};
