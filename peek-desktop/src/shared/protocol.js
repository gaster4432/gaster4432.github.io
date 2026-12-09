// Control-channel protocol between the host and the guest.
//
// The guest only ever asks. The host is the only side that grants, and the
// Electron main process is the only place that actually injects input.
'use strict';
window.PeekDesktop = window.PeekDesktop || {};
(function (NS) {
  const VERSION = NS.config.CONTROL_PROTOCOL;

  const MSG = Object.freeze({
    HELLO: 'hello',
    REQUEST: 'control-request',
    GRANTED: 'control-granted',
    DENIED: 'control-denied',
    REVOKED: 'control-revoked',
    MOUSE: 'mouse',
    BUTTON: 'button',
    WHEEL: 'wheel',
    KEY: 'key',
    PING: 'ping',
    PONG: 'pong',
  });

  function hello() {
    return { t: MSG.HELLO, v: VERSION, app: 'peek-desktop' };
  }

  function parse(raw) {
    if (typeof raw !== 'string' || raw.length > 4096) return null;
    let msg;
    try { msg = JSON.parse(raw); } catch { return null; }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return null;
    return msg;
  }

  function isInput(msg) {
    return !!msg && (msg.t === MSG.MOUSE || msg.t === MSG.BUTTON ||
      msg.t === MSG.WHEEL || msg.t === MSG.KEY);
  }

  // Sanitise everything that comes off the wire. Returns null for junk so the
  // host can silently drop it instead of forwarding it to the OS.
  function sanitizeInput(msg) {
    if (!msg || typeof msg !== 'object') return null;
    switch (msg.t) {
      case MSG.MOUSE: {
        const x = Number(msg.x), y = Number(msg.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        return { t: MSG.MOUSE, x: clamp01(x), y: clamp01(y) };
      }
      case MSG.BUTTON: {
        const b = Number(msg.b);
        if (![0, 1, 2].includes(b) || typeof msg.down !== 'boolean') return null;
        return { t: MSG.BUTTON, b, down: msg.down };
      }
      case MSG.WHEEL: {
        const dy = Number(msg.dy);
        if (!Number.isFinite(dy)) return null;
        return { t: MSG.WHEEL, dy: Math.max(-2400, Math.min(2400, dy)) };
      }
      case MSG.KEY: {
        if (typeof msg.code !== 'string' || msg.code.length > 32) return null;
        if (typeof msg.down !== 'boolean') return null;
        const key = typeof msg.key === 'string' ? msg.key.slice(0, 8) : '';
        return { t: MSG.KEY, code: msg.code, key, down: msg.down };
      }
      default:
        return null;
    }
  }

  function clamp01(n) { return n < 0 ? 0 : n > 1 ? 1 : n; }

  NS.protocol = { VERSION, MSG, hello, parse, isInput, sanitizeInput };
})(window.PeekDesktop);
