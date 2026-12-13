#!/usr/bin/env bash
set -Eeuo pipefail

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[[ "$EUID" -eq 0 ]] || fail "run as root"
[[ -n "${GVISOR_PACKAGE_VERSION:-}" ]] || fail "set GVISOR_PACKAGE_VERSION to an exact version from apt-cache madison runsc"

. /etc/os-release
[[ "${ID:-}" == "ubuntu" && "${VERSION_ID:-}" == "24.04" ]] || fail "only Ubuntu 24.04 is approved by this bootstrap"
[[ "$(dpkg --print-architecture)" == "amd64" ]] || fail "the approved runner host architecture is amd64"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends apt-transport-https ca-certificates curl gnupg

install -d -m 0755 /usr/share/keyrings
curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor --yes -o /usr/share/keyrings/gvisor-archive-keyring.gpg
chmod 0644 /usr/share/keyrings/gvisor-archive-keyring.gpg
printf '%s\n' 'deb [arch=amd64 signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main' > /etc/apt/sources.list.d/gvisor.list

apt-get update
if ! apt-cache madison runsc | awk '{print $3}' | grep -Fxq "$GVISOR_PACKAGE_VERSION"; then
  apt-cache madison runsc >&2 || true
  fail "requested runsc package version is not available from the configured signed repository"
fi

apt-get install -y --no-install-recommends "runsc=$GVISOR_PACKAGE_VERSION"
apt-mark hold runsc >/dev/null

command -v runsc >/dev/null || fail "runsc was not installed"
runsc --version
runsc --help 2>&1 | grep -F -- '--network' >/dev/null || fail "installed runsc does not advertise the required network flag"

printf '\nInstalled and held runsc package version: %s\n' "$GVISOR_PACKAGE_VERSION"
printf 'Next: record the binary version and complete host image in the runner deployment evidence.\n'
printf 'This script does not install or enable the runner daemon.\n'
