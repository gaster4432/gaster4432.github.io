// Shared constants for the renderer. Loaded as a classic script before the
// other renderer files; everything hangs off window.PeekDesktop.
'use strict';
window.PeekDesktop = window.PeekDesktop || {};
window.PeekDesktop.config = {
  APP_NAME: 'Peek Desktop',
  PROTOCOL_VERSION: 5,
  CONTROL_PROTOCOL: 1,
  SIGNAL_DEFAULT: 'https://peek-signal.duckdns.org:6513',
};
