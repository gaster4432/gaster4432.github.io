#!/bin/sh
# Peek Desktop - Linux installer (Arch, SteamOS/Steam Deck, most distros)
#
#   curl -fsSL https://gaster4432.github.io/peek-desktop/install.sh | sh
#
# Extracts the release zip into ~/.local/share/peek-desktop, links
# ~/.local/bin/peek-desktop, and adds a desktop entry. Never uses sudo and
# never modifies the SteamOS read-only filesystem.
set -eu

BASE="${PEEK_DESKTOP_BASE:-https://gaster4432.github.io/peek-desktop}"
APP_NAME="Peek Desktop"
INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/peek-desktop"
BIN_DIR="$HOME/.local/bin"
DESKTOP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps"

say() { printf '%s\n' "$*"; }
die() { printf 'Peek Desktop install failed: %s\n' "$*" >&2; exit 1; }

UNINSTALL=0
NO_DESKTOP=0
for arg in "$@"; do
  case "$arg" in
    --uninstall) UNINSTALL=1 ;;
    --no-desktop) NO_DESKTOP=1 ;;
    -h|--help)
      say "Usage: install.sh [--uninstall] [--no-desktop]"
      say "  --uninstall   remove Peek Desktop from this user account"
      say "  --no-desktop  do not create the application-menu entry"
      exit 0 ;;
    *) die "unknown option: $arg" ;;
  esac
done

remove_install() {
  # A running instance keeps the old build in memory and would keep showing
  # the old behaviour after the files are replaced. Stop it first.
  if command -v pkill >/dev/null 2>&1; then
    pkill -f "$INSTALL_DIR/peek-desktop" 2>/dev/null || true
    pkill -f "$BIN_DIR/peek-desktop" 2>/dev/null || true
  fi
  rm -rf "$INSTALL_DIR"
  rm -f "$BIN_DIR/peek-desktop" "$DESKTOP_DIR/peek-desktop.desktop" "$ICON_DIR/peek-desktop.png"
}

if [ "$UNINSTALL" = 1 ]; then
  remove_install
  say "Peek Desktop removed."
  exit 0
fi

[ "$(uname -s)" = "Linux" ] || die "this installer is for Linux"
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;;
  aarch64|arm64) ARCH=aarch64 ;;
  *) die "unsupported architecture: $(uname -m)" ;;
esac

command -v curl >/dev/null 2>&1 || die "curl is required"
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
  die "sha256sum or shasum is required"
fi

# A re-run must behave like a clean install. Leftover files from an older
# version are the most common reason an update seems to change nothing.
if [ -d "$INSTALL_DIR" ] || [ -e "$BIN_DIR/peek-desktop" ] || [ -e "$DESKTOP_DIR/peek-desktop.desktop" ]; then
  say "Existing Peek Desktop install found - removing it first."
  remove_install
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

curl -fsSL "$BASE/latest-linux.txt" -o "$TMP/manifest" || die "could not fetch the release manifest from $BASE"

VERSION=""; FILE=""; URL=""; SHA=""
while IFS='=' read -r key value; do
  case "$key" in
    version) VERSION="$value" ;;
    file) FILE="$value" ;;
    url) URL="$value" ;;
    sha256) SHA="$value" ;;
  esac
done < "$TMP/manifest"

[ -n "$URL" ] && [ -n "$SHA" ] || die "no Linux build has been published yet"
FILE="${FILE:-Peek-Desktop.zip}"

say "Installing $APP_NAME $VERSION..."
curl -fL --progress-bar "$URL" -o "$TMP/$FILE" || die "download failed"

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "$TMP/$FILE" | awk '{print $1}')"
else
  ACTUAL="$(shasum -a 256 "$TMP/$FILE" | awk '{print $1}')"
fi
[ "$ACTUAL" = "$SHA" ] || die "checksum mismatch (expected $SHA, got $ACTUAL)"

