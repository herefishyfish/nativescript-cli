#!/usr/bin/env sh
# Installs the native Blood NativeScript CLI (`ns`) and `tns` / `nativescript` symlinks on macOS and Linux.
set -eu

VERSION="${NS_CLI_VERSION:-latest}"
REPO="${NS_RELEASE_REPO:-NativeScript/nativescript-cli}"
INSTALL_DIR="${NS_INSTALL_DIR:-$HOME/.local/bin}"
LOCAL_BIN=""
CHECKSUM_FILE=""

usage() {
	cat <<'EOF'
Usage: install.sh [options]

Options:
  --local <binary>      Install a local `ns` binary (or .tar.gz archive) instead of downloading
  --version <tag>       Release tag to download (default: latest)
  --repo <owner/repo>   GitHub repository for releases (default: NativeScript/nativescript-cli)
  --dir <path>          Install directory (default: $NS_INSTALL_DIR or $HOME/.local/bin)
  --checksums <file>    Optional SHA256SUMS.txt file to verify against
  -h, --help            Show this help message
EOF
}

while [ "$#" -gt 0 ]; do
	case "$1" in
		--local)
			[ "$#" -ge 2 ] || { printf 'error: --local requires a path\n' >&2; exit 1; }
			LOCAL_BIN="$2"
			shift 2
			;;
		--version)
			[ "$#" -ge 2 ] || { printf 'error: --version requires a value\n' >&2; exit 1; }
			VERSION="$2"
			shift 2
			;;
		--repo)
			[ "$#" -ge 2 ] || { printf 'error: --repo requires owner/repo\n' >&2; exit 1; }
			REPO="$2"
			shift 2
			;;
		--dir)
			[ "$#" -ge 2 ] || { printf 'error: --dir requires a path\n' >&2; exit 1; }
			INSTALL_DIR="$2"
			shift 2
			;;
		--checksums)
			[ "$#" -ge 2 ] || { printf 'error: --checksums requires a path\n' >&2; exit 1; }
			CHECKSUM_FILE="$2"
			shift 2
			;;
		-h|--help)
			usage
			exit 0
			;;
		*)
			printf 'error: unknown option: %s\n' "$1" >&2
			usage >&2
			exit 1
			;;
	esac
done

detect_os() {
	case "$(uname -s)" in
		Darwin) printf 'macos' ;;
		Linux)  printf 'linux' ;;
		*)
			printf 'error: unsupported OS: %s\n' "$(uname -s)" >&2
			exit 1
			;;
	esac
}

detect_arch() {
	case "$(uname -m)" in
		x86_64|amd64)   printf 'x86_64' ;;
		arm64|aarch64)  printf 'arm64' ;;
		*)
			printf 'error: unsupported CPU architecture: %s\n' "$(uname -m)" >&2
			exit 1
			;;
	esac
}

sha256_file() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | awk '{print tolower($1)}'
	elif command -v shasum >/dev/null 2>&1; then
		shasum -a 256 "$1" | awk '{print tolower($1)}'
	else
		return 1
	fi
}

verify_checksum() {
	file_path="$1"
	expected_name="$2"
	sums_path="$3"

	[ -n "$sums_path" ] && [ -f "$sums_path" ] || return 0

	expected_hash="$(awk -v name="$expected_name" '
		$0 !~ /^#/ && NF >= 2 {
			f = $2
			sub(/^\*/, "", f)
			sub(/^.*\//, "", f)
			if (f == name) {
				print tolower($1)
				exit
			}
		}
	' "$sums_path")"

	if [ -z "$expected_hash" ]; then
		printf 'warning: %s has no entry for %s; skipping checksum verification\n' "$sums_path" "$expected_name" >&2
		return 0
	fi

	actual_hash="$(sha256_file "$file_path" || true)"
	if [ -z "$actual_hash" ]; then
		printf 'warning: neither sha256sum nor shasum found; skipping checksum verification\n' >&2
		return 0
	fi

	if [ "$actual_hash" != "$expected_hash" ]; then
		printf 'error: SHA-256 mismatch for %s (expected %s, got %s)\n' "$expected_name" "$expected_hash" "$actual_hash" >&2
		exit 1
	fi
	printf 'Verified SHA-256 for %s (%s)\n' "$expected_name" "$actual_hash"
}

