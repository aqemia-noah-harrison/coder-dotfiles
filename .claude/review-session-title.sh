#!/bin/bash
# Claude Code UserPromptSubmit hook.
# When a prompt asks to review a pull request, name the session after the PR:
# "review: <PR title> (#<number>)", or "co-review: <PR title> (#<number>)" when
# the request says "co-review" (the co-review skill). The word "review" must come
# right before the PR, with at most "this", "the", "that" or "my" and "PR" or
# "pull request" between them: "review this pr: <GitHub PR link>",
# "review PR 123", "re-review #123", "co-review 123". A prompt that only
# mentions a review of a PR ("the review of PR 123") does not match. A number
# without a link is taken to be in Aqemia/engineering.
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

link_re='(https://)?github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+'
lead_re='\b(co-)?review[[:space:]]+((this|the|that|my)[[:space:]]+)?'
pr_re='(pr|pull request)[[:space:]]*:?[[:space:]]*'
# A number needs "PR", "pull request" or "#" before it, except straight after
# "co-review", so "review my 5 latest" is not PR 5.
request=$(printf '%s' "$prompt" | grep -oiE \
  "${lead_re}${pr_re}(${link_re}|#?[0-9]+)|${lead_re}:?[[:space:]]*(${link_re}|#[0-9]+)|\bco-review[[:space:]]+[0-9]+" \
  | head -1)
[ -n "$request" ] || exit 0

label="review"
printf '%s' "$request" | grep -qi '^co-review' && label="co-review"

link=$(printf '%s' "$request" | grep -oE 'github\.com/[^/]+/[^/]+/pull/[0-9]+')
if [ -n "$link" ]; then
  repo=$(printf '%s' "$link" | cut -d/ -f2,3)
else
  repo=$DEFAULT_REPO
fi
number=$(printf '%s' "$request" | grep -oE '[0-9]+$')

title=$(timeout 8 gh pr view "$number" --repo "$repo" --json title --jq .title 2>/dev/null) || exit 0
[ -n "$title" ] || exit 0

jq -n --arg title "$label: $title (#$number)" '{
  hookSpecificOutput: {
    hookEventName: "UserPromptSubmit",
    sessionTitle: $title
  }
}'
