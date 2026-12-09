// Signaling client for the existing Peek mailbox (protocol 5).
//
// Non-trickle ICE: the offer/answer is only posted once gathering has
// finished (or timed out), so the SDP carries its candidates inline and the
// mailbox never has to relay an ICE message. The server needs no changes.
'use strict';
window.PeekDesktop = window.PeekDesktop || {};
(function (NS) {
  const { PROTOCOL_VERSION } = NS.config;

  function randomId(len = 16) {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('').slice(0, 48);
  }

  class Signaling {
    constructor(server) {
      this.server = String(server || NS.config.SIGNAL_DEFAULT).replace(/\/+$/, '');
      this.role = null;
      this.code = null;
      this.sid = randomId(12);
      this.attempt = randomId(12);
      this.negotiation = 0;
      this.pc = null;
      this.controller = new AbortController();
      this.onMessage = null;
      this.onError = null;
      this.onStatus = null;
      this.pcFactory = null; // async (negotiation) => RTCPeerConnection
      this.polling = false;
    }

    async request(path, body, timeout = 15000) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      const onAbort = () => controller.abort();
      this.controller.signal.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await fetch(this.server + path, {
          method: body ? 'POST' : 'GET',
          cache: 'no-store',
          headers: body ? { 'Content-Type': 'application/json' } : undefined,
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) {
          const err = new Error(data.error || `Server error (${res.status}).`);
          err.code = data.error;
          throw err;
        }
        return data;
      } finally {
        clearTimeout(timer);
        this.controller.signal.removeEventListener('abort', onAbort);
      }
    }

    async health() {
      const info = await this.request('/', null, 8000);
      if (info.protocol !== PROTOCOL_VERSION) {
        throw new Error(`Signaling server speaks protocol ${info.protocol}, this app needs ${PROTOCOL_VERSION}.`);
      }
      return info;
    }

    roomPath() {
      return `/room?code=${encodeURIComponent(this.code)}&role=${this.role}&sid=${this.sid}&attempt=${this.attempt}`;
    }

    async post(action, msg) {
      return this.request(this.roomPath(), { a: action, attempt: this.attempt, negotiation: this.negotiation, msg });
    }

    async startHost(pcFactory) {
      this.role = 'host';
      this.pcFactory = pcFactory;
      await this.health();
      const created = await this.request(`/room/create?role=host&sid=${this.sid}`, {});
      this.code = created.code;
      this.negotiation = created.negotiation || 0;
      this.onStatus?.({ stage: 'waiting', code: this.code });
      this.pollLoop();
      return this.code;
    }

    async join(code, pcFactory) {
      this.role = 'joiner';
      this.code = String(code || '').trim().toUpperCase();
      this.pcFactory = pcFactory;
      await this.health();
      const joined = await this.request(this.roomPath(), { a: 'join', attempt: this.attempt });
      this.negotiation = joined.negotiation || 0;
      this.onStatus?.({ stage: 'joined', negotiation: this.negotiation });
      this.pollLoop();
    }

    pollLoop() {
      if (this.polling) return;
      this.polling = true;
      (async () => {
        while (this.polling && !this.controller.signal.aborted) {
          try {
            const out = await this.request(this.roomPath(), null, 22000);
            await this.handleMessages(out);
          } catch (err) {
            if (this.controller.signal.aborted) return;
            if (err.code === 'no_host' || err.code === 'unknown_host' || err.code === 'unknown_joiner') {
              this.onError?.(err);
              this.stop();
              return;
            }
            // Network hiccup: keep the seat and retry.
            this.onStatus?.({ stage: 'reconnecting', error: err.message });
            await new Promise(r => setTimeout(r, 1200));
          }
        }
      })();
    }

    async handleMessages(out) {
      if (!out || !Array.isArray(out.msgs)) return;
      const negotiation = out.negotiation ?? this.negotiation;
      for (const msg of out.msgs) {
        if (msg.negotiation !== undefined && msg.negotiation !== negotiation) continue;
        if (msg.t === 'ready') {
          // A viewer arrived or rejoined: build a fresh peer connection and
          // offer for the new negotiation generation.
          this.negotiation = msg.negotiation ?? negotiation;
          await this.rebuildHost();
        } else if (msg.t === 'offer' && this.role === 'joiner') {
          await this.onMessage?.('offer', msg.data);
        } else if (msg.t === 'answer' && this.role === 'host') {
          await this.onMessage?.('answer', msg.data);
          await this.post('ack');
        } else if (msg.t === 'bye') {
          this.onStatus?.({ stage: 'guest-left' });
          await this.rebuildHost();
        }
      }
    }

    async rebuildHost() {
      if (this.role !== 'host' || !this.pcFactory) return;
      try {
        this.pc?.close();
        this.pc = await this.pcFactory(this.negotiation);
        await this.sendOffer(this.pc);
      } catch (err) {
        this.onError?.(err);
      }
    }

    async waitForGathering(pc, timeout = 5000) {
      if (pc.iceGatheringState === 'complete') return;
      await new Promise((resolve) => {
        const done = () => { clearTimeout(timer); pc.removeEventListener('icegatheringstatechange', check); resolve(); };
        const check = () => { if (pc.iceGatheringState === 'complete') done(); };
        const timer = setTimeout(done, timeout);
        pc.addEventListener('icegatheringstatechange', check);
      });
    }

    async sendOffer(pc) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.waitForGathering(pc);
      const data = { screen: pc.localDescription.toJSON() };
      await this.post('message', { t: 'offer', data, negotiation: this.negotiation });
      this.onStatus?.({ stage: 'offer-sent' });
    }

    async sendAnswer(pc) {
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.waitForGathering(pc);
      const data = { screen: pc.localDescription.toJSON() };
      await this.post('message', { t: 'answer', data, negotiation: this.negotiation });
      this.onStatus?.({ stage: 'answer-sent' });
    }

    stop() {
      this.polling = false;
      this.controller.abort();
    }

    async close() {
      if (this.code && this.role === 'host') {
        try { await this.post('close'); } catch {}
      } else if (this.code && this.role === 'joiner') {
        try { await this.post('leave'); } catch {}
      }
      this.stop();
    }
  }

  NS.Signaling = Signaling;
})(window.PeekDesktop);
