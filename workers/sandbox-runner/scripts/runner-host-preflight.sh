#!/usr/bin/env bash
set -Eeuo pipefail

failures=0
pass() { printf '[PASS] %s\n' "$*"; }
fail() { printf '[FAIL] %s\n' "$*" >&2; failures=$((failures + 1)); }

[[ "$EUID" -eq 0 ]] && pass "running as root" || fail "must run as root"

kernel="$(uname -r | cut -d- -f1)"
if [[ "$(printf '%s\n' 5.6 "$kernel" | sort -V | head -n1)" == "5.6" ]]; then
  pass "kernel $kernel meets gVisor minimum"
else
  fail "kernel $kernel is older than 5.6"
fi

if [[ -r /sys/fs/cgroup/cgroup.controllers ]]; then
  controllers="$(cat /sys/fs/cgroup/cgroup.controllers)"
  missing=""
  for controller in cpu memory pids; do
    [[ " $controllers " == *" $controller "* ]] || missing="$missing $controller"
  done
  [[ -z "$missing" ]] && pass "cgroup v2 cpu, memory and pids controllers available" || fail "missing cgroup v2 controllers:$missing"
else
  fail "cgroup v2 is not mounted"
fi

if command -v runsc >/dev/null 2>&1; then
  runsc --version
  if runsc --help 2>&1 | grep -F -- '--network' >/dev/null; then
    pass "gVisor runsc installed with explicit network mode support"
  else
    fail "runsc does not expose the required network mode flag"
  fi
else
  fail "gVisor runsc is not installed"
fi

if command -v aa-status >/dev/null 2>&1 && aa-status --enabled >/dev/null 2>&1; then
  if aa-status --enforced 2>/dev/null | grep -Fq 'agenthub-runner'; then
    pass "AgentHub runner AppArmor profile is loaded in enforce mode"
  else
    fail "AgentHub runner AppArmor profile is not loaded in enforce mode"
  fi
else
  fail "AppArmor is unavailable or disabled"
fi

binary=/opt/agenthub-runner/bin/agenthub-runner
[[ -x "$binary" ]] && pass "runner daemon binary installed" || fail "runner daemon binary missing or not executable"

unit=/etc/systemd/system/agenthub-runner.service
if [[ -r "$unit" ]]; then
  pass "systemd unit installed"
  grep -q '^AppArmorProfile=agenthub-runner

env_file=/etc/agenthub-runner/runner.env
if [[ -f "$env_file" ]]; then
  owner="$(stat -c '%U' "$env_file")"
  mode="$(stat -c '%a' "$env_file")"
  [[ "$owner" == "root" && "$mode" == "600" ]] && pass "runner environment file is root-owned mode 0600" || fail "runner environment file must be root-owned mode 0600"
  for key in RUNNER_BEARER_TOKEN RUNNER_ATTESTATION_KEY RUNNER_IMAGE_DIGEST RUNNER_ROOTFS RUNNER_ROOTFS_TREE_SHA256 RUNNER_ARTIFACT_HOSTS; do
    grep -q "^${key}=" "$env_file" && pass "required setting $key present" || fail "required setting $key missing"
  done
else
  fail "runner environment file missing"
fi

state_dir=/var/lib/agenthub-runner
if [[ -d "$state_dir" ]]; then
  owner="$(stat -c '%U' "$state_dir")"
  mode="$(stat -c '%a' "$state_dir")"
  [[ "$owner" == "root" && "$mode" == "700" ]] && pass "runner state directory is root-owned mode 0700" || fail "runner state directory must be root-owned mode 0700"
else
  fail "runner state directory missing"
fi

if (( failures > 0 )); then
  printf '\nHost preflight failed: %d check(s). Do not enable runner dispatch.\n' "$failures" >&2
  exit 1
fi

printf '\nHost preflight passed. This is not a substitute for live isolation or adversarial testing.\n'
 "$unit" && pass "systemd service requires the AgentHub AppArmor profile" || fail "systemd unit does not require AppArmorProfile=agenthub-runner"
else
  fail "systemd unit missing"
fi

env_file=/etc/agenthub-runner/runner.env
if [[ -f "$env_file" ]]; then
  owner="$(stat -c '%U' "$env_file")"
  mode="$(stat -c '%a' "$env_file")"
  [[ "$owner" == "root" && "$mode" == "600" ]] && pass "runner environment file is root-owned mode 0600" || fail "runner environment file must be root-owned mode 0600"
  for key in RUNNER_BEARER_TOKEN RUNNER_ATTESTATION_KEY RUNNER_IMAGE_DIGEST RUNNER_ROOTFS RUNNER_ROOTFS_TREE_SHA256 RUNNER_ARTIFACT_HOSTS; do
    grep -q "^${key}=" "$env_file" && pass "required setting $key present" || fail "required setting $key missing"
  done
else
  fail "runner environment file missing"
fi

state_dir=/var/lib/agenthub-runner
if [[ -d "$state_dir" ]]; then
  owner="$(stat -c '%U' "$state_dir")"
  mode="$(stat -c '%a' "$state_dir")"
  [[ "$owner" == "root" && "$mode" == "700" ]] && pass "runner state directory is root-owned mode 0700" || fail "runner state directory must be root-owned mode 0700"
else
  fail "runner state directory missing"
fi

if (( failures > 0 )); then
  printf '\nHost preflight failed: %d check(s). Do not enable runner dispatch.\n' "$failures" >&2
  exit 1
fi

printf '\nHost preflight passed. This is not a substitute for live isolation or adversarial testing.\n'
