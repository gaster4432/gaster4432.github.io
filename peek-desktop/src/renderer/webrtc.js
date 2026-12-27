// One screen peer connection, plus the two control data channels.
//
// Host  -> shares the screen and owns the consent decision.
// Guest -> views the screen and may ask for control.
'use strict';
window.PeekDesktop = window.PeekDesktop || {};
(function (NS) {
  const { Signaling } = NS;
  const P = NS.protocol;

  class PeekConnection {
    constructor(opts) {
      this.role = opts.role;
      this.server = opts.server;
      this.stream = opts.stream || null;
      this.lowBandwidth = opts.lowBandwidth !== false;
      this.onRemoteStream = opts.onRemoteStream || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.onControlState = opts.onControlState || (() => {});
      this.onControlRequest = opts.onControlRequest || (() => {});
      this.onPeerReset = opts.onPeerReset || (() => {});
      this.onInput = opts.onInput || (() => {});
      this.onError = opts.onError || (() => {});

      this.signal = new Signaling(this.server);
      this.pc = null;
      this.iceServers = [];
      this.control = null;
      this.pointer = null;
      this.controlGranted = false;
      this.code = null;
      this.lastPong = 0;
      this.pingTimer = null;
      this.closed = false;

      this.signal.onStatus = (s) => this.onStatus(s);
      this.signal.onError = (e) => this.onError(e);
      this.signal.onMessage = (kind, data) => this.handleSignal(kind, data);
    }

    async startHost() {
      if (!this.stream) throw new Error('No screen stream to share.');
      await this.loadIce();
      this.code = await this.signal.startHost((negotiation) => this.buildHostPc(negotiation));
      // The mailbox accepts a pre-deposited offer, so the host offers right
      // away instead of waiting for someone to join.
      await this.signal.rebuildHost();
      this.onStatus({ stage: 'waiting', code: this.code });
      return this.code;
    }

    async join(code) {
      await this.loadIce();
      await this.signal.join(code, null);
    }

    async loadIce() {
      try {
        const out = await this.signal.request('/ice');
        this.iceServers = Array.isArray(out.iceServers) ? out.iceServers : [];
      } catch {
        this.iceServers = [];
      }
    }

    newPc() {
      const pc = new RTCPeerConnection({ iceServers: this.iceServers });
      pc.addEventListener('connectionstatechange', () => {
        this.onStatus({ stage: 'connection', state: pc.connectionState });
        if (pc.connectionState === 'failed') {
          this.onError(new Error('The direct connection failed. Check the network and retry.'));
        }
        if (pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
          this.endControl('peer-disconnected');
        }
      });
      return pc;
    }

    async buildHostPc(negotiation) {
      this.closePc('new-negotiation');
      const pc = this.newPc();
      this.pc = pc;

      for (const track of this.stream.getTracks()) {
        try { track.contentHint = track.kind === 'video' ? 'text' : 'speech'; } catch {}
        const sender = pc.addTrack(track, this.stream);
        this.tuneSender(sender, track.kind).catch(() => {});
      }

      // Created before the offer, so the data channels are negotiated in the
      // same SDP the mailbox already forwards. No server change needed.
      this.control = pc.createDataChannel('control', { ordered: true });
      this.pointer = pc.createDataChannel('pointer', { ordered: false, maxRetransmits: 0 });
      this.wireHostChannels();

      this.onStatus({ stage: 'offering', negotiation });
      return pc;
    }

    // Screen content is mostly static. Capping bitrate, frame rate and
    // resolution keeps the link usable on a bad connection and cuts the
    // encode load when the pointer moves a lot. These are sender parameters,
    // so they can change without renegotiation.
    async tuneSender(sender, kind) {
      if (!sender || !sender.track) return;
      try {
        const params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        for (const enc of params.encodings) {
          if (kind === 'audio') {
            enc.maxBitrate = 24000;
          } else {
            enc.maxBitrate = this.lowBandwidth ? 900000 : 3500000;
            enc.maxFramerate = this.lowBandwidth ? 12 : 30;
            enc.scaleResolutionDownBy = this.lowBandwidth ? 1.5 : 1;
          }
        }
        params.degradationPreference = 'maintain-resolution';
        await sender.setParameters(params);
      } catch {}
    }

    setLowBandwidth(enabled) {
      this.lowBandwidth = !!enabled;
      if (this.role !== 'host' || !this.pc) return;
      for (const sender of this.pc.getSenders()) {
        this.tuneSender(sender, sender.track?.kind).catch(() => {});
      }
    }

    wireHostChannels() {
      this.control.onopen = () => {
        this.lastPong = Date.now();
        this.control.send(JSON.stringify(P.hello()));
        this.startPing();
      };
      this.control.onclose = () => this.endControl('channel-closed');
      this.control.onmessage = (event) => {
        const msg = P.parse(event.data);
        if (!msg) return;
        if (msg.t === P.MSG.REQUEST) {
          this.onControlRequest();
          return;
        }
        if (msg.t === P.MSG.PONG) {
          this.lastPong = Date.now();
          return;
        }
        if (P.isInput(msg) && this.controlGranted) {
          const safe = P.sanitizeInput(msg);
          if (safe) this.onInput(safe);
        }
      };
      this.pointer.onclose = () => this.endControl('channel-closed');
      this.pointer.onmessage = (event) => {
        if (!this.controlGranted) return;
        const msg = P.parse(event.data);
        const safe = msg && P.isInput(msg) ? P.sanitizeInput(msg) : null;
        if (safe && safe.t === P.MSG.MOUSE) this.onInput(safe);
      };
    }

    startPing() {
      this.stopPing();
      this.pingTimer = setInterval(() => {
        if (!this.control || this.control.readyState !== 'open') return;
        if (Date.now() - this.lastPong > 6000) {
          this.endControl('keepalive-timeout');
          return;
        }
        try { this.control.send(JSON.stringify({ t: P.MSG.PING })); } catch {}
      }, 2000);
    }

    stopPing() {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
    }

    grantControl() {
      if (this.role !== 'host' || !this.control || this.control.readyState !== 'open') return false;
      this.controlGranted = true;
      this.control.send(JSON.stringify({ t: P.MSG.GRANTED }));
      this.onControlState({ granted: true, role: 'host' });
      return true;
    }

    denyControl(reason = 'host-declined') {
      if (this.role !== 'host' || !this.control || this.control.readyState !== 'open') return;
      this.controlGranted = false;
      this.control.send(JSON.stringify({ t: P.MSG.DENIED, reason }));
      this.onControlState({ granted: false, role: 'host', reason });
    }

    endControl(reason = 'host') {
      const was = this.controlGranted;
      this.controlGranted = false;
      this.stopPing();
      if (was) {
        this.onControlState({ granted: false, role: this.role, reason });
        if (this.role === 'host' && this.control && this.control.readyState === 'open') {
          try { this.control.send(JSON.stringify({ t: P.MSG.REVOKED, reason })); } catch {}
        }
      }
    }

    async handleSignal(kind, data) {
      try {
        if (kind === 'answer' && this.role === 'host') {
          if (!this.pc || !data?.screen) return;
          await this.pc.setRemoteDescription(data.screen);
          this.onStatus({ stage: 'connecting' });
          return;
        }
        if (kind === 'offer' && this.role === 'guest' && data?.screen) {
          this.endControl('new-negotiation');
          if (this.pc) this.closePc();
          const pc = this.newPc();
          this.pc = pc;
          pc.ondatachannel = (event) => {
            if (event.channel.label === 'control') { this.control = event.channel; this.wireGuestControl(); }
            if (event.channel.label === 'pointer') { this.pointer = event.channel; this.wireGuestPointer(); }
          };
          pc.ontrack = (event) => {
            if (event.streams && event.streams[0]) this.onRemoteStream(event.streams[0]);
          };
          await pc.setRemoteDescription(data.screen);
          await this.signal.sendAnswer(pc);
          this.onStatus({ stage: 'connecting' });
        }
      } catch (err) {
        this.onError(err);
      }
    }

    wireGuestControl() {
      this.control.onopen = () => {
        this.control.send(JSON.stringify(P.hello()));
      };
      this.control.onclose = () => this.endControl('channel-closed');
      this.control.onmessage = (event) => {
        const msg = P.parse(event.data);
        if (!msg) return;
        if (msg.t === P.MSG.GRANTED) {
          this.controlGranted = true;
          this.onControlState({ granted: true, role: 'guest' });
        } else if (msg.t === P.MSG.DENIED) {
          this.controlGranted = false;
          this.onControlState({ granted: false, role: 'guest', reason: msg.reason });
        } else if (msg.t === P.MSG.REVOKED) {
          this.endControl(msg.reason || 'host');
        } else if (msg.t === P.MSG.PING) {
          try { this.control.send(JSON.stringify({ t: P.MSG.PONG })); } catch {}
        }
      };
    }

    wireGuestPointer() {
      this.pointer.onclose = () => this.endControl('channel-closed');
    }

    requestControl() {
      if (this.role !== 'guest' || !this.control || this.control.readyState !== 'open') return false;
      this.control.send(JSON.stringify({ t: P.MSG.REQUEST }));
      this.onControlState({ granted: false, role: 'guest', pending: true });
      return true;
    }

    sendInput(msg) {
      if (this.role !== 'guest' || !this.controlGranted) return false;
      const safe = P.sanitizeInput(msg);
      if (!safe) return false;
      const channel = safe.t === P.MSG.MOUSE ? this.pointer : this.control;
      if (!channel || channel.readyState !== 'open') return false;
      try {
        channel.send(JSON.stringify(safe));
        return true;
      } catch {
        return false;
      }
    }

    // A grant belongs to one viewer, so it ends before that peer is dropped.
    closePc(reason = 'closed') {
      // Has to run first: it does nothing once controlGranted is cleared.
      this.endControl(reason);
      // Unconditional: consent can be allowed in main while no channel holds it.
      if (this.role === 'host') this.onPeerReset();
      if (this.pc) {
        try { this.pc.close(); } catch {}
      }
      this.pc = null;
      this.control = null;
      this.pointer = null;
    }

    async close() {
      if (this.closed) return;
      this.closed = true;
      this.closePc();
      await this.signal.close().catch(() => {});
    }
  }

  NS.PeekConnection = PeekConnection;
})(window.PeekDesktop);
