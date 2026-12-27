// Consent must not survive a change of viewer. Run: node --test peek-desktop/test/consent.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function channel() {
  return { readyState: 'open', send() {} };
}

function host() {
  class Signaling {
    close() { return Promise.resolve(); }
  }
  class RTCPeerConnection {
    addEventListener() {}
    createDataChannel() { return channel(); }
    close() {}
  }
  const window = {
    PeekDesktop: {
      Signaling,
      protocol: { MSG: { GRANTED: 'granted', REVOKED: 'revoked' } },
    },
  };
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/webrtc.js'), 'utf8');
  vm.runInNewContext(source, { window, RTCPeerConnection, setInterval, clearInterval });

  const seen = { resets: 0, states: [] };
  const conn = new window.PeekDesktop.PeekConnection({
    role: 'host',
    stream: { getTracks: () => [] },
    onPeerReset: () => { seen.resets++; },
    onControlState: (s) => seen.states.push(s.granted),
  });
  return { conn, seen };
}

test('a new viewer does not inherit control', async () => {
  const { conn, seen } = host();
  await conn.buildHostPc(1);
  assert.ok(conn.grantControl());

  // The next viewer arrives before the old channel has reported closed.
  await conn.buildHostPc(2);

  assert.strictEqual(conn.controlGranted, false);
  assert.deepStrictEqual(seen.states, [true, false]);
});

test('every viewer change revokes, even with no grant on the channel', async () => {
  const { conn, seen } = host();
  await conn.buildHostPc(1);
  const before = seen.resets;
  await conn.buildHostPc(2);
  assert.strictEqual(seen.resets, before + 1);
});
