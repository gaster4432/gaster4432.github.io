# Peek Desktop

Electron desktop app for **Peek**: share a screen with a code, and let the guest
control the mouse and keyboard **only after the host approves it**.

It reuses the existing Peek signaling mailbox (`../peek-node`, protocol 5). No
server changes are needed: the control data channels are negotiated inside the
same screen SDP the mailbox already forwards.

## Layout

```
src/main/       Electron main process: capture, consent gate, input helper
src/preload/    contextBridge API (no Node in the renderer)
src/renderer/   UI, WebRTC, signaling client, guest input capture
src/shared/     renderer-side constants and the control protocol
native/input-helper/  Rust helper that injects input (enigo)
install.ps1     Windows one-liner installer (served by GitHub Pages)
install.sh      Linux installer (extracts the release zip, Arch/Steam Deck aware)
```

## Develop

```sh
npm install          # postinstall runs scripts/fix-electron.js
npm start
```

The native helper is optional for the UI to run, but remote control needs it:

```sh
# needs Rust
npm run helper:build
```

Without the helper the app still shares the screen and reports
`input helper: not built`.

## Build

```sh
npm run helper:build
npm run dist          # Windows NSIS + Linux zip, output in dist/
npm run manifest      # regenerate latest.json / latest-*.txt
```

`dist/` is git-ignored. Binaries go to GitHub Releases; manifests are committed
so the install scripts have a stable URL.

The Linux artifact is a zip of the unpacked app. Build it on Linux (or the CI
workflow) so the Unix executable bits survive; `install.sh` extracts it into
`~/.local/share/peek-desktop`.

Linux build prerequisites: Rust, `libxkbcommon-dev` (enigo's libei backend
links `-lxkbcommon`), plus the Electron dependencies of your distro.

## Test

```sh
npm run test:integration
```

This runs two real WebRTC peers (host and guest) in a hidden Electron window
against a local `peek-node`, and checks the offer/answer, data channels,
consent messages, remote video track, and the mouse-event round-trip.

## Releasing

Push to `main`. The release workflow hashes the build inputs (`src/`, the
helper sources and lockfiles, `package.json`, `electron-builder.yml`), compares
the hash with `build-info.json` from the most recent Peek Desktop release, and
only rebuilds when something changed. A rebuild:

1. auto-increments the patch version from the latest `peek-desktop-v*` tag,
2. builds and tests Windows and Linux,
3. publishes a GitHub Release with both artifacts and `build-info.json`,
4. regenerates and commits the install manifests.

Tags are created by the workflow, not pushed by hand. Run the workflow manually
with `force` to rebuild even when the hash matches.

## Install scripts

- Windows: `irm https://gaster4432.github.io/peek-desktop/install.ps1 | iex`
- Linux: `curl -fsSL https://gaster4432.github.io/peek-desktop/install.sh | sh`

Both read the manifest from GitHub Pages, verify SHA256, and install per-user.

## Updates

The app reads `latest.json` at start and every six hours. A newer build is
downloaded from the GitHub release, checked against its SHA-256 and installed
when the user clicks "Restart and update" or closes the app. Windows runs the
NSIS installer silently; Linux swaps the install folder. Development runs never
update. Builds are not code signed, so this trusts the repository and the site.

Closing the window ends the process.

## Control model

- The guest can only **request** control.
- The host approves in a native dialog; main process grants and arms the
  helper with a token.
- The renderer never sees the token. Main validates every event and the helper
  validates it again.
- The host can revoke from the red banner, the tray, or `Ctrl+Alt+Shift+Q`.
- Control ends on disconnect, channel close, helper error, or a new negotiation.

## Platform notes

- **Windows**: screen share + control via SendInput. Elevated target windows may
  reject non-elevated injection.
- **Linux X11**: screen share + control via XTest.
- **Wayland (KDE/SteamOS Desktop Mode)**: capture through the desktop portal and
  PipeWire. Control uses enigo's libei backend through the RemoteDesktop portal
  when the desktop exposes it; otherwise the app is view-only and says so.

### Linux control backends

The Rust helper picks a backend at runtime:

1. **uinput** when `/dev/uinput` is writable. This works on Wayland and X11
   without a portal and is the recommended path. `install.sh` prints the
   group/udev hint if the device is not writable.
2. **enigo/libei** through the RemoteDesktop portal on Wayland.
3. **enigo/XTest** on X11.

Set `PEEK_INPUT_BACKEND=enigo` to force the portal/X11 path when a compositor
ignores virtual uinput devices.
- **Steam Deck**: use Desktop Mode. The installer never touches the read-only
  filesystem.

Electron bundles its own Chromium, so media does not depend on the system
webview. Rust is only the input helper.

## Security

The room code is the only authentication on the signaling side. Control is a
separate, explicit host decision, and the UI never grants it automatically.
Only share a code with someone you trust, and stop control when you are done.
