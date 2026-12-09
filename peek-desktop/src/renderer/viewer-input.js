// Captures the guest's mouse/keyboard while control is granted and turns it
// into normalised control messages. Nothing here touches the host OS.
'use strict';
window.PeekDesktop = window.PeekDesktop || {};
(function (NS) {
  const P = NS.protocol;

  class ViewerInput {
    constructor(video, surface, send) {
      this.video = video;
      this.surface = surface;
      this.send = send;
      this.enabled = false;
      this.pendingMove = null;
      this.raf = 0;
      this.pressedKeys = new Set();
      this.pressedButtons = new Set();
      this.bound = false;
      this.handlers = {};
    }

    attach() {
      if (this.bound) return;
      this.bound = true;
      const s = this.surface;

      this.handlers.pointermove = (e) => this.onPointerMove(e);
      this.handlers.pointerdown = (e) => this.onPointerDown(e);
      this.handlers.pointerup = (e) => this.onPointerUp(e);
      this.handlers.wheel = (e) => this.onWheel(e);
      this.handlers.keydown = (e) => this.onKey(e, true);
      this.handlers.keyup = (e) => this.onKey(e, false);
      this.handlers.blur = () => this.releaseAll();
      this.handlers.contextmenu = (e) => { if (this.enabled) e.preventDefault(); };

      s.addEventListener('pointermove', this.handlers.pointermove);
      s.addEventListener('pointerdown', this.handlers.pointerdown);
      s.addEventListener('pointerup', this.handlers.pointerup);
      s.addEventListener('wheel', this.handlers.wheel, { passive: false });
      s.addEventListener('keydown', this.handlers.keydown);
      s.addEventListener('keyup', this.handlers.keyup);
      s.addEventListener('contextmenu', this.handlers.contextmenu);
      window.addEventListener('blur', this.handlers.blur);
    }

    setEnabled(enabled) {
      if (this.enabled === enabled) return;
      this.enabled = enabled;
      if (!enabled) this.releaseAll();
      if (enabled) {
        this.surface.focus();
        this.surface.classList.add('capturing');
      } else {
        this.surface.classList.remove('capturing');
      }
    }

    releaseAll() {
      for (const code of this.pressedKeys) this.send({ t: P.MSG.KEY, code, key: '', down: false });
      for (const b of this.pressedButtons) this.send({ t: P.MSG.BUTTON, b: Number(b), down: false });
      this.pressedKeys.clear();
      this.pressedButtons.clear();
      this.pendingMove = null;
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
    }

    // Video may be letterboxed inside the element; map to the actual frame.
    normalized(e) {
      const v = this.video;
      const rect = v.getBoundingClientRect();
      const vw = v.videoWidth || rect.width;
      const vh = v.videoHeight || rect.height;
      if (!vw || !vh || !rect.width || !rect.height) return null;
      const scale = Math.min(rect.width / vw, rect.height / vh);
      const w = vw * scale;
      const h = vh * scale;
      const left = rect.left + (rect.width - w) / 2;
      const top = rect.top + (rect.height - h) / 2;
      const x = (e.clientX - left) / w;
      const y = (e.clientY - top) / h;
      if (x < 0 || x > 1 || y < 0 || y > 1) return null;
      return { x, y };
    }

    onPointerMove(e) {
      if (!this.enabled) return;
      const p = this.normalized(e);
      if (!p) return;
      this.pendingMove = p;
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        if (this.pendingMove && this.enabled) {
          this.send({ t: P.MSG.MOUSE, x: this.pendingMove.x, y: this.pendingMove.y });
          this.pendingMove = null;
        }
      });
    }

    onPointerDown(e) {
      if (!this.enabled) return;
      e.preventDefault();
      this.surface.focus();
      try { this.surface.setPointerCapture(e.pointerId); } catch {}
      const b = e.button === 0 ? 0 : e.button === 1 ? 1 : e.button === 2 ? 2 : -1;
      if (b < 0) return;
      this.pressedButtons.add(b);
      this.send({ t: P.MSG.BUTTON, b, down: true });
    }

    onPointerUp(e) {
      if (!this.enabled) return;
      const b = e.button === 0 ? 0 : e.button === 1 ? 1 : e.button === 2 ? 2 : -1;
      if (b < 0) return;
      this.pressedButtons.delete(b);
      this.send({ t: P.MSG.BUTTON, b, down: false });
    }

    onWheel(e) {
      if (!this.enabled) return;
      e.preventDefault();
      this.send({ t: P.MSG.WHEEL, dy: e.deltaY });
    }

    onKey(e, down) {
      if (!this.enabled) return;
      // Leave Electron's own window shortcuts alone.
      if (e.key === 'F11' || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'i')) return;
      e.preventDefault();
      if (down) {
        if (e.repeat) return;
        this.pressedKeys.add(e.code);
      } else {
        this.pressedKeys.delete(e.code);
      }
      this.send({ t: P.MSG.KEY, code: e.code, key: e.key.length <= 2 ? e.key : '', down });
    }

    detach() {
      const s = this.surface;
      s.removeEventListener('pointermove', this.handlers.pointermove);
      s.removeEventListener('pointerdown', this.handlers.pointerdown);
      s.removeEventListener('pointerup', this.handlers.pointerup);
      s.removeEventListener('wheel', this.handlers.wheel);
      s.removeEventListener('keydown', this.handlers.keydown);
      s.removeEventListener('keyup', this.handlers.keyup);
      s.removeEventListener('contextmenu', this.handlers.contextmenu);
      window.removeEventListener('blur', this.handlers.blur);
      this.bound = false;
    }
  }

  NS.ViewerInput = ViewerInput;
})(window.PeekDesktop);
