#!/usr/bin/env bash
# Signed + notarized macOS release build — controlled Apple Silicon release machine only. The
# Developer ID certificate and private key live in the dedicated hara-ci-signing keychain; ordinary
# Hara startup never accesses it. CI mac builds stay unsigned until protected promotion replaces them.
#
# Chain: verify and rebuild the sidecar from the clean, exactly tagged CLI source → tauri build with
#   • APPLE_SIGNING_IDENTITY  — Developer ID signing (config stays identity-free so CI doesn't break)
#   • APPLE_API_*             — notarytool submits + staples the .app automatically
#   • TAURI_SIGNING_PRIVATE_KEY(+empty password) — updater .sig artifacts
# → then notarize + staple the DMG CONTAINER itself (tauri only notarizes the app inside).
set -euo pipefail
cd "$(dirname "$0")/.."

# Direct controlled signer invocations are formal even outside Actions.
export HARA_FORMAL_PREVIEW_CLOSED=1

# shellcheck source=scripts/release-shell-safety.sh
source scripts/release-shell-safety.sh

CODESIGN_KEYCHAIN="${HARA_CODESIGN_KEYCHAIN:-$HOME/Library/Keychains/hara-ci-signing.keychain-db}"
CODESIGN_PASSWORD_FILE="${HARA_CODESIGN_KEYCHAIN_PASSWORD_FILE:-$HOME/.tauri/hara-codesign-keychain.password}"
CODESIGN_KEYCHAIN_UNLOCKED=0
CODESIGN_PROBE_DIR=""
SIGNED_BUILD_COMPLETED=0
TAURI_BUILD_LOG=""
PREVIEW_BUILD_DIR=""
PREVIEW_CONTEXT_SHA=""
clear_signing_environment() {
  unset APPLE_SIGNING_IDENTITY APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH
  unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
  unset HARA_CODESIGN_KEYCHAIN_PASSWORD
  if [ -n "$TAURI_BUILD_LOG" ]; then
    rm -f "$TAURI_BUILD_LOG"
    TAURI_BUILD_LOG=""
  fi
  if [ -n "$CODESIGN_PROBE_DIR" ]; then
    rm -rf "$CODESIGN_PROBE_DIR"
    CODESIGN_PROBE_DIR=""
  fi
  if [ "$CODESIGN_KEYCHAIN_UNLOCKED" = "1" ]; then
    security lock-keychain "$CODESIGN_KEYCHAIN" >/dev/null 2>&1 || true
    CODESIGN_KEYCHAIN_UNLOCKED=0
  fi
}
trap 'hara_exit_with_cleanup "${SIGNED_BUILD_COMPLETED:-0}" clear_signing_environment' EXIT

# Fail before touching signing material when a login shell resolves an old Node, an unpinned Bun,
# or the Intel Rust toolchain on an Apple Silicon release machine.
# shellcheck source=scripts/check-build-toolchain.sh
source scripts/check-build-toolchain.sh
hara_check_build_toolchain
npm run check:release

DESKTOP_VERSION="$(node -p 'require("./package.json").version')"
DESKTOP_TAG="v$DESKTOP_VERSION"
[ -z "$(git status --porcelain)" ] || {
  echo "error: signed release builds require a clean hara-desktop worktree" >&2
  git status --short >&2
  exit 1
}
DESKTOP_TAG_COMMIT="$(git rev-parse -q --verify "refs/tags/$DESKTOP_TAG^{commit}" 2>/dev/null || true)"
[ -n "$DESKTOP_TAG_COMMIT" ] || {
  echo "error: signed release builds require the local desktop tag $DESKTOP_TAG" >&2
  exit 1
}
DESKTOP_COMMIT="$(git rev-parse HEAD)"
[ "$DESKTOP_COMMIT" = "$DESKTOP_TAG_COMMIT" ] || {
  echo "error: hara-desktop HEAD ($DESKTOP_COMMIT) does not match $DESKTOP_TAG ($DESKTOP_TAG_COMMIT)" >&2
  exit 1
}
REMOTE_DESKTOP_COMMIT="$(node scripts/resolve-remote-tag.mjs . origin "$DESKTOP_TAG")" || {
  echo "error: could not read remote desktop tag $DESKTOP_TAG" >&2
  exit 1
}
[ "$REMOTE_DESKTOP_COMMIT" = "$DESKTOP_COMMIT" ] || {
  echo "error: local desktop $DESKTOP_TAG ($DESKTOP_COMMIT) does not match origin ($REMOTE_DESKTOP_COMMIT)" >&2
  exit 1
}

