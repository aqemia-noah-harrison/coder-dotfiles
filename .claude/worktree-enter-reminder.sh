#!/bin/bash
# Claude Code PostToolUse hook (matcher: Bash).
# After a successful `git worktree add`, remind Claude to move the session into
# the new worktree with the EnterWorktree tool. Without that step the session
# directory, and so the status line branch, stays on the main checkout.
# Matches `git worktree add` (or `git -C <dir> worktree add`) only where a
# command starts, not inside quoted text such as a commit message.
# Prints nothing for any other command. Needs jq.

command=$(jq -r '.tool_input.command // empty')

if printf '%s' "$command" | grep -Eq '(^|[;&|(])[[:space:]]*git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+worktree[[:space:]]+add\b'; then
  jq -n '{
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: "A git worktree was just created. Before working in it, switch the session into it with the EnterWorktree tool and its `path` argument, so the session directory and the status line show the worktree and its branch. Do not work in it only through absolute paths or `git -C`. Create worktrees under `<repo>/.claude/worktrees/`: after the first switch in a session, EnterWorktree only accepts paths there. Leave with ExitWorktree and action \"keep\"."
    }
  }'
fi
