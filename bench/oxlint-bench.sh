#!/bin/bash
# THROWAWAY benchmark. Times a full `oxlint` run, on one runner, for:
#   baseline: `main` (no restriction)
#   native:   PR #12181 (native `no-restricted-imports` rule)
#   plugin:   PR #12187 (Oxlint JS plugin)
# The code being linted is this checkout (`main`) in all three cases. Only the
# lint setup of each variant is swapped in. Runs are interleaved, rotating which
# variant goes first, to even out noise on the runner.
set -euo pipefail

ROUNDS="${ROUNDS:-7}"
NATIVE_REF="${NATIVE_REF:-chore/deprecate-utils-reexports}"
PLUGIN_REF="${PLUGIN_REF:-chore/restrict-utils-reexports-plugin}"
TMP="$(mktemp -d)"

git fetch --no-tags --quiet origin "$NATIVE_REF" "$PLUGIN_REF"
NATIVE_SHA="$(git rev-parse --short "origin/$NATIVE_REF")"
PLUGIN_SHA="$(git rev-parse --short "origin/$PLUGIN_REF")"

# The files that make up each variant's lint setup.
SHARED=(oxlint.config.ts scripts/lib/utils-reexports.ts)
PLUGIN_ONLY=(scripts/lib/oxlint-plugin-utils-reexports.ts)

# `main` has only the config and the suppressions; the helper files come from
# the PR branches.
mkdir -p "$TMP/baseline"
cp oxlint.config.ts oxlint-suppressions.json "$TMP/baseline/"
restore_baseline() {
  cp "$TMP/baseline/oxlint.config.ts" oxlint.config.ts
  cp "$TMP/baseline/oxlint-suppressions.json" oxlint-suppressions.json
  rm -f "${SHARED[1]}" "${PLUGIN_ONLY[@]}"
}
trap restore_baseline EXIT

# The benchmark's own files must not be linted, so every run ignores them.
OXLINT=(
  node_modules/.bin/oxlint
  --ignore-pattern 'bench/**'
  --ignore-pattern '.github/workflows/oxlint-bench.yml'
)

# Put a variant's lint setup in place, then generate its suppressions so that
# its violations are suppressed against the code being linted.
install_variant() {
  local name="$1" ref="$2"
  shift 2
  restore_baseline
  for f in "${SHARED[@]}" "$@"; do
    mkdir -p "$(dirname "$f")"
    git show "origin/$ref:$f" > "$f"
  done
  "${OXLINT[@]}" --suppress-all >/dev/null 2>&1 || true
  mkdir -p "$TMP/$name"
  cp oxlint-suppressions.json "$TMP/$name/oxlint-suppressions.json"
  for f in "${SHARED[@]}" "$@"; do
    mkdir -p "$TMP/$name/$(dirname "$f")"
    cp "$f" "$TMP/$name/$f"
  done
}
install_variant native "$NATIVE_REF"
install_variant plugin "$PLUGIN_REF" "${PLUGIN_ONLY[@]}"
restore_baseline

use_variant() {
  local name="$1"
  restore_baseline
  if [ "$name" != baseline ]; then
    cp "$TMP/$name/oxlint.config.ts" oxlint.config.ts
    cp "$TMP/$name/scripts/lib/utils-reexports.ts" scripts/lib/utils-reexports.ts
    cp "$TMP/$name/oxlint-suppressions.json" oxlint-suppressions.json
  fi
  if [ "$name" = plugin ]; then
    cp "$TMP/plugin/${PLUGIN_ONLY[0]}" "${PLUGIN_ONLY[0]}"
  fi
}

# Both restrictions must report the same violations, otherwise the timing
# compares different work.
PARITY="$(node --input-type=module -e "
import { readFileSync } from 'node:fs';
const load = (name) => JSON.parse(readFileSync('$TMP/' + name + '/oxlint-suppressions.json', 'utf8'));
const counts = (supp, rule) => {
  const out = {};
  for (const [file, rules] of Object.entries(supp)) {
    if (rules[rule]) out[file] = rules[rule].count;
  }
  return out;
};
const a = counts(load('native'), 'no-restricted-imports');
const b = counts(load('plugin'), 'utils-reexports/no-restricted-reexports');
const total = (o) => Object.values(o).reduce((x, y) => x + y, 0);
const files = new Set([...Object.keys(a), ...Object.keys(b)]);
const diffs = [...files].filter((f) => a[f] !== b[f]);
console.log(diffs.length === 0
  ? 'identical (' + total(a) + ' violations in ' + Object.keys(a).length + ' files)'
  : 'DIFFERENT (native ' + total(a) + ', plugin ' + total(b) + ')');
")"
echo "parity: $PARITY"

now() { date +%s.%N; }
time_variant() {
  local start end
  use_variant "$1"
  start=$(now)
  # A failing run (e.g. a config that does not load) must not be timed.
  "${OXLINT[@]}" >/dev/null 2>&1 || {
    echo "oxlint failed for variant: $1" >&2
    exit 1
  }
  end=$(now)
  echo "$end - $start" | bc
}

# Warm up the file system cache and the TypeScript config transpilation.
for v in baseline native plugin; do use_variant "$v"; "${OXLINT[@]}" >/dev/null 2>&1 || true; done

baseline=() native=() plugin=()
order=(baseline native plugin)
for round in $(seq 0 $((ROUNDS - 1))); do
  for i in 0 1 2; do
    v="${order[$(((round + i) % 3))]}"
    t="$(time_variant "$v")"
    case "$v" in
      baseline) baseline+=("$t") ;;
      native) native+=("$t") ;;
      plugin) plugin+=("$t") ;;
    esac
  done
done

median() { printf '%s\n' "$@" | sort -n | awk '{a[NR]=$1} END{printf "%.2f", a[int((NR+1)/2)]}'; }
mean() { printf '%s\n' "$@" | awk '{s+=$1} END{printf "%.2f", s/NR}'; }
mb=$(median "${baseline[@]}"); mn=$(median "${native[@]}"); mp=$(median "${plugin[@]}")
delta() { echo "$1 - $2" | bc | awk '{printf "%+.2f", $1}'; }
pct() { echo "scale=4; ($1 - $2) / $2 * 100" | bc | awk '{printf "%+.1f", $1}'; }

{
  echo "### oxlint on \`main\`: no rule vs native rule (#12181, $NATIVE_SHA) vs plugin (#12187, $PLUGIN_SHA)"
  echo
  echo "$ROUNDS interleaved rounds on one runner. Native and plugin violations: $PARITY."
  echo
  echo "| Variant | Median | Mean | vs baseline (median) |"
  echo "| --- | --- | --- | --- |"
  echo "| baseline (\`main\`, no rule) | ${mb}s | $(mean "${baseline[@]}")s | - |"
  echo "| native rule (#12181) | ${mn}s | $(mean "${native[@]}")s | $(delta "$mn" "$mb")s ($(pct "$mn" "$mb")%) |"
  echo "| plugin (#12187) | ${mp}s | $(mean "${plugin[@]}")s | $(delta "$mp" "$mb")s ($(pct "$mp" "$mb")%) |"
  echo
  echo "Plugin vs native: $(delta "$mp" "$mn")s ($(pct "$mp" "$mn")%)."
  echo
  echo "Raw runs (s):"
  echo
  echo "- baseline: ${baseline[*]}"
  echo "- native:   ${native[*]}"
  echo "- plugin:   ${plugin[*]}"
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
