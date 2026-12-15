#!/bin/bash
# THROWAWAY benchmark. Times a full `oxlint` run on the same machine for:
#   1. baseline: the config + suppressions from `main` (no restricted-imports rule)
#   2. native:   this branch's config + suppressions (native `no-restricted-imports`)
#   3. plugin:   the same rule as a JS plugin (`oxlint.plugin.config.ts`)
# Runs are interleaved to even out noise on the runner.
set -euo pipefail

ROUNDS="${ROUNDS:-7}"
cp oxlint.config.ts bench/native.config.ts
cp oxlint-suppressions.json bench/native.supp.json
restore() {
  cp bench/native.config.ts oxlint.config.ts
  cp bench/native.supp.json oxlint-suppressions.json
}
trap restore EXIT

# The benchmark's own files must not be linted, so every variant ignores them.
IGNORES=(
  --ignore-pattern 'bench/**'
  --ignore-pattern 'oxlint.plugin.config.ts'
  --ignore-pattern 'scripts/lib/tmp-reexports-plugin.mjs'
  --ignore-pattern '.github/workflows/oxlint-bench.yml'
)

now() { date +%s.%N; }
time_oxlint() {
  local start end
  start=$(now)
  # A failing run (e.g. a config that does not load) must not be timed.
  node_modules/.bin/oxlint "${IGNORES[@]}" "$@" >/dev/null 2>&1 || {
    echo "oxlint failed for: $*" >&2
    exit 1
  }
  end=$(now)
  echo "$end - $start" | bc
}

# Warm up the file system cache and the TypeScript config transpilation.
node_modules/.bin/oxlint "${IGNORES[@]}" >/dev/null 2>&1 || true

baseline=() native=() plugin=()
for _ in $(seq 1 "$ROUNDS"); do
  cp bench/main.config.ts oxlint.config.ts
  cp bench/main.supp.json oxlint-suppressions.json
  baseline+=("$(time_oxlint)")

  restore
  native+=("$(time_oxlint)")

  cp bench/plugin.supp.json oxlint-suppressions.json
  plugin+=("$(time_oxlint -c oxlint.plugin.config.ts)")
done

median() { printf '%s\n' "$@" | sort -n | awk '{a[NR]=$1} END{printf "%.2f", a[int((NR+1)/2)]}'; }
mb=$(median "${baseline[@]}"); mn=$(median "${native[@]}"); mp=$(median "${plugin[@]}")
delta() { echo "$1 - $2" | bc | awk '{printf "%+.2f", $1}'; }

{
  echo "### oxlint: native rule vs JS plugin (median of $ROUNDS interleaved runs)"
  echo
  echo "| Variant | Median | vs baseline |"
  echo "| --- | --- | --- |"
  echo "| baseline (\`main\`, no rule) | ${mb}s | - |"
  echo "| native \`no-restricted-imports\` | ${mn}s | $(delta "$mn" "$mb")s |"
  echo "| JS plugin | ${mp}s | $(delta "$mp" "$mb")s |"
  echo
  echo "Raw runs (s):"
  echo
  echo "- baseline: ${baseline[*]}"
  echo "- native:   ${native[*]}"
  echo "- plugin:   ${plugin[*]}"
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