extract_zip() {
  archive="$1"; dest="$2"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$archive" -d "$dest"
  elif command -v bsdtar >/dev/null 2>&1; then
    bsdtar -xf "$archive" -C "$dest"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -m zipfile -e "$archive" "$dest"
  else
    die "need unzip, bsdtar, or python3 to extract the Linux build"
  fi
}

# Replace the whole install directory so an upgrade cannot leave stale files.
rm -rf "$INSTALL_DIR"
mkdir -p "$INSTALL_DIR"
extract_zip "$TMP/$FILE" "$INSTALL_DIR"

EXEC_PATH="$(find "$INSTALL_DIR" -maxdepth 3 -type f -name 'peek-desktop' | head -n 1)"
[ -n "$EXEC_PATH" ] || die "the zip did not contain the peek-desktop executable"

# Some zip producers (and cross-built archives) drop the Unix executable bit.
APP_ROOT="$(dirname "$EXEC_PATH")"
chmod +x "$EXEC_PATH"
for f in chrome-sandbox chrome_crashpad_handler resources/input-helper/peek-input-helper; do
  [ -f "$APP_ROOT/$f" ] && chmod +x "$APP_ROOT/$f"
done

mkdir -p "$BIN_DIR"
ln -sf "$EXEC_PATH" "$BIN_DIR/peek-desktop"

if [ "$NO_DESKTOP" = 0 ]; then
  mkdir -p "$DESKTOP_DIR"
  if curl -fsSL "$BASE/icon.png" -o "$TMP/icon.png"; then
    mkdir -p "$ICON_DIR"
    cp "$TMP/icon.png" "$ICON_DIR/peek-desktop.png"
  fi
  cat > "$DESKTOP_DIR/peek-desktop.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Peek Desktop
Comment=Share your screen and allow consented remote control
Exec=$EXEC_PATH %U
Icon=peek-desktop
Terminal=false
Categories=Network;
EOF
  chmod +x "$DESKTOP_DIR/peek-desktop.desktop"
fi

say ""
say "$APP_NAME $VERSION installed."
say "  run: $BIN_DIR/peek-desktop"
say "  or open it from the application menu."
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) say "  note: $BIN_DIR is not in PATH" ;;
esac

if [ -e /dev/uinput ] && [ ! -w /dev/uinput ]; then
  say ""
  say "Remote control can use uinput on Linux (works on Wayland and X11),"
  say "but /dev/uinput is not writable by $USER. Either:"
  say "  sudo usermod -aG input $USER    (then log out and back in), or"
  say "  add a udev rule: KERNEL==\"uinput\", GROUP=\"input\", MODE=\"0660\""
  say "Without it the app falls back to the desktop portal or X11."
fi

if [ -r /proc/sys/kernel/unprivileged_userns_clone ] && [ "$(cat /proc/sys/kernel/unprivileged_userns_clone)" = 0 ]; then
  say ""
  say "Note: unprivileged user namespaces are disabled, so Electron's sandbox"
  say "may refuse to start. Enable them for this user session or check your"
  say "distribution's Electron/chrome-sandbox guidance."
fi

if [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; then
  say ""
  say "Wayland notes:"
  say "  - Screen capture uses xdg-desktop-portal + PipeWire."
  say "  - Remote control needs a RemoteDesktop-capable portal (KDE or GNOME)."
  say "  - On wlroots desktops, viewing works but control may be unavailable."
fi

if command -v pacman >/dev/null 2>&1; then
  say ""
  say "Arch/SteamOS packages usually needed:"
  say "  sudo pacman -S --needed pipewire xdg-desktop-portal unzip libxkbcommon"
  say "  KDE: xdg-desktop-portal-kde | GNOME: xdg-desktop-portal-gnome | wlroots: xdg-desktop-portal-wlr"
  say "Do not unlock SteamOS's read-only filesystem for this; everything lives in your home directory."
fi
