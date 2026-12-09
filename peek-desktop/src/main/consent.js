'use strict';
const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');

// The single source of truth for "may remote input be injected right now".
// The token never leaves the main process; the renderer only ever hears
// whether control is granted.
class ConsentGate extends EventEmitter {
  constructor() {
    super();
    this.active = null;
  }

  get granted() {
    return !!this.active;
  }

  get token() {
    return this.active ? this.active.token : null;
  }

  state() {
    if (!this.active) return { granted: false };
    return {
      granted: true,
      mode: this.active.mode,
      grantedAt: this.active.grantedAt,
    };
  }

  grant(mode = 'session') {
    if (this.active) return this.state();
    this.active = {
      token: crypto.randomBytes(24).toString('hex'),
      mode,
      grantedAt: Date.now(),
    };
    this.emit('changed', this.state());
    return this.state();
  }

  revoke(reason = 'host') {
    if (!this.active) return false;
    this.active = null;
    this.emit('changed', { granted: false, reason });
    return true;
  }

  // Every injected event is checked against this, in addition to the helper
  // checking the token it was armed with.
  validate(token) {
    return !!this.active && this.active.token === token;
  }
}

module.exports = { ConsentGate };
