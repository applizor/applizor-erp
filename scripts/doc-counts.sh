#!/usr/bin/env bash
# Canonical repo counts for README / AGENTS.md / okf / docs updates.
# Usage: bash scripts/doc-counts.sh   (kisi bhi cwd se chalta hai)
set -euo pipefail
cd "$(dirname "$0")/.."

schema=backend/prisma/schema.prisma

count_files() { find "$@" 2>/dev/null | wc -l | tr -d ' '; }

models=$(grep -c '^model ' "$schema" || true)
enums=$(grep -c '^enum ' "$schema" || true)
migrations=$(count_files backend/prisma/migrations -mindepth 1 -maxdepth 1 -type d)
routes=$(count_files backend/src/routes -maxdepth 1 -name '*.ts')
controllers=$(count_files backend/src/controllers -maxdepth 1 -name '*.ts')
services=$(count_files backend/src/services -maxdepth 1 -name '*.ts')
fe_pages=$(count_files frontend/app -name 'page.tsx')
fe_components=$(count_files frontend/components -name '*.tsx')
fe_api_modules=$(count_files frontend/lib/api -maxdepth 1 -type f -name '*.ts')
be_tests=$(count_files backend -name '*.test.ts' -not -path '*/node_modules/*')
fe_tests=$(count_files frontend \( -name '*.test.*' -o -name '*.spec.*' \) -not -path '*/node_modules/*')

company_scoped=$(awk '
/^model /{name=$2; next}
/^  companyId[ ?]/{c[name]=1}
END{for (n in c) n_models++; print n_models+0}
' "$schema")

printf '%-28s %s\n' \
  'prisma models' "$models" \
  'prisma enums' "$enums" \
  'migrations' "$migrations" \
  'backend route files' "$routes" \
  'backend controllers' "$controllers" \
  'backend services' "$services" \
  'frontend pages' "$fe_pages" \
  'frontend components (.tsx)' "$fe_components" \
  'frontend api modules' "$fe_api_modules" \
  'backend test files' "$be_tests" \
  'frontend test files' "$fe_tests" \
  'models with companyId' "$company_scoped"
