#!/usr/bin/env bash
# Linux amd64. Downloads public tools and an npm advisory database only.
set -euo pipefail
umask 077
root=$(git rev-parse --show-toplevel)
cd "$root"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

fetch() {
  curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --retry 3 "$1" -o "$work/$2"
  printf '%s  %s\n' "$3" "$work/$2" | sha256sum --check --status
}

secrets() {
  fetch https://github.com/gitleaks/gitleaks/releases/download/v8.24.3/gitleaks_8.24.3_linux_x64.tar.gz leaks.tgz 9991e0b2903da4c8f6122b5c3186448b927a5da4deef1fe45271c3793f4ee29c
  tar -xzf "$work/leaks.tgz" -C "$work" gitleaks
  # No reports, source lines, filenames or matched values in CI output.
  if ! "$work/gitleaks" git --log-opts="--all" --redact=100 --no-banner . >/dev/null 2>&1; then
    echo "Gitleaks history check failed. Review locally with redaction." >&2
    return 1
  fi
  mkdir "$work/snapshot"
  git checkout-index --all --prefix="$work/snapshot/"
  if ! "$work/gitleaks" dir --redact=100 --no-banner "$work/snapshot" >/dev/null 2>&1; then
    echo "Gitleaks index check failed. Review locally with redaction." >&2
    return 1
  fi
  echo 'Gitleaks 8.24.3 passed for available Git history and index'
}

dependencies() {
  fetch https://github.com/google/osv-scanner/releases/download/v2.2.2/osv-scanner_linux_amd64 osv c799274b682e0437c802d4714a136ad09b39c65547c460049ba5358d28afa576
  chmod 700 "$work/osv"
  # Isolate the database download from the checkout. Only the ecosystem is needed.
  export TMPDIR="$work"
  (
    cd "$work"
    printf '%s\n' '{"lockfileVersion":3,"packages":{"node_modules/synthetic-offline-probe":{"version":"0.0.1"}}}' >package-lock.json
    ./osv scan source --offline-vulnerabilities --download-offline-databases --lockfile package-lock.json
  )
  # The root npm lock covers both application and development dependencies.
  "$work/osv" scan source --offline --lockfile "$root/package-lock.json"
}

case "${1:-all}" in
  secrets) secrets ;;
  dependencies) dependencies ;;
  all) secrets; dependencies ;;
  *) echo "Usage: bash scripts/security.sh [secrets|dependencies|all]" >&2; exit 2 ;;
esac
