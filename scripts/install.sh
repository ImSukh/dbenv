#!/bin/sh
# dbenv installer. Downloads the latest release binary for your platform.
#
#   curl -fsSL https://raw.githubusercontent.com/ImSukh/dbenv/main/scripts/install.sh | sh
#
# Respects DBENV_VERSION (default: latest) and DBENV_INSTALL_DIR (default: ~/.local/bin).

set -eu

REPO="ImSukh/dbenv"
INSTALL_DIR="${DBENV_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${DBENV_VERSION:-latest}"

say() { printf '%s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || die "curl is required"
command -v tar  >/dev/null 2>&1 || true  # not strictly required for dbenv binary, but helpful

os="$(uname -s)"
arch="$(uname -m)"

case "$os" in
  Linux)  os_name=linux ;;
  Darwin) os_name=darwin ;;
  *) die "unsupported OS: $os" ;;
esac

case "$arch" in
  x86_64|amd64) arch_name=x64 ;;
  arm64|aarch64) arch_name=arm64 ;;
  *) die "unsupported architecture: $arch" ;;
esac

# Intel Mac builds are temporarily disabled in CI (macos-13 free-tier queue).
# Direct users to build from source until they're re-enabled.
if [ "$os_name" = "darwin" ] && [ "$arch_name" = "x64" ]; then
  die "darwin-x64 prebuilt binaries are temporarily unavailable. build from source: git clone https://github.com/${REPO}.git && cd dbenv && bun install && bun run build"
fi

asset="dbenv-${os_name}-${arch_name}"

if [ "$VERSION" = "latest" ]; then
  tag=$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | \
    awk -F '"' '/"tag_name":/ {print $4; exit}')
  [ -n "$tag" ] || die "could not resolve latest release tag"
else
  tag="$VERSION"
fi

url="https://github.com/${REPO}/releases/download/${tag}/${asset}"
sha_url="${url}.sha256"

mkdir -p "$INSTALL_DIR"
tmp=$(mktemp)
trap 'rm -f "$tmp" "$tmp.sha256"' EXIT

say "→ downloading ${url}"
curl -fsSL "$url" -o "$tmp"

if curl -fsSL "$sha_url" -o "$tmp.sha256" 2>/dev/null; then
  say "→ verifying checksum"
  expected=$(awk '{print $1}' "$tmp.sha256")
  actual=$(
    if command -v sha256sum >/dev/null 2>&1; then sha256sum "$tmp" | awk '{print $1}';
    elif command -v shasum  >/dev/null 2>&1; then shasum -a 256 "$tmp" | awk '{print $1}';
    else die "no sha256sum or shasum available"; fi
  )
  [ "$expected" = "$actual" ] || die "checksum mismatch (expected $expected got $actual)"
fi

dest="${INSTALL_DIR}/dbenv"
install -m 0755 "$tmp" "$dest"

say "✓ installed dbenv $tag → $dest"

case ":$PATH:" in
  *":${INSTALL_DIR}:"*) ;;
  *) say "! ${INSTALL_DIR} is not in PATH. add: export PATH=\"${INSTALL_DIR}:\$PATH\"" ;;
esac

if ! command -v usql >/dev/null 2>&1; then
  cat <<EOF

dbenv requires 'usql' at runtime. install it:
  macOS:   brew install xo/xo/usql
  linux:   https://github.com/xo/usql/releases   (or: dbenv doctor --install-usql)
EOF
fi
