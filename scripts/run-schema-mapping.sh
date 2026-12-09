#!/usr/bin/env bash
# Run schema-mapping-cli on one source file, with every output going to cli-work/.
#
#   scripts/run-schema-mapping.sh donors_npsp_export      # one file
#   scripts/run-schema-mapping.sh all                     # all nine
#
# The rules files are rules-only (no LLM fields). OPENAI_API_KEY is removed from the
# environment, so a row that would need the LLM fails instead of being sent to OpenAI.
# Terminal output (which can include row values in warnings) goes to cli-work/<name>/run.log;
# only the exit code is printed here.
set -uo pipefail
cd "$(dirname "$0")/.."

NAMES=(donors_npsp_export eventbrite_attendee_summary newsletter_cleaned newsletter_subscribed
  newsletter_unsubscribed reader_pulse_nps reader_survey_responses_shortform
  reader_survey_responses wp_comments_export)

[[ $# -eq 1 ]] || { echo "usage: $0 <name>|all"; exit 64; }
[[ $1 == all ]] && targets=("${NAMES[@]}") || targets=("$1")

status=0
for name in "${targets[@]}"; do
  config="config/schema-mapping/${name}.config.json"
  [[ -f $config ]] || { echo "$name: no config at $config"; status=64; continue; }
  mkdir -p "cli-work/${name}"
  env -u OPENAI_API_KEY node schema-mapping-cli/dist/cli.js analyze --config "$config" \
    > "cli-work/${name}/run.log" 2>&1
  code=$?
  echo "$name: exit $code (0 ok, 1 failed batches, 2 warnings) - details in cli-work/${name}/run.log"
  # Only the CLI's own summary lines (counts), never warnings, which can quote row values.
  sed $'s/\x1b\\[[0-9;]*[A-Za-z]//g' "cli-work/${name}/run.log" | tr '\r' '\n' \
    | grep -E '📊 Total: [0-9]+ rows|Analysis (complete|completed with warnings)!? [0-9]+ rows processed|[0-9]+ of [0-9]+ batches failed' \
    | sed -E 's/^.*(📊|Analysis|❌)/  \1/; s/, [0-9]+ warning\(s\)//' | sort -u
  (( code > status )) && status=$code
done
exit $status