HOST_TARGET="$(rustc -vV | awk '/^host:/{print $2}')"
if [ "$HOST_TARGET" != "aarch64-apple-darwin" ]; then
  echo "error: this controlled signing flow requires the stable arm64 Rust toolchain; detected $HOST_TARGET" >&2
  echo "       Select it with: rustup default stable-aarch64-apple-darwin" >&2
  exit 1
fi

TARGET="${HARA_MAC_TARGET:-aarch64-apple-darwin}"
unset TAURI_TARGET
case "$TARGET" in
  aarch64-apple-darwin)
    RELEASE_BASE="src-tauri/target/release"
    DMG_ARCH="aarch64"
    MACHO_ARCH="arm64"
    ;;
  x86_64-apple-darwin)
    node scripts/foreign-mac-validation.mjs --preflight "$TARGET"
    RELEASE_BASE="src-tauri/target/$TARGET/release"
    DMG_ARCH="x64"
    MACHO_ARCH="x86_64"
    export TAURI_TARGET="$TARGET"
    ;;
  *)
    echo "error: unsupported HARA_MAC_TARGET: $TARGET" >&2
    echo "       Allowed: aarch64-apple-darwin or x86_64-apple-darwin" >&2
    exit 1
    ;;
esac
PROVENANCE_RUN="${GITHUB_RUN_ID:-local}"
PROVENANCE_DIR="${HARA_RELEASE_PROVENANCE_DIR:-${RUNNER_TEMP:-$PWD/src-tauri/target}/hara-release-provenance/$PROVENANCE_RUN/$DESKTOP_TAG}"
# A failed architecture build must never leave a marker that lets promotion consume stale output
# from an earlier attempt on the persistent signing runner.
rm -f "$PROVENANCE_DIR/hara-release-provenance-$TARGET.json"

command -v rustup >/dev/null 2>&1 || {
  echo "error: rustup is required to verify the installed release target" >&2
  exit 1
}
INSTALLED_RUST_TARGETS="$(rustup target list --installed)"
grep -Fxq "$TARGET" <<<"$INSTALLED_RUST_TARGETS" || {
  echo "error: Rust target $TARGET is not installed" >&2
  echo "       Install it with: rustup target add $TARGET" >&2
  exit 1
}

if [ -n "${SKIP_SIDECAR:-}" ]; then
  echo "error: SKIP_SIDECAR is not allowed for a signed release build" >&2
  echo "       The sidecar must be rebuilt from the clean hara-cli tag matching SIDECAR_VERSION." >&2
  exit 1
fi

# Source/tag/toolchain guards above remain mandatory. Refuse an unavailable updater input before
# unlocking any codesign credential, without triggering login-Keychain authorization.
node scripts/with-updater-file.mjs --check

IDENTITY="Developer ID Application: Wuxi Nanhara Technologies Co., Ltd. (4GMBSXJ67T)"
P8="$HOME/.tauri/asc-key-LPV3VLR842.p8"
KEY_ID="LPV3VLR842"
ISSUER="69a6de87-a919-47e3-e053-5b8c7c11a4d1"

