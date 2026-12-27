'use strict';
window.PeekDesktop = window.PeekDesktop || {};
(function (NS) {
  const { PeekConnection, ViewerInput } = NS;
  const $ = (id) => document.getElementById(id);

  const state = {
    mode: null,          // 'host' | 'guest' | null
    conn: null,
    stream: null,
    viewer: null,
    settings: null,
    info: null,
    toastTimer: 0,
  };

  function toast(message, bad = false) {
    const el = $('toast');
    el.textContent = message;
    el.classList.toggle('bad', bad);
    el.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { el.hidden = true; }, bad ? 6500 : 3500);
  }

  function show(view) {
    for (const id of ['homeView', 'hostView', 'guestView']) $(id).hidden = id !== view;
  }

  function statusText(s) {
    if (!s) return 'connecting…';
    switch (s.stage) {
      case 'waiting': return 'waiting for the other person…';
      case 'offering': return 'preparing the connection…';
      case 'offer-sent': return 'waiting for the other person…';
      case 'joined': return 'joined — waiting for the host’s screen…';
      case 'answer-sent': return 'answer sent — connecting…';
      case 'connecting': return 'connecting the two computers…';
      case 'guest-left': return 'the other person left';
      case 'reconnecting': return 'network hiccup — retrying…';
      case 'connection':
        if (s.state === 'connected') return 'connected';
        if (s.state === 'disconnected') return 'connection interrupted…';
        if (s.state === 'failed') return 'connection failed';
        return 'connecting…';
      default: return s.stage || 'working…';
    }
  }

  function onStatus(s) {
    if (s.stage === 'waiting' && s.code && state.mode === 'host') {
      $('roomCode').textContent = s.code;
      $('codePanel').hidden = false;
    }
    const connected = s.stage === 'connection' && s.state === 'connected';
    const pill = state.mode === 'host' ? $('hostStatus') : $('guestStatus');
    if (pill) {
      pill.textContent = statusText(s);
      pill.className = 'pill' + (connected ? ' pill-live' : s.stage === 'reconnecting' ? ' pill-warn' : '');
    }
    if (state.mode === 'guest' && connected) {
      $('requestControlBtn').disabled = !state.conn;
      $('guestCaption').textContent = 'screen connected';
    }
    if (state.mode === 'host' && connected) {
      $('hostHint').textContent = 'Connected. The other person can ask for control, and you decide.';
    }
  }

  function onError(err) {
    const message = err && err.message ? err.message : String(err);
    const detail = err && err.name ? `${err.name}: ${message}` : message;
    window.peekDesktop.logError?.('app', detail);
    refreshDiagnostics();
    toast(message, true);
  }

  function onRemoteStream(stream) {
    $('remoteVideo').srcObject = stream;
    $('guestCaption').textContent = 'screen connected';
  }

  // ── host control ─────────────────────────────────────────
  async function onControlRequest() {
    const conn = state.conn;
    const channel = conn?.control;
    if (!channel) return;
    const out = await window.peekDesktop.requestConsent();
    // The dialog can outlive the viewer who asked. An answer to it must never
    // reach whoever is connected now.
    const stale = state.conn !== conn || conn.control !== channel;
    if (out && out.granted) {
      if (stale || !conn.grantControl()) window.peekDesktop.revokeConsent();
    } else if (!stale) {
      conn.denyControl(out?.reason || 'host-declined');
    }
  }

  function onInput(event) {
    window.peekDesktop.controlEvent(event);
  }

  function onControlState(s) {
    if (!s) return;
    if (s.role === 'host') {
      if (s.granted) {
        $('controlBanner').hidden = false;
        $('hostHint').textContent = 'The other person is controlling this computer.';
      } else {
        $('controlBanner').hidden = true;
        // The gate in main must agree with the channel state.
        window.peekDesktop.revokeConsent();
      }
      return;
    }

    // guest
    const overlay = $('controlOverlay');
    const btn = $('requestControlBtn');
    if (s.granted) {
      overlay.hidden = false;
      btn.disabled = true;
      btn.textContent = 'Control granted';
      state.viewer?.setEnabled(true);
    } else {
      overlay.hidden = true;
      state.viewer?.setEnabled(false);
      btn.disabled = false;
      if (s.pending) {
        btn.textContent = 'Waiting for host…';
        btn.disabled = true;
      } else {
        btn.textContent = 'Request control';
        if (s.reason === 'host-declined') toast('The host declined control.');
        else if (s.reason) toast('Control ended: ' + s.reason);
      }
    }
  }

  // ── host session ────────────────────────────────────────
  async function openSources() {
    // Wayland cannot enumerate capture sources outside the portal, so the
    // compositor's own picker is used instead of our empty grid.
    if (state.info?.wayland) {
      startHost(null).catch((err) => { onError(err); stopHost(); });
      return;
    }
    $('sourceGrid').innerHTML = '<div class="source-empty">Looking for screens and windows…</div>';
    $('sourceModal').hidden = false;
    try {
      const sources = await window.peekDesktop.listSources();
      renderSources(sources);
    } catch (err) {
      $('sourceGrid').innerHTML = '<div class="source-empty">Could not list screens: ' + escapeHtml(err.message) + '</div>';
    }
  }

  function renderSources(sources) {
    const grid = $('sourceGrid');
    grid.replaceChildren();
    if (!sources.length) {
      const box = document.createElement('div');
      box.className = 'source-empty';
      box.append('No screens or windows were listed. ');
      const btn = document.createElement('button');
      btn.className = 'btn btn-sm';
      btn.textContent = 'Use the system picker';
      btn.addEventListener('click', () => {
        $('sourceModal').hidden = true;
        startHost(null).catch((err) => { onError(err); stopHost(); });
      });
      box.append(btn);
      grid.append(box);
      return;
    }
    for (const s of sources) {
      const btn = document.createElement('button');
      btn.className = 'source';
      btn.type = 'button';
      if (s.thumbnail) {
        const img = document.createElement('img');
        img.src = s.thumbnail;
        img.alt = '';
        btn.append(img);
      }
      const name = document.createElement('span');
      name.className = 'source-name';
      name.textContent = s.name;
      const tag = document.createElement('span');
      tag.className = 'source-tag';
      tag.textContent = s.isScreen ? 'Full screen · control available' : 'Window · view only';
      btn.append(name, tag);
      btn.addEventListener('click', () => {
        $('sourceModal').hidden = true;
        startHost(s.id).catch((err) => { onError(err); stopHost(); });
      });
      grid.append(btn);
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function startHost(sourceId) {
    if (sourceId) await window.peekDesktop.chooseSource(sourceId);
    const wantsAudio = $('shareAudio').checked;

    const waylandHint = (err) => {
      const detail = `${err?.name || 'Error'}: ${err?.message || err}`;
      if (!state.info?.wayland) return new Error(detail);
      return new Error('Screen capture failed on Wayland (' + detail + '). ' +
        'Check that xdg-desktop-portal and xdg-desktop-portal-kde are installed and running.');
    };

    // Capture first: getDisplayMedia needs the click's user activation, and
    // awaiting an IPC round-trip before it can lose that activation.
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: wantsAudio });
    } catch (err) {
      if (wantsAudio) {
        toast('Desktop audio was not available; sharing video only.', true);
        try {
          stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        } catch (retryErr) {
          throw waylandHint(retryErr);
        }
      } else {
        throw waylandHint(err);
      }
    }
    window.peekDesktop.setSettings({ shareAudio: wantsAudio }).catch(() => {});

    state.stream = stream;
    state.mode = 'host';
    $('localVideo').srcObject = stream;
    show('hostView');
    $('hostStatus').textContent = 'starting…';
    $('hostHint').textContent = '';

    const conn = new PeekConnection({
      role: 'host',
      server: state.settings.signalServer,
      stream,
      lowBandwidth: $('lowBandwidth').checked,
      onStatus,
      onError,
      onControlRequest,
      onControlState,
      onInput,
      onPeerReset: () => window.peekDesktop.revokeConsent(),
    });
    state.conn = conn;

    const code = await conn.startHost();
    $('roomCode').textContent = code;
    $('codePanel').hidden = false;
    refreshDiagnostics();

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) videoTrack.addEventListener('ended', () => stopHost(), { once: true });
  }

  async function stopHost() {
    const conn = state.conn;
    const stream = state.stream;
    state.conn = null;
    state.stream = null;
    state.mode = null;
    await window.peekDesktop.revokeConsent();
    window.peekDesktop.clearSource();
    conn?.close().catch(() => {});
    stream?.getTracks().forEach(t => { try { t.stop(); } catch {} });
    $('localVideo').srcObject = null;
    $('codePanel').hidden = true;
    $('controlBanner').hidden = true;
    show('homeView');
  }

  // ── guest session ──────────────────────────────────────
  async function join() {
    const code = $('codeInput').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,10}$/.test(code)) {
      $('joinHint').textContent = 'Enter the code the host showed you (4–10 letters or digits).';
      return;
    }
    $('joinHint').textContent = 'Connecting…';
    state.mode = 'guest';
    show('guestView');
    $('guestStatus').textContent = 'joining…';
    $('requestControlBtn').disabled = true;
    $('requestControlBtn').textContent = 'Request control';
    $('controlOverlay').hidden = true;

    state.viewer = new ViewerInput($('remoteVideo'), $('remoteSurface'), (msg) => state.conn?.sendInput(msg));
    state.viewer.attach();

    const conn = new PeekConnection({
      role: 'guest',
      server: state.settings.signalServer,
      onRemoteStream,
      onStatus,
      onError,
      onControlState,
    });
    state.conn = conn;
    try {
      await conn.join(code);
    } catch (err) {
      onError(err);
      leave();
    }
  }

  async function leave() {
    const conn = state.conn;
    state.conn = null;
    state.mode = null;
    state.viewer?.releaseAll();
    state.viewer?.setEnabled(false);
    conn?.close().catch(() => {});
    $('remoteVideo').srcObject = null;
    $('guestCaption').textContent = 'waiting for the host’s screen…';
    $('controlOverlay').hidden = true;
    $('requestControlBtn').disabled = true;
    show('homeView');
  }

  function onUpdateState(s) {
    const ready = s?.status === 'ready';
    $('updateBar').hidden = !ready && s?.status !== 'downloading';
    $('updateBtn').hidden = !ready;
    if ($('updateBar').hidden) return;
    $('updateText').textContent = ready
      ? `Version ${s.version} is ready. It also installs when you close Peek.`
      : `Downloading version ${s.version}…`;
  }

  // ── wiring ─────────────────────────────────────────────
  async function init() {
    state.info = await window.peekDesktop.info();
    state.settings = await window.peekDesktop.getSettings();
    $('appVersion').textContent = 'v' + state.info.version;
    $('shareAudio').checked = !!state.settings.shareAudio;
    $('lowBandwidth').checked = state.settings.lowBandwidth !== false;
    $('lowBandwidth').addEventListener('change', () => {
      const on = $('lowBandwidth').checked;
      window.peekDesktop.setSettings({ lowBandwidth: on });
      state.conn?.setLowBandwidth(on);
      toast(on ? 'Low bandwidth mode on.' : 'Higher quality mode on.');
    });
    if (state.info.wayland) {
      // The portal picker is video-only for now; a virtual audio source is a
      // separate setup step, so do not pretend the checkbox works.
      $('shareAudio').checked = false;
      $('shareAudio').disabled = true;
      $('shareAudio').closest('label').title = 'Desktop audio capture is not available on Wayland yet.';
    }
    updateHelperPill(state.info.control);

    window.peekDesktop.onHelperState(updateHelperPill);

    window.peekDesktop.onUpdateState(onUpdateState);
    onUpdateState(await window.peekDesktop.updateState());
    $('updateBtn').addEventListener('click', () => window.peekDesktop.restartToUpdate());

    window.peekDesktop.onConsentChanged((s) => {
      if (state.mode !== 'host') return;
      if (s.granted) {
        $('controlBanner').hidden = false;
      } else {
        $('controlBanner').hidden = true;
        state.conn?.endControl(s.reason || 'host');
      }
    });

    window.peekDesktop.onRevokeToGuest(() => state.conn?.endControl('host'));

    $('hostBtn').addEventListener('click', openSources);
    $('closeSourcesBtn').addEventListener('click', () => { $('sourceModal').hidden = true; });
    $('sourceModal').addEventListener('click', (e) => { if (e.target === $('sourceModal')) $('sourceModal').hidden = true; });

    $('joinBtn').addEventListener('click', join);
    $('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
    $('codeInput').addEventListener('input', () => {
      $('codeInput').value = $('codeInput').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    });

    $('copyCodeBtn').addEventListener('click', async () => {
      const code = $('roomCode').textContent;
      try { await navigator.clipboard.writeText(code); toast('Code copied.'); }
      catch { toast('Could not copy the code.', true); }
    });

    $('stopShareBtn').addEventListener('click', stopHost);
    $('leaveBtn').addEventListener('click', leave);
    $('stopControlBtn').addEventListener('click', () => window.peekDesktop.revokeConsent());
    $('requestControlBtn').addEventListener('click', () => {
      if (!state.conn?.requestControl()) toast('The control channel is not ready yet.', true);
    });
    $('stopGuestControlBtn').addEventListener('click', () => {
      state.viewer?.setEnabled(false);
      $('controlOverlay').hidden = true;
      $('requestControlBtn').disabled = false;
      $('requestControlBtn').textContent = 'Request control';
    });

    $('remoteSurface').addEventListener('click', () => {
      if (state.viewer?.enabled) $('remoteSurface').focus();
    });

    $('fullscreenBtn').addEventListener('click', toggleFullscreen);
    $('remoteVideo').addEventListener('dblclick', toggleFullscreen);
    document.addEventListener('fullscreenchange', () => {
      $('fullscreenBtn').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
    });

    $('copyDiagBtn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('diagText').textContent);
        toast('Diagnostics copied.');
      } catch {
        toast('Could not copy diagnostics.', true);
      }
    });

    await refreshDiagnostics();
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $('remoteSurface').requestFullscreen();
    } catch (err) {
      onError(err);
    }
  }

  async function refreshDiagnostics() {
    try {
      const d = await window.peekDesktop.diagnostics();
      $('diagText').textContent = JSON.stringify(d, null, 2);
    } catch (err) {
      $('diagText').textContent = 'Could not collect diagnostics: ' + err.message;
    }
  }

  function updateHelperPill(control) {
    const pill = $('helperPill');
    refreshDiagnostics();
    if (!control) return;
    const stateName = control.state;
    if (stateName === 'ready') {
      pill.textContent = 'input helper: ready' + (control.backend ? ' (' + control.backend + ')' : '');
      pill.className = 'pill pill-live';
    } else if (stateName === 'missing') {
      pill.textContent = 'input helper: not built';
      pill.className = 'pill pill-warn';
    } else if (stateName === 'error') {
      pill.textContent = 'input helper: error';
      pill.className = 'pill pill-bad';
    } else {
      pill.textContent = 'input helper: ' + stateName;
      pill.className = 'pill';
    }
    if (control.detail) pill.title = control.detail;
  }

  // Closing the window quits the app, so release the signaling room with a
  // keepalive request instead of leaving the other side waiting.
  window.addEventListener('beforeunload', () => {
    const s = state.conn?.signal;
    if (!s || !s.code) return;
    const body = s.role === 'host'
      ? { a: 'close' }
      : { a: 'leave', attempt: s.attempt, negotiation: s.negotiation };
    try {
      fetch(s.server + s.roomPath(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true,
      }).catch(() => {});
    } catch {}
  });

  init().catch(err => toast(err.message, true));
})(window.PeekDesktop);
