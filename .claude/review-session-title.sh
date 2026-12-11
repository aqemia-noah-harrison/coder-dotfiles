#!/bin/bash
# Claude Code UserPromptSubmit hook.
# When a prompt asks to review a pull request, name the session after the PR:
# "review: <PR title> (#<number>)", or "co-review: <PR title> (#<number>)" when
# the prompt says "co-review" (the co-review skill). Looks for the word "review"
# together with a GitHub PR link, "PR 123", "PR #123", "pull request 123" or
# "co-review 123". A bare number without a link is taken to be in
# Aqemia/engineering.
# Names a session once: a later prompt that mentions another PR, as in a stack
# review, does not rename it. Prints nothing when the prompt does not match or
# the PR cannot be read. Needs jq and gh.

DEFAULT_REPO="Aqemia/engineering"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/claude-review-titles"

input=$(cat)
prompt=$(printf '%s' "$input" | jq -r '.prompt // empty')
session_id=$(printf '%s' "$input" | jq -r '.session_id // empty')

[ -n "$prompt" ] && [ -n "$session_id" ] || exit 0
printf '%s' "$prompt" | grep -qi 'review' || exit 0
[ -e "$STATE_DIR/$session_id" ] && exit 0

label="review"
printf '%s' "$prompt" | grep -qi 'co-review' && label="co-review"

repo=""
number=""
link=$(printf '%s' "$prompt" | grep -oE 'github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+' | head -1)
if [ -n "$link" ]; then
  repo=$(printf '%s' "$link" | cut -d/ -f2,3)
  number=${link##*/}
else
  number=$(printf '%s' "$prompt" | grep -oiE '(\bPR|pull request|co-review)[[:space:]]*#?[0-9]+' | head -1 | grep -oE '[0-9]+$')
  repo=$DEFAULT_REPO
fi
[ -n "$number" ] || exit 0

title=$(timeout 8 gh pr view "$number" --repo "$repo" --json title --jq .title 2>/dev/null) || exit 0
[ -n "$title" ] || exit 0

mkdir -p "$STATE_DIR" && touch "$STATE_DIR/$session_id"
jq -n --arg title "$label: $title (#$number)" '{
  hookSpecificOutput: {
    hookEventName: "UserPromptSubmit",
    sessionTitle: $title
  }
}'