[ -f "$P8" ] || { echo "missing notary key $P8"; exit 1; }
[ -f "$CODESIGN_KEYCHAIN" ] || {
  echo "dedicated codesigning keychain is missing: $CODESIGN_KEYCHAIN" >&2
  exit 1
}
[ -f "$CODESIGN_PASSWORD_FILE" ] || {
  echo "local codesigning keychain password is missing: $CODESIGN_PASSWORD_FILE" >&2
  exit 1
}
[ "$(stat -f '%Lp' "$CODESIGN_PASSWORD_FILE")" = "600" ] || {
  echo "local codesigning keychain password must have mode 600: $CODESIGN_PASSWORD_FILE" >&2
  exit 1
}
CODESIGN_PASSWORD="$(tr -d '\r\n' < "$CODESIGN_PASSWORD_FILE")"
[ -n "$CODESIGN_PASSWORD" ] || {
  echo "local codesigning keychain password is empty: $CODESIGN_PASSWORD_FILE" >&2
  exit 1
}
security unlock-keychain -p "$CODESIGN_PASSWORD" "$CODESIGN_KEYCHAIN"
unset CODESIGN_PASSWORD HARA_CODESIGN_KEYCHAIN_PASSWORD
CODESIGN_KEYCHAIN_UNLOCKED=1
# No search-list/default/ACL/partition/settings writes. Tauri's codesign subprocess receives
# an explicit --keychain via the narrowly scoped PATH shim below, even when absent from the list.
if ! IDENTITIES="$(security find-identity -v -p codesigning "$CODESIGN_KEYCHAIN" 2>&1)"; then
  echo "unable to inspect codesigning identities" >&2
  echo "$IDENTITIES" >&2
  exit 1
fi
case "$IDENTITIES" in
  *"$IDENTITY"*) ;;
  *) echo "Developer ID cert not in keychain: $IDENTITY" >&2; exit 1 ;;
esac
# Enumeration alone does not prove that a non-interactive Actions worker may use the private key.
# Sign an ephemeral executable before spending time on either build; dry-run against a sealed system
# binary can itself fail inside Apple's signing subsystem and is therefore not a reliable probe.
CODESIGN_PROBE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/hara-codesign-probe.XXXXXX")"
CODESIGN_PROBE_LOG="$CODESIGN_PROBE_DIR/codesign.log"
CODESIGN_PROBE_ATTEMPT=1
CODESIGN_PROBE_MAX_ATTEMPTS=3
while :; do
  cp /usr/bin/true "$CODESIGN_PROBE_DIR/probe"
  : > "$CODESIGN_PROBE_LOG"
  if codesign --force --options runtime --timestamp --keychain "$CODESIGN_KEYCHAIN" \
      --sign "$IDENTITY" "$CODESIGN_PROBE_DIR/probe" >"$CODESIGN_PROBE_LOG" 2>&1 && \
    codesign --verify --strict "$CODESIGN_PROBE_DIR/probe" >>"$CODESIGN_PROBE_LOG" 2>&1; then
    break
  fi
  if [ "$CODESIGN_PROBE_ATTEMPT" -ge "$CODESIGN_PROBE_MAX_ATTEMPTS" ] || \
    ! node scripts/codesign-timestamp-retry.mjs "$CODESIGN_PROBE_LOG"; then
    cat "$CODESIGN_PROBE_LOG" >&2
    exit 1
  fi
  echo "warning: Apple timestamp probe failed transiently ($CODESIGN_PROBE_ATTEMPT/$CODESIGN_PROBE_MAX_ATTEMPTS); retrying after a bounded delay" >&2
  sleep $((CODESIGN_PROBE_ATTEMPT * 5))
  CODESIGN_PROBE_ATTEMPT=$((CODESIGN_PROBE_ATTEMPT + 1))
done
rm -rf "$CODESIGN_PROBE_DIR"
CODESIGN_PROBE_DIR=""

EXPECTED_SIDECAR_VERSION="$(tr -d '[:space:]' < src-tauri/binaries/SIDECAR_VERSION)"
HARA_RELEASE_BUILD=1 HARA_SIDECAR_TARGET="$TARGET" ./scripts/refresh-sidecar.sh
CLI_COMMIT="$(git -C ../hara-cli rev-parse "refs/tags/v$EXPECTED_SIDECAR_VERSION^{commit}")"

