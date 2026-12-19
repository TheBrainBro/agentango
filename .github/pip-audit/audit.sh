#!/usr/bin/env bash
# pip-audit with the given arguments, skipping the advisories of ignore.txt. Every one of them needs
# its reason, or the audit fails.
set -euo pipefail

arguments=()
while IFS= read -r line; do
  [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
  if [[ ! "$line" =~ ^([^[:space:]#]+)[[:space:]]+#[[:space:]]*[^[:space:]] ]]; then
    echo "::error file=.github/pip-audit/ignore.txt::Give the reason after # in: $line"
    exit 1
  fi
  arguments+=(--ignore-vuln "${BASH_REMATCH[1]}")
done < "$(dirname "$0")/ignore.txt"

exec pip-audit --strict --progress-spinner off ${arguments[@]+"${arguments[@]}"} "$@"
