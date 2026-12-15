#!/bin/bash
# THROWAWAY benchmark. Compares the same restriction (no new imports of the
# helpers that `@metamask/utils` only re-exports) enforced two ways:
#   native: the `no-restricted-imports` rule in `oxlint.config.ts`
#   plugin: a JS plugin (`scripts/lib/tmp-reexports-plugin.mjs`)
# It first checks that both report the same violations, then times a full
# `oxlint` run for each, interleaved (alternating which goes first).
set -euo pipefail

ROUNDS="${ROUNDS:-7}"
TMP="$(mktemp -d)"
cp oxlint.config.ts "$TMP/native.config.ts"
cp oxlint-suppressions.json "$TMP/native.supp.json"
restore() {
  cp "$TMP/native.config.ts" oxlint.config.ts
  cp "$TMP/native.supp.json" oxlint-suppressions.json
}
trap restore EXIT

# The benchmark's own files must not be linted, so every run ignores them.
IGNORES=(
  --ignore-pattern 'bench/**'
  --ignore-pattern 'oxlint.plugin.config.ts'
  --ignore-pattern 'scripts/lib/tmp-reexports-plugin.mjs'
  --ignore-pattern '.github/workflows/oxlint-bench.yml'
)
OXLINT=(node_modules/.bin/oxlint "${IGNORES[@]}")

# Build the plugin variant and its suppressions (the rule has another name).
node bench/make-plugin-config.mjs
"${OXLINT[@]}" -c oxlint.plugin.config.ts --suppress-all >/dev/null 2>&1 || true
cp oxlint-suppressions.json "$TMP/plugin.supp.json"
restore

# Both must report exactly the same violations, otherwise the timing compares
# different work.
PARITY="$(node --input-type=module -e "
import { readFileSync } from 'node:fs';
const native = JSON.parse(readFileSync('$TMP/native.supp.json', 'utf8'));
const plugin = JSON.parse(readFileSync('$TMP/plugin.supp.json', 'utf8'));
const counts = (supp, rule) => {
  const out = {};
  for (const [file, rules] of Object.entries(supp)) {
    if (rules[rule]) out[file] = rules[rule].count;
  }
  return out;
};
const a = counts(native, 'no-restricted-imports');
const b = counts(plugin, 'utils-reexports/no-restricted-reexports');
const files = new Set([...Object.keys(a), ...Object.keys(b)]);
const total = (o) => Object.values(o).reduce((x, y) => x + y, 0);
const diffs = [...files].filter((f) => a[f] !== b[f]);
console.log(diffs.length === 0
  ? 'identical: ' + total(a) + ' violations in ' + Object.keys(a).length + ' files'
  : 'DIFFERENT: native ' + total(a) + ', plugin ' + total(b) + '; e.g. ' + diffs.slice(0, 3).map((f) => f + ' ' + a[f] + ' vs ' + b[f]).join('; '));
")"
echo "parity: $PARITY"

now() { date +%s.%N; }
time_oxlint() {
  local start end
  start=$(now)
  # A failing run (e.g. a config that does not load) must not be timed.
  "${OXLINT[@]}" "$@" >/dev/null 2>&1 || {
    echo "oxlint failed for: $*" >&2
    exit 1
  }
  end=$(now)
  echo "$end - $start" | bc
}
run_native() { restore; time_oxlint; }
run_plugin() { cp "$TMP/plugin.supp.json" oxlint-suppressions.json; time_oxlint -c oxlint.plugin.config.ts; }

# Warm up the file system cache and the TypeScript config transpilation.
restore; "${OXLINT[@]}" >/dev/null 2>&1 || true
cp "$TMP/plugin.supp.json" oxlint-suppressions.json
"${OXLINT[@]}" -c oxlint.plugin.config.ts >/dev/null 2>&1 || true

native=() plugin=()
for round in $(seq 1 "$ROUNDS"); do
  if (( round % 2 )); then
    native+=("$(run_native)"); plugin+=("$(run_plugin)")
  else
    plugin+=("$(run_plugin)"); native+=("$(run_native)")
  fi
done

median() { printf '%s\n' "$@" | sort -n | awk '{a[NR]=$1} END{printf "%.2f", a[int((NR+1)/2)]}'; }
mn=$(median "${native[@]}"); mp=$(median "${plugin[@]}")
delta=$(echo "$mp - $mn" | bc | awk '{printf "%+.2f", $1}')
pct=$(echo "scale=4; ($mp - $mn) / $mn * 100" | bc | awk '{printf "%+.1f", $1}')

{
  echo "### oxlint: native rule vs JS plugin (median of $ROUNDS interleaved runs)"
  echo
  echo "Same restriction, enforced two ways. Violations: $PARITY."
  echo
  echo "| Variant | Median |"
  echo "| --- | --- |"
  echo "| native \`no-restricted-imports\` | ${mn}s |"
  echo "| JS plugin | ${mp}s |"
  echo
  echo "Plugin vs native: ${delta}s (${pct}%)."
  echo
  echo "Raw runs (s):"
  echo
  echo "- native: ${native[*]}"
  echo "- plugin: ${plugin[*]}"
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