# Bun standalone binaries carry an ad-hoc signature (linker-generated, or repaired by
# refresh-sidecar when Bun leaves that signature stale). Strip it only after refresh-sidecar has
# executed every boundary smoke, then let Tauri apply the sole Developer ID signature to the copied
# binary inside Hara.app. Developer-ID pre-signing here would make Tauri replace that signature a
# second time and can lose the trusted timestamp.
SIDECAR="src-tauri/binaries/hara-$TARGET"
[ -f "$SIDECAR" ] || { echo "missing sidecar $SIDECAR"; exit 1; }
HERDR_RUNTIME="src-tauri/binaries/herdr-$TARGET"
[ -f "$HERDR_RUNTIME" ] || { echo "missing Herdr runtime $HERDR_RUNTIME"; exit 1; }
node scripts/check-runtime-distribution.mjs

# refresh-sidecar already executed the native compiler output, or statically inspected Intel output
# after the native Intel matrix gate passed, while its verified ad-hoc source signature remained.
# Apple Silicon refuses to execute an entirely unsigned arm64 Mach-O, so never run the source
# sidecar in the gap between signature removal and Tauri packaging.
echo "▸ removing Bun ad-hoc signature before Tauri's single nested-binary signing pass"
codesign --remove-signature "$SIDECAR"
if codesign --verify "$SIDECAR" >/dev/null 2>&1; then
  echo "error: Bun signature removal left the source sidecar signed" >&2
  exit 1
fi
if codesign -d "$HERDR_RUNTIME" >/dev/null 2>&1; then
  codesign --remove-signature "$HERDR_RUNTIME"
fi
if codesign --verify "$HERDR_RUNTIME" >/dev/null 2>&1; then
  echo "error: Herdr signature removal left the source runtime signed" >&2
  exit 1
fi

# Tauri's updater configuration is generated by the Rust build script. The protected signing
# runner is persistent, so a clean source checkout alone cannot prove that target-specific build
# output is fresh. Invalidate this package's generated output for the architecture being signed
# while retaining dependency caches.
echo "▸ invalidating architecture-specific desktop configuration cache"
if [ "$TARGET" = "x86_64-apple-darwin" ]; then
  cargo clean --manifest-path src-tauri/Cargo.toml --package hara-desktop --target "$TARGET"
else
  cargo clean --manifest-path src-tauri/Cargo.toml --package hara-desktop
fi

clean_tauri_bundle_attempt() {
  local v
  # Failed Tauri builds can leave either /Volumes/Hara* or a random /Volumes/dmg.* mounted.
  for v in /Volumes/Hara* /Volumes/dmg.*; do
    [ -d "$v" ] || continue
    # Only detach random dmg.* volumes that are clearly prior Hara bundles.
    case "$v" in
      /Volumes/Hara*) ;;
      /Volumes/dmg.*) [ -d "$v/Hara.app" ] || continue ;;
    esac
    hdiutil detach "$v" -force >/dev/null 2>&1 || {
      echo "error: could not detach stale Hara build volume: $v" >&2
      return 1
    }
  done
  # Never reuse an app, updater archive, DMG, or signature from a failed signing attempt. Cargo's
  # compiled target cache remains available, so a bounded retry does not need to rebuild every crate.
  rm -rf "$RELEASE_BASE/bundle"
}

# Closed, explicitly selected G3 candidate only. Normal release remains byte-for-byte
# on its existing path. The build-id and unsigned digests are frozen before Tauri.
case "${HARA_PREVIEW_DISTRIBUTION_BUILD:-0}" in
  0) ;;
  1)
    mkdir -p "$PROVENANCE_DIR"
    PREVIEW_BUILD_DIR="$(mktemp -d "$PROVENANCE_DIR/preview-g3-$TARGET.XXXXXX")"
    chmod 700 "$PREVIEW_BUILD_DIR"
    PREVIEW_CONTEXT_SHA="$(node scripts/preview-distribution-build.mjs prepare "$PREVIEW_BUILD_DIR" "$TARGET" "$DESKTOP_COMMIT" "$CLI_COMMIT" "$RELEASE_BASE")"
    ;;
  *) echo "error: invalid preview distribution selection" >&2; exit 1 ;;
