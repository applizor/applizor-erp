#!/usr/bin/env bash
# Staged-file secret scan (pre-commit hook + manual use).
#
# Usage:
#   bash scripts/check-secrets.sh              # git staged files scan karo
#   bash scripts/check-secrets.sh FILE...      # specific files scan karo (testing)
#
# Exit 1 agar kuch mila, warna 0. Sirf file:line report hota hai, secret value nahi print hoti.
set -u

if [ "$#" -gt 0 ]; then
  files=("$@")
else
  root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "check-secrets: git repo nahi mila, skip"; exit 0; }
  cd "$root" || exit 0
  files=()
  while IFS= read -r f; do
    files+=("$f")
  done < <(git diff --cached --name-only --diff-filter=ACM)
fi

if [ "${#files[@]}" -eq 0 ]; then
  echo "check-secrets: koi file scan karne ko nahi"
  exit 0
fi

fail=0

report() { # label file line
  printf '  [%s] %s:%s\n' "$1" "$2" "$3"
  fail=1
}

check_pattern() { # label pattern file
  local label=$1 pattern=$2 file=$3 line
  while IFS=: read -r line _; do
    report "$label" "$file" "$line"
  done < <(grep -nEI -- "$pattern" "$file" 2>/dev/null || true)
}

for f in "${files[@]}"; do
  [ -f "$f" ] || continue
  grep -Iq . "$f" 2>/dev/null || continue # binary/empty files skip
  base=$(basename "$f")

  # High-confidence provider/private-key shapes (har file par).
  check_pattern "private-key" '-----BEGIN [A-Z ]*PRIVATE KEY' "$f"
  check_pattern "aws-key" 'AKIA[0-9A-Z]{16}' "$f"
  check_pattern "github-token" 'gh[pousr]_[A-Za-z0-9]{36,}' "$f"
  check_pattern "slack-token" 'xox[baprs]-[0-9A-Za-z-]{10,}' "$f"
  check_pattern "google-api-key" 'AIza[0-9A-Za-z_-]{35}' "$f"
  check_pattern "openai-key" 'sk-[A-Za-z0-9_-]{20,}' "$f"

  # Generic key=value assignments (lockfiles me noise bahut hai, unhe chhod do).
  case "$base" in
    package-lock.json | yarn.lock | pnpm-lock.yaml) ;;
    *)
      check_pattern "generic-secret" "(api[_-]?key|secret|token|password|passwd|client[_-]?secret|access[_-]?key)[[:space:]]*[:=][[:space:]]*[\"'][A-Za-z0-9_./+=-]{16,}" "$f"
      ;;
  esac

  # .env style files: koi bhi real value pakdo (examples/templates exempt).
  case "$base" in
    .env.example | .env.sample | .env.template | *.example) ;;
    .env | .env.* | *.env)
      while IFS=: read -r line _; do
        report "env-value" "$f" "$line"
      done < <(grep -nE '^[A-Za-z_][A-Za-z0-9_]*=.+' "$f" 2>/dev/null |
        grep -vEi "=(\"\"|''|changeme|your[_-]|placeholder|<[^>]*>|x{3,}|example|dummy)" || true)
      ;;
  esac
done

if [ "$fail" -ne 0 ]; then
  printf '\ncheck-secrets: FAIL — upar wali files me possible secret mila.\n'
  printf 'Value hatao (ya rotate karo), phir dobara commit karo. Bypass (--no-verify) discouraged hai.\n'
  exit 1
fi

echo "check-secrets: OK (${#files[@]} file(s) scanned)"
