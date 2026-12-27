#!/usr/bin/env sh
# Installs the native Blood NativeScript CLI (`ns`) and `tns` / `nativescript` symlinks on macOS and Linux.
set -eu

VERSION="${NS_CLI_VERSION:-latest}"
REPO="${NS_RELEASE_REPO:-NativeScript/nativescript-cli}"
INSTALL_DIR="${NS_INSTALL_DIR:-$HOME/.local/bin}"
LOCAL_BIN=""
CHECKSUM_FILE=""
EXPLICIT_CHECKSUMS=0

usage() {
	cat <<'EOF'
Usage: install.sh [options]

Options:
  --local <binary>      Install a local `ns` binary (or .tar.gz archive) instead of downloading
  --version <tag>       Release tag to download (default: latest)
  --repo <owner/repo>   GitHub repository for releases (default: NativeScript/nativescript-cli)
  --dir <path>          Install directory (default: $NS_INSTALL_DIR or $HOME/.local/bin)
  --checksums <file>    SHA256SUMS.txt file to verify --local installs against (remote downloads always verify release SHA256SUMS.txt)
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
			EXPLICIT_CHECKSUMS=1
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

validate_release_inputs() {
	if ! printf '%s\n' "$REPO" | grep -Eq '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'; then
		printf 'error: invalid repository "%s" (expected owner/repo)\n' "$REPO" >&2
		exit 1
	fi
	case "$REPO" in
		./*|*/.|../*|*/..)
			printf 'error: invalid repository "%s"\n' "$REPO" >&2
			exit 1
			;;
	esac
	if ! printf '%s\n' "$VERSION" | grep -Eq '^(latest|v?[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?)$'; then
		printf 'error: invalid version "%s"\n' "$VERSION" >&2
		exit 1
	fi
}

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
		printf 'error: neither sha256sum nor shasum is installed; cannot verify SHA-256 checksum\n' >&2
		return 1
	fi
}

verify_checksum() {
	file_path="$1"
	expected_name="$2"
	sums_path="$3"

	if [ -z "$sums_path" ] || [ ! -f "$sums_path" ]; then
		printf 'error: required SHA-256 checksum file not found: %s\n' "${sums_path:-<none>}" >&2
		exit 1
	fi

	expected_hash="$(awk -v name="$expected_name" '
		{ sub(/\r$/, "") }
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
		printf 'error: %s has no SHA-256 entry for %s\n' "$sums_path" "$expected_name" >&2
		exit 1
	fi

	if ! printf '%s\n' "$expected_hash" | grep -Eq '^[0-9a-f]{64}$'; then
		printf 'error: malformed SHA-256 entry for %s in %s\n' "$expected_name" "$sums_path" >&2
		exit 1
	fi

	actual_hash="$(sha256_file "$file_path")" || exit 1
	if [ -z "$actual_hash" ]; then
		printf 'error: failed to compute SHA-256 for %s\n' "$file_path" >&2
		exit 1
	fi

	if [ "$actual_hash" != "$expected_hash" ]; then
		printf 'error: SHA-256 mismatch for %s (expected %s, got %s)\n' "$expected_name" "$expected_hash" "$actual_hash" >&2
		exit 1
	fi
	printf 'Verified SHA-256 for %s (%s)\n' "$expected_name" "$actual_hash"
}

check_wget_https_support() {
	if wget --help 2>&1 | grep -q -- '--https-only' && wget --help 2>&1 | grep -q -- '--secure-protocol'; then
		return 0
	fi
	printf 'error: installed wget lacks --https-only/--secure-protocol support (e.g. BusyBox wget); install curl or GNU wget\n' >&2
	return 1
}

download_file() {
	url="$1"
	dest="$2"
	case "$url" in
		https://*) ;;
		*)
			printf 'error: refusing non-HTTPS download URL: %s\n' "$url" >&2
			exit 1
			;;
	esac
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 --max-redirs 5 "$url" -o "$dest"
	elif command -v wget >/dev/null 2>&1; then
		check_wget_https_support || exit 1
		wget --https-only --secure-protocol=TLSv1_2 --max-redirect=5 -qO "$dest" "$url"
	else
		printf 'error: curl or GNU wget is required to download release artifacts\n' >&2
		exit 1
	fi
}