esac
export APPLE_SIGNING_IDENTITY="$IDENTITY"
export APPLE_API_KEY="$KEY_ID" APPLE_API_ISSUER="$ISSUER" APPLE_API_KEY_PATH="$P8"
run_tauri_bundle_attempt() {
  if [ -n "$PREVIEW_BUILD_DIR" ]; then
    if [ "$TARGET" = "x86_64-apple-darwin" ]; then
      PATH="$PWD/scripts/codesign-bin:$PATH" HARA_CODESIGN_KEYCHAIN="$CODESIGN_KEYCHAIN" \
        node scripts/preview-distribution-build.mjs run "$PREVIEW_BUILD_DIR" "$PREVIEW_CONTEXT_SHA" -- \
        node scripts/with-updater-file.mjs node scripts/macos-dmg-detach.mjs run npm run tauri build -- --target "$TARGET"
    else
      PATH="$PWD/scripts/codesign-bin:$PATH" HARA_CODESIGN_KEYCHAIN="$CODESIGN_KEYCHAIN" \
        node scripts/preview-distribution-build.mjs run "$PREVIEW_BUILD_DIR" "$PREVIEW_CONTEXT_SHA" -- \
        node scripts/with-updater-file.mjs node scripts/macos-dmg-detach.mjs run npm run tauri build --
    fi
    return
  fi
  if [ "$TARGET" = "x86_64-apple-darwin" ]; then
    PATH="$PWD/scripts/codesign-bin:$PATH" HARA_CODESIGN_KEYCHAIN="$CODESIGN_KEYCHAIN" \
      node scripts/with-updater-file.mjs node scripts/macos-dmg-detach.mjs run npm run tauri build -- --target "$TARGET"
  else
    PATH="$PWD/scripts/codesign-bin:$PATH" HARA_CODESIGN_KEYCHAIN="$CODESIGN_KEYCHAIN" \
      node scripts/with-updater-file.mjs node scripts/macos-dmg-detach.mjs run npm run tauri build
  fi
}

TAURI_BUILD_ATTEMPTS=3
if [ -n "$PREVIEW_BUILD_DIR" ]; then TAURI_BUILD_ATTEMPTS=1; fi
attempt=1
while [ "$attempt" -le "$TAURI_BUILD_ATTEMPTS" ]; do
  clean_tauri_bundle_attempt
  TAURI_BUILD_LOG="$(mktemp "${TMPDIR:-/tmp}/hara-tauri-signed-build.XXXXXX")"
  chmod 600 "$TAURI_BUILD_LOG"
  if run_tauri_bundle_attempt >"$TAURI_BUILD_LOG" 2>&1; then
    cat "$TAURI_BUILD_LOG"
    rm -f "$TAURI_BUILD_LOG"
    TAURI_BUILD_LOG=""
    break
  else
    build_status=$?
  fi
  cat "$TAURI_BUILD_LOG" >&2
  if [ -n "$PREVIEW_BUILD_DIR" ]; then
    echo "error: closed preview signing attempt HOLD; no retry" >&2
    exit "$build_status"
  fi
  if ! node scripts/codesign-timestamp-retry.mjs "$TAURI_BUILD_LOG"; then
    rm -f "$TAURI_BUILD_LOG"
    TAURI_BUILD_LOG=""
    exit "$build_status"
  fi
  rm -f "$TAURI_BUILD_LOG"
  TAURI_BUILD_LOG=""
  if [ "$attempt" -eq "$TAURI_BUILD_ATTEMPTS" ]; then
    echo "error: Apple signing/notarization service remained unavailable after $attempt attempts" >&2
    exit "$build_status"
  fi
  echo "warning: Apple signing/notarization service had a transient transport failure ($attempt/$TAURI_BUILD_ATTEMPTS); rebuilding the clean bundle" >&2
  /bin/sleep "$((attempt * 10))"
  attempt=$((attempt + 1))
done
clear_signing_environment

echo "▸ validating packaged application and bundled sidecar"
HARA_REQUIRE_MAC_SIGNATURES=1 node scripts/package-smoke.mjs
APP="$RELEASE_BASE/bundle/macos/Hara.app"
APP_SHELL="$APP/Contents/MacOS/hara-desktop"
PACKAGED_SIDECAR="$APP/Contents/MacOS/hara"
PACKAGED_HERDR="$APP/Contents/MacOS/herdr"
APP_ARCHS="$(/usr/bin/lipo -archs "$APP_SHELL")"
case " $APP_ARCHS " in
  *" $MACHO_ARCH "*) ;;
  *) echo "error: packaged app architecture mismatch: expected $MACHO_ARCH, found ${APP_ARCHS:-unknown}" >&2; exit 1 ;;
