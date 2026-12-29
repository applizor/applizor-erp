#!/usr/bin/env bash
# Applizor ERP — Pre-deployment gate.
# Rule: sab working modules PASS hue bina deployment nahi. Koi step FAIL = exit 1 (blocked).
# SKIP ka matlab "run nahi hua" hai — PASS nahi. Deploy-ready final judgement TASK_TRACKER.md me hota hai
# (smoke/manual test cases bhi PASS hone chahiye).
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOGDIR="$(mktemp -d)"
FAILURES=0
SKIPS=0

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1 (log: $2)"; FAILURES=$((FAILURES + 1)); }
skip() { echo "SKIP: $1 — $2"; SKIPS=$((SKIPS + 1)); }

echo "=== Applizor ERP Preflight Gate ==="
echo "Root: $ROOT"
echo

# 1) Backend Jest unit tests (dev mode me off — enable karne ke liye ENABLE_JEST=1 chalao)
echo "--- [1/6] Backend Jest tests (cd backend && npx jest) ---"
if [ "${ENABLE_JEST:-0}" = "1" ]; then
  if (cd "$ROOT/backend" && npx jest) >"$LOGDIR/jest.log" 2>&1; then
    pass "backend jest"
    grep -E "^Tests:" "$LOGDIR/jest.log" || tail -3 "$LOGDIR/jest.log"
  else
    fail "backend jest" "$LOGDIR/jest.log"
    grep -E "^(FAIL|Tests:)" "$LOGDIR/jest.log" | head -20
  fi
else
  skip "backend jest" "dev mode me disabled hai (re-enable karne ke liye ENABLE_JEST=1 bash scripts/preflight.sh chalao)"
fi
echo

# 2) Backend build (tsc)
echo "--- [2/6] Backend build (npm run build) ---"
if (cd "$ROOT/backend" && npm run build) >"$LOGDIR/backend-build.log" 2>&1; then
  pass "backend build"
else
  fail "backend build" "$LOGDIR/backend-build.log"
  tail -30 "$LOGDIR/backend-build.log"
fi
echo

# 3) Frontend lint (config ho tabhi — bina config ke next lint interactive prompt mangta hai)
echo "--- [3/6] Frontend lint (npm run lint) ---"
if compgen -G "$ROOT/frontend/.eslintrc*" >/dev/null || compgen -G "$ROOT/frontend/eslint.config.*" >/dev/null || compgen -G "$ROOT/.eslintrc*" >/dev/null || compgen -G "$ROOT/eslint.config.*" >/dev/null; then
  if (cd "$ROOT/frontend" && npm run lint) >"$LOGDIR/frontend-lint.log" 2>&1; then
    pass "frontend lint"
  else
    fail "frontend lint" "$LOGDIR/frontend-lint.log"
    tail -30 "$LOGDIR/frontend-lint.log"
  fi
else
  skip "frontend lint" "koi ESLint config nahi mila (frontend ya root) — pehle 'npx next lint' setup karo"
fi
echo

# 4) Frontend build
echo "--- [4/6] Frontend build (npm run build) ---"
if (cd "$ROOT/frontend" && npm run build) >"$LOGDIR/frontend-build.log" 2>&1; then
  pass "frontend build"
  grep -E "Compiled|Generating static|Route \(app\)" "$LOGDIR/frontend-build.log" | head -5
else
  fail "frontend build" "$LOGDIR/frontend-build.log"
  tail -40 "$LOGDIR/frontend-build.log"
fi
echo

# 5) Docs link check
echo "--- [5/6] Docs link check (python3 scripts/check-doc-links.py) ---"
if python3 "$ROOT/scripts/check-doc-links.py" "$ROOT" >"$LOGDIR/doc-links.log" 2>&1; then
  pass "docs links"
  cat "$LOGDIR/doc-links.log"
else
  fail "docs links" "$LOGDIR/doc-links.log"
  cat "$LOGDIR/doc-links.log"
fi
echo

# 6) Live smoke tier — sirf health jab server chalu ho. Poora verify-features.sh manual chalao (data mutate karta hai).
echo "--- [6/6] Live smoke (GET /health on localhost:5000) ---"
if curl -fsS --max-time 5 http://localhost:5000/health >/dev/null 2>&1; then
  pass "live API health (poora smoke 'bash verify-features.sh' manually chalao)"
else
  skip "live smoke" "API localhost:5000 par up nahi hai — is step ko deploy se pehle server chala kar PASS karo"
fi
echo

echo "=== Summary ==="
echo "FAIL steps: $FAILURES | SKIP steps: $SKIPS | logs: $LOGDIR"
if [ "$FAILURES" -gt 0 ]; then
  echo "RESULT: BLOCKED — deployment nahi hogi jab tak fail steps PASS na hon."
  exit 1
fi
echo "RESULT: gate green (exit 0). Dhyaan: SKIP steps ko TASK_TRACKER.md me Pending rakho — deploy-ready tabhi likho jab smoke/manual TCs bhi PASS hon."
exit 0