download_file() {
	url="$1"
	dest="$2"
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL "$url" -o "$dest"
	elif command -v wget >/dev/null 2>&1; then
		wget -qO "$dest" "$url"
	else
		printf 'error: curl or wget is required to download release artifacts\n' >&2
		exit 1
	fi
}

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ns-install.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

SOURCE_BIN=""

if [ -n "$LOCAL_BIN" ]; then
	if [ ! -f "$LOCAL_BIN" ]; then
		printf 'error: local file not found: %s\n' "$LOCAL_BIN" >&2
		exit 1
	fi
	if [ -z "$CHECKSUM_FILE" ]; then
		ADJACENT="$(dirname "$LOCAL_BIN")/SHA256SUMS.txt"
		[ -f "$ADJACENT" ] && CHECKSUM_FILE="$ADJACENT"
	fi
	verify_checksum "$LOCAL_BIN" "$(basename "$LOCAL_BIN")" "$CHECKSUM_FILE"
	case "$LOCAL_BIN" in
		*.tar.gz|*.tgz)
			mkdir -p "$TMP_DIR/extract"
			tar -xzf "$LOCAL_BIN" -C "$TMP_DIR/extract"
			SOURCE_BIN="$(find "$TMP_DIR/extract" -type f -name ns | head -n 1)"
			[ -n "$SOURCE_BIN" ] || { printf 'error: archive does not contain ns binary\n' >&2; exit 1; }
			;;
		*)
			SOURCE_BIN="$LOCAL_BIN"
			;;
	esac
else
	OS="$(detect_os)"
	ARCH="$(detect_arch)"
	ARCHIVE="ns-${OS}-${ARCH}.tar.gz"
	if [ "$VERSION" = "latest" ]; then
		BASE_URL="https://github.com/${REPO}/releases/latest/download"
	else
		case "$VERSION" in
			v*) TAG="$VERSION" ;;
			*)  TAG="v${VERSION}" ;;
		esac
		BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"
	fi

	ARCHIVE_PATH="${TMP_DIR}/${ARCHIVE}"
	SUMS_PATH="${TMP_DIR}/SHA256SUMS.txt"
	printf 'Downloading %s/%s ...\n' "$BASE_URL" "$ARCHIVE"
	download_file "${BASE_URL}/${ARCHIVE}" "$ARCHIVE_PATH"

	if download_file "${BASE_URL}/SHA256SUMS.txt" "$SUMS_PATH" 2>/dev/null; then
		verify_checksum "$ARCHIVE_PATH" "$ARCHIVE" "$SUMS_PATH"
	else
		printf 'warning: SHA256SUMS.txt not found at %s; continuing without checksum verification\n' "$BASE_URL" >&2
	fi

	mkdir -p "$TMP_DIR/extract"
	tar -xzf "$ARCHIVE_PATH" -C "$TMP_DIR/extract"
	SOURCE_BIN="$(find "$TMP_DIR/extract" -type f -name ns | head -n 1)"
	[ -n "$SOURCE_BIN" ] || { printf 'error: downloaded archive does not contain ns binary\n' >&2; exit 1; }
fi

mkdir -p "$INSTALL_DIR"
STAGED="${INSTALL_DIR}/.ns.tmp.$$"
cp "$SOURCE_BIN" "$STAGED"
chmod 755 "$STAGED"
mv -f "$STAGED" "${INSTALL_DIR}/ns"
ln -sf "${INSTALL_DIR}/ns" "${INSTALL_DIR}/tns"
ln -sf "${INSTALL_DIR}/ns" "${INSTALL_DIR}/nativescript"

printf '\nInstalled NativeScript CLI to %s:\n' "$INSTALL_DIR"
printf '  - %s/ns\n' "$INSTALL_DIR"
printf '  - %s/tns -> ns\n' "$INSTALL_DIR"
printf '  - %s/nativescript -> ns\n' "$INSTALL_DIR"

case ":${PATH}:" in
	*":${INSTALL_DIR}:"*)
		printf '\n%s is already in your PATH.\n' "$INSTALL_DIR"
		;;
	*)
		printf '\nAdd %s to your PATH:\n' "$INSTALL_DIR"
		printf '  export PATH="%s:$PATH"\n' "$INSTALL_DIR"
		;;
esac