esac
codesign --verify --deep --strict --verbose=2 "$APP"
codesign --verify --strict --verbose=2 "$PACKAGED_SIDECAR"
PACKAGED_SIDECAR_SIGNATURE="$(codesign -d --verbose=4 "$PACKAGED_SIDECAR" 2>&1)"
grep -Fq "Authority=$IDENTITY" <<<"$PACKAGED_SIDECAR_SIGNATURE" || {
  echo "error: packaged sidecar is not signed by the expected Developer ID identity" >&2
  exit 1
}
grep -Eq '^Timestamp=' <<<"$PACKAGED_SIDECAR_SIGNATURE" || {
  echo "error: packaged sidecar Developer ID signature has no trusted timestamp" >&2
  exit 1
}
codesign --verify --strict --verbose=2 "$PACKAGED_HERDR"
PACKAGED_HERDR_SIGNATURE="$(codesign -d --verbose=4 "$PACKAGED_HERDR" 2>&1)"
grep -Fq "Authority=$IDENTITY" <<<"$PACKAGED_HERDR_SIGNATURE" || {
  echo "error: packaged Herdr runtime is not signed by the expected Developer ID identity" >&2
  exit 1
}
grep -Eq '^Timestamp=' <<<"$PACKAGED_HERDR_SIGNATURE" || {
  echo "error: packaged Herdr runtime Developer ID signature has no trusted timestamp" >&2
  exit 1
}
node scripts/check-runtime-distribution.mjs "$APP"
if [ -n "$PREVIEW_BUILD_DIR" ]; then
  node scripts/preview-distribution-build.mjs verify-app "$PREVIEW_BUILD_DIR" "$PREVIEW_CONTEXT_SHA"
fi

DMG="$RELEASE_BASE/bundle/dmg/Hara_${DESKTOP_VERSION}_${DMG_ARCH}.dmg"
[ -f "$DMG" ] || { echo "expected $DMG_ARCH dmg missing: $DMG" >&2; exit 1; }
echo "▸ notarizing dmg container: $DMG"
node scripts/notarize-artifact.mjs \
  "$DMG" --key "$P8" --key-id "$KEY_ID" --issuer "$ISSUER"
/usr/bin/xcrun stapler staple "$DMG"
/usr/sbin/spctl -a -t open --context context:primary-signature -v "$DMG"
/usr/sbin/spctl -a -vv "$APP"
if [ -n "$PREVIEW_BUILD_DIR" ]; then
  node scripts/preview-distribution-build.mjs exec "$PREVIEW_BUILD_DIR" "$PREVIEW_CONTEXT_SHA" -- \
    node scripts/mac-dmg-smoke.mjs "$DMG" "$TARGET" --require-signatures
  node scripts/preview-distribution-build.mjs exec "$PREVIEW_BUILD_DIR" "$PREVIEW_CONTEXT_SHA" -- \
    node scripts/mac-updater-smoke.mjs "$RELEASE_BASE/bundle/macos/Hara.app.tar.gz" "$TARGET" --require-signatures
else
  node scripts/mac-dmg-smoke.mjs "$DMG" "$TARGET" --require-signatures
fi
[ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$DESKTOP_COMMIT" ] || {
  echo "error: hara-desktop source changed during the signed release build" >&2
  # Name the evidence before the run-scoped checkout is removed (v1.2.0 failed here silently).
  echo "HEAD $(git rev-parse HEAD 2>&1), expected $DESKTOP_COMMIT" >&2
  git status --porcelain --untracked-files=all >&2 || true
  git diff --stat >&2 || true
  exit 1
}
node scripts/release-provenance.mjs write \
  "$RELEASE_BASE/bundle" "$PROVENANCE_DIR" "$TARGET" "$DESKTOP_TAG" "$DESKTOP_COMMIT" "$CLI_COMMIT"
echo "✓ signed + notarized: $DMG"
SIGNED_BUILD_COMPLETED=1
