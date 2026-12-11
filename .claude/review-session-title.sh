#!/bin/bash
# Claude Code UserPromptSubmit hook.
# When a prompt asks to review a pull request, name the session after the PR:
# "review: <PR title> (#<number>)", or "co-review: <PR title> (#<number>)" when
# the prompt says "co-review" (the co-review skill). Looks for the word "review"
# together with a GitHub PR link, "PR 123", "PR #123", "pull request 123" or
# "co-review 123". A bare number without a link is taken to be in
# Aqemia/engineering.
# Acts only on the first prompt of a session, and never when the session
# already has a name (from /rename or an earlier run of this hook). A later
# prompt that mentions a PR, such as the next PR of a stack, changes nothing.
# Prints nothing when the prompt does not match or the PR cannot be read.
# Needs jq and gh.

DEFAULT_REPO="Aqemia/engineering"

input=$(cat)
prompt=$(printf '%s' "$input" | jq -r '.prompt // empty')
transcript=$(printf '%s' "$input" | jq -r '.transcript_path // empty')

[ -n "$prompt" ] || exit 0
printf '%s' "$prompt" | grep -qi 'review' || exit 0

# Skip a session that has a name or an earlier prompt. Slash command output
# lines start with "<" and are not prompts.
if [ -s "$transcript" ]; then
  jq -e --arg prompt "$prompt" 'select(
      .type == "custom-title"
      or (.type == "user" and (.message.content | type) == "string"
          and (.isMeta | not) and (.isCompactSummary | not)
          and (.message.content | startswith("<") | not)
          and .message.content != $prompt)
    )' "$transcript" >/dev/null 2>&1 && exit 0
fi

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

jq -n --arg title "$label: $title (#$number)" '{
  hookSpecificOutput: {
    hookEventName: "UserPromptSubmit",
    sessionTitle: $title
  }
}'
