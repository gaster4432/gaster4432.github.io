/* ==========================================
 * Site-wide bouncing background emoji.
 *
 * Both the emoji and its size come from the Bouncing Cat screensaver
 * (bounce.html), stored in localStorage:
 *   bounce_emoji       the last emoji picked there
 *   bounce_emoji_size  the last size slider value (16-80 px)
 *
 * The home page already has its own interactive cat (#homeCatFace), so there
 * we only keep its face and size in sync and let its existing animation run.
 * Every other page gets the same faint, non-interactive bouncing emoji behind
 * the content.
 * ========================================== */
(function () {
  'use strict';

  var EMOJI_KEY = 'bounce_emoji';
  var SIZE_KEY = 'bounce_emoji_size';
  var DEFAULT_EMOJI = '🐱';
  var DEFAULT_SIZE = 36; // matches the Bouncing Cat slider's default
  var MIN_SIZE = 16;
  var MAX_SIZE = 80;

  function readEmoji() {
    try {
      return localStorage.getItem(EMOJI_KEY) || DEFAULT_EMOJI;
    } catch (e) {
      return DEFAULT_EMOJI; // storage blocked
    }
  }

  function readSize() {
    try {
      var v = parseInt(localStorage.getItem(SIZE_KEY), 10);
      if (Number.isFinite(v)) return Math.max(MIN_SIZE, Math.min(MAX_SIZE, v));
    } catch (e) { /* storage blocked */ }
    return DEFAULT_SIZE;
  }

  var emoji = readEmoji();
  var size = readSize();
  var homeFace = document.getElementById('homeCatFace');

  // Keep up with changes made in another tab of the Bouncing Cat page.
  function watchChanges(apply) {
    window.addEventListener('storage', function (e) {
      if (e.key === EMOJI_KEY) emoji = e.newValue || DEFAULT_EMOJI;
      else if (e.key === SIZE_KEY) size = readSize();
      else return;
      apply();
    });
  }

  if (homeFace) {
    var applyHome = function () {
      homeFace.textContent = emoji;
      homeFace.style.fontSize = size + 'px';
    };
    applyHome();
    watchChanges(applyHome);
    return;
  }

  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var el = document.createElement('div');
  el.id = 'bgBounceEmoji';
  el.setAttribute('aria-hidden', 'true');
  el.textContent = emoji;
  el.style.cssText =
    'position:fixed;left:0;top:0;z-index:0;pointer-events:none;' +
    'line-height:1;opacity:0.12;user-select:none;' +
    'will-change:transform;transition:opacity 0.3s;';

  var apply = function () {
    el.textContent = emoji;
    el.style.fontSize = size + 'px';
  };
  apply();
  watchChanges(apply);

  function start() {
    var x = Math.random() * Math.max(1, window.innerWidth - size);
    var y = Math.random() * Math.max(1, window.innerHeight - size);
    var vx = 0.5 + Math.random() * 0.5;
    var vy = 0.5 + Math.random() * 0.5;

    (function step() {
      // Read the current size each frame so a live slider change shrinks or
      // grows the play area immediately.
      var maxX = Math.max(1, window.innerWidth - size);
      var maxY = Math.max(1, window.innerHeight - size);
      x += vx;
      y += vy;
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
