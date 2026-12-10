#!/bin/sh
# Exercises install.sh for real, without touching the real install:
#   - fake HOME / XDG_DATA_HOME
#   - a local file:// "website" with a manifest, icon and release zip
#   - a pre-existing old install that must be removed before extracting
#   - an uninstall at the end that must remove everything
set -eu

here=$(cd "$(dirname "$0")" && pwd)
installer="$here/../install.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { printf 'ok - %s\n' "$*"; }

export HOME="$tmp/home"
export XDG_DATA_HOME="$tmp/data"
mkdir -p "$HOME" "$XDG_DATA_HOME"

# A previous install, as if from an older version.
mkdir -p "$XDG_DATA_HOME/peek-desktop" "$HOME/.local/bin" \
         "$XDG_DATA_HOME/applications" "$XDG_DATA_HOME/icons/hicolor/256x256/apps"
echo old > "$XDG_DATA_HOME/peek-desktop/OLD-MARKER"
echo old > "$HOME/.local/bin/peek-desktop"
echo old > "$XDG_DATA_HOME/applications/peek-desktop.desktop"
echo old > "$XDG_DATA_HOME/icons/hicolor/256x256/apps/peek-desktop.png"

# A fake release served over file://.
site="$tmp/site"
mkdir -p "$site/app"
cat > "$site/app/peek-desktop" <<'EOF'
#!/bin/sh
echo "peek-desktop works"
EOF
chmod +x "$site/app/peek-desktop"
echo icon > "$site/icon.png"

PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1; then PY="$c"; break; fi
done
[ -n "$PY" ] || fail "python is needed to build the test zip"
"$PY" -m zipfile -c "$site/Peek-Desktop-test.zip" "$site/app"

if command -v sha256sum >/dev/null 2>&1; then
  sha=$(sha256sum "$site/Peek-Desktop-test.zip" | cut -d' ' -f1)
else
  sha=$(shasum -a 256 "$site/Peek-Desktop-test.zip" | cut -d' ' -f1)
fi

if command -v cygpath >/dev/null 2>&1; then
  site_url="file:///$(cygpath -m "$site")"
else
  site_url="file://$site"
fi

cat > "$site/latest-linux.txt" <<EOF
version=0.0.0-test
file=Peek-Desktop-test.zip
url=$site_url/Peek-Desktop-test.zip
sha256=$sha
EOF

# Pretend to be Linux so install.sh takes its normal path on any dev machine.
mkdir -p "$tmp/bin"
cat > "$tmp/bin/uname" <<'EOF'
#!/bin/sh
if [ "${1:-}" = "-m" ]; then echo x86_64; else echo Linux; fi
EOF
chmod +x "$tmp/bin/uname"
PATH="$tmp/bin:$PATH"

out=$(PEEK_DESKTOP_BASE="$site_url" sh "$installer" 2>&1) || { printf '%s\n' "$out"; fail "installer exited non-zero"; }
printf '%s\n' "$out" | grep -q 'Existing Peek Desktop install found - removing it first' \
  || fail "installer did not detect the old install"
ok "old install was detected"

[ ! -e "$XDG_DATA_HOME/peek-desktop/OLD-MARKER" ] || fail "old files survived the reinstall"
ok "old files were removed"

[ -x "$HOME/.local/bin/peek-desktop" ] || fail "launcher is missing"
[ "$("$HOME/.local/bin/peek-desktop")" = "peek-desktop works" ] || fail "launcher does not run the new build"
ok "new build was extracted and runs through the launcher"

[ -e "$XDG_DATA_HOME/applications/peek-desktop.desktop" ] || fail "desktop entry is missing"
ok "launcher and desktop entry were installed"

PEEK_DESKTOP_BASE="$site_url" sh "$installer" --uninstall >/dev/null 2>&1 || fail "uninstall exited non-zero"
[ ! -e "$XDG_DATA_HOME/peek-desktop" ] || fail "install directory survived uninstall"
[ ! -e "$HOME/.local/bin/peek-desktop" ] || fail "launcher survived uninstall"
[ ! -e "$XDG_DATA_HOME/applications/peek-desktop.desktop" ] || fail "desktop entry survived uninstall"
ok "uninstall removed everything"

echo "INSTALL TEST PASSED"
