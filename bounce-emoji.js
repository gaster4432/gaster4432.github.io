/* ==========================================
 * Site-wide bouncing background emoji.
 *
 * The emoji is whatever was last picked in the Bouncing Cat screensaver
 * (bounce.html), stored in localStorage under "bounce_emoji".
 *
 * The home page already has its own interactive cat (#homeCatFace), so there
 * we only keep its face in sync and let its existing animation run. Every
 * other page gets the same faint, non-interactive bouncing emoji behind the
 * content.
 * ========================================== */
(function () {
  'use strict';

  var KEY = 'bounce_emoji';
  var DEFAULT_EMOJI = '🐱';

  function readEmoji() {
    try {
      return localStorage.getItem(KEY) || DEFAULT_EMOJI;
    } catch (e) {
      return DEFAULT_EMOJI; // storage blocked
    }
  }

  var emoji = readEmoji();
  var homeFace = document.getElementById('homeCatFace');

  // Keep up with emoji changes made in another tab of the Bouncing Cat page.
  function watchChanges(apply) {
    window.addEventListener('storage', function (e) {
      if (e.key !== KEY) return;
      emoji = e.newValue || DEFAULT_EMOJI;
      apply();
    });
  }

  if (homeFace) {
    homeFace.textContent = emoji;
    watchChanges(function () { homeFace.textContent = emoji; });
    return;
  }

  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var el = document.createElement('div');
  el.id = 'bgBounceEmoji';
  el.setAttribute('aria-hidden', 'true');
  el.textContent = emoji;
  el.style.cssText =
    'position:fixed;left:0;top:0;z-index:0;pointer-events:none;' +
    'font-size:28px;line-height:1;opacity:0.12;user-select:none;' +
    'will-change:transform;transition:opacity 0.3s;';

  watchChanges(function () { el.textContent = emoji; });

  function start() {
    var size = 32;
    var x = Math.random() * Math.max(1, window.innerWidth - size);
    var y = Math.random() * Math.max(1, window.innerHeight - size);
    var vx = 0.5 + Math.random() * 0.5;
    var vy = 0.5 + Math.random() * 0.5;

    (function step() {
      x += vx;
      y += vy;
      var maxX = window.innerWidth - size;
      var maxY = window.innerHeight - size;
      if (x < 0 || x > maxX) { vx = -vx; x = Math.max(0, Math.min(x, maxX)); }
      if (y < 0 || y > maxY) { vy = -vy; y = Math.max(0, Math.min(y, maxY)); }
      el.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      requestAnimationFrame(step);
    })();
  }

  if (document.body) {
    document.body.appendChild(el);
    start();
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      document.body.appendChild(el);
      start();
    });
  }
})();