resolve_latest_tag() {
	latest_url="https://github.com/${REPO}/releases/latest"
	effective_url=""
	if command -v curl >/dev/null 2>&1; then
		effective_url="$(curl -fsSLI --proto '=https' --proto-redir '=https' --tlsv1.2 --max-redirs 5 -o /dev/null -w '%{url_effective}' "$latest_url")"
	elif command -v wget >/dev/null 2>&1; then
		check_wget_https_support || exit 1
		effective_url="$(wget --https-only --secure-protocol=TLSv1_2 --max-redirect=5 --spider --server-response "$latest_url" 2>&1 | awk '
			{ sub(/\r$/, "") }
			/^[[:space:]]*[Ll]ocation:[[:space:]]*/ { loc = $2 }
			END { print loc }
		')"
	else
		printf 'error: curl or GNU wget is required to resolve the latest release tag\n' >&2
		exit 1
	fi

	case "$effective_url" in
		https://*) ;;
		*)
			printf 'error: refusing non-HTTPS resolved release URL: %s\n' "${effective_url:-<empty>}" >&2
			exit 1
			;;
	esac

	tag="$(printf '%s\n' "$effective_url" | awk '
		{
			sub(/[?#].*$/, "")
			sub(/\/+$/, "")
			if (match($0, /\/releases\/tag\/[^\/]+$/)) {
				t = substr($0, RSTART + 14, RLENGTH - 14)
				print t
			}
		}
	')"

	if [ -z "$tag" ] || ! printf '%s\n' "$tag" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+([-.][A-Za-z0-9.]+)?$'; then
		printf 'error: failed to resolve a valid release tag from %s (got "%s")\n' "$effective_url" "${tag:-<empty>}" >&2
		exit 1
	fi
	printf '%s\n' "$tag"
}

TMP_BASE="${TMPDIR:-/tmp}"
TMP_DIR="$(mktemp -d "${TMP_BASE%/}/ns-install.XXXXXX")"
STAGED=""
trap 'rm -rf "$TMP_DIR"; [ -n "${STAGED:-}" ] && rm -f "$STAGED"' EXIT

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
	if [ "$EXPLICIT_CHECKSUMS" -eq 1 ] || [ -n "$CHECKSUM_FILE" ]; then
		verify_checksum "$LOCAL_BIN" "$(basename "$LOCAL_BIN")" "$CHECKSUM_FILE"
	fi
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
	validate_release_inputs
	OS="$(detect_os)"
	ARCH="$(detect_arch)"
	if [ "$OS" = "macos" ] && [ "$ARCH" = "x86_64" ]; then
		printf 'error: prebuilt macOS x86_64 (Intel) binaries are not published; supported targets are macos-arm64, linux-x86_64, linux-arm64, and windows-x86_64\n' >&2
		exit 1
	fi
	ARCHIVE="ns-${OS}-${ARCH}.tar.gz"
	if [ "$VERSION" = "latest" ]; then
		TAG="$(resolve_latest_tag)"
		printf 'Resolved latest release tag: %s\n' "$TAG"
	else
		case "$VERSION" in
			v*) TAG="$VERSION" ;;
			*)  TAG="v${VERSION}" ;;
		esac
	fi
	BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"

	ARCHIVE_PATH="${TMP_DIR}/${ARCHIVE}"
	SUMS_PATH="${TMP_DIR}/SHA256SUMS.txt"
	printf 'Downloading %s/%s ...\n' "$BASE_URL" "$ARCHIVE"
	download_file "${BASE_URL}/${ARCHIVE}" "$ARCHIVE_PATH"

	printf 'Downloading %s/SHA256SUMS.txt ...\n' "$BASE_URL"
	if ! download_file "${BASE_URL}/SHA256SUMS.txt" "$SUMS_PATH"; then
		printf 'error: failed to download required SHA256SUMS.txt from %s\n' "$BASE_URL" >&2
		exit 1
	fi
	verify_checksum "$ARCHIVE_PATH" "$ARCHIVE" "$SUMS_PATH"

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
STAGED=""
ln -sf "ns" "${INSTALL_DIR}/tns"
ln -sf "ns" "${INSTALL_DIR}/nativescript"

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
