'use strict';
const { desktopCapturer, screen, session } = require('electron');

// The source the person picked, kept in main because DesktopCapturerSource
// objects are not serialisable. The renderer only ever gets an id.
let selected = null; // { source, display }
let sourceCache = new Map();

function displayForSource(source) {
  if (source && source.display_id) {
    const match = screen.getAllDisplays().find(d => String(d.id) === String(source.display_id));
    if (match) return match;
  }
  // Window sources and some Wayland portals do not expose a display id.
  // Control then maps to the primary display; the UI says so.
  return screen.getPrimaryDisplay();
}

function publicDisplay(display) {
  if (!display) return null;
  return {
    id: display.id,
    bounds: display.bounds,
    scaleFactor: display.scaleFactor,
    primary: display.id === screen.getPrimaryDisplay().id,
  };
}

async function listSources() {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: false,
  });
  sourceCache = new Map(sources.map(s => [s.id, s]));
  return sources.map(s => ({
    id: s.id,
    name: s.name,
    isScreen: s.id.startsWith('screen:'),
    displayId: s.display_id || '',
    thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : '',
  }));
}

function chooseSource(id) {
  const source = sourceCache.get(id);
  if (!source) throw new Error('That source is no longer available. Refresh the list.');
  const display = displayForSource(source);
  selected = { source, display };
  return {
    id: source.id,
    name: source.name,
    isScreen: source.id.startsWith('screen:'),
    display: publicDisplay(display),
    controllable: source.id.startsWith('screen:'),
  };
}

function clearSource() {
  selected = null;
}

function selectedInfo() {
  if (!selected) return null;
  return {
    id: selected.source.id,
    name: selected.source.name,
    isScreen: selected.source.id.startsWith('screen:'),
    display: publicDisplay(selected.display),
    controllable: selected.source.id.startsWith('screen:'),
  };
}

// getDisplayMedia() in the renderer resolves through this handler. Audio is
// requested as loopback; platforms that cannot provide it simply produce a
// video-only stream.
function installDisplayMediaHandler() {
  // Our own picker is used everywhere so we know which display was shared
  // and can map control coordinates into it. On Wayland the portal may
  // still show its own dialog as well; that is a cosmetic cost worth paying
  // for having a known display.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!selected) {
      callback({});
      return;
    }
    const options = { video: selected.source };
    if (request.audioRequested) options.audio = 'loopback';
    callback(options);
  }, { useSystemPicker: false });
}

module.exports = {
  listSources, chooseSource, clearSource, selectedInfo,
  installDisplayMediaHandler, publicDisplay,
};
